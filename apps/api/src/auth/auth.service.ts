import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as argon2 from 'argon2';
import * as bcrypt from 'bcryptjs';
import Redis from 'ioredis';
import { ApiTokenScope } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { formatUserDisplayName } from '@superbee/shared';
import type { BoardGateway } from '../realtime/board.gateway';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const API_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
// F-06: failed sign-ins from one network (IP) within the lockout window before
// that network is restricted to accounts that have signed in from it before.
// Accounts already known on that IP are never blocked by this counter (DA-04).
export const MAX_IP_FAILURES = 20;
// DA-04: on a network people normally sign in from (e.g. the office), a brand
// new account may still make its FIRST sign-in until this higher bar, so a
// new employee is not locked out while someone on that network is throttled.
// Unknown usernames and unknown networks stay at MAX_IP_FAILURES (DA-22).
export const MAX_IP_FAILURES_FIRST_LOGIN = 40;
// DA-25: while a network is throttled, each never-used account gets only this
// many first-sign-in attempts per window, so the allowance cannot be used to
// guess initial passwords across all unused accounts.
export const MAX_FIRST_LOGIN_ATTEMPTS_PER_ACCOUNT = 3;
const KNOWN_NETWORK_CACHE_MS = 5 * 60 * 1000;
const KNOWN_IP_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_TWO_FACTOR_ATTEMPTS = 5;
const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHRmb3JkdW1teQ$q4l+0n0V7R9zV6O+hX6o9oW4c7nK2K1fN1u4mQ3lL8Y';

const COMMON_WEAK_PASSWORDS = new Set([
  'password',
  'password123',
  'password1234',
  '123456789012',
  'qwerty123456',
  'superbee2026',
  'superbee@2026',
  'admin1234567',
  'letmein12345',
  'welcome12345',
  'changeme1234',
]);

/**
 * Thrown when a stored 2FA secret cannot be decrypted with any configured key
 * (missing key, rotated key without TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS, or
 * tampered data). Callers turn it into a clear 503 instead of a 500 (DA-21).
 */
export class TwoFactorKeyError extends Error {}

/**
 * Returns a problem description when the 2FA key configuration is unsafe:
 * missing, the .env.example placeholder, or shorter than 32 characters.
 * Also validates TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS when it is set.
 */
export function twoFactorKeyProblem(): string | null {
  const check = (name: string, raw: string | undefined, required: boolean) => {
    if (!raw) return required ? `${name} is not set.` : null;
    if (raw.startsWith('change-me')) {
      return `${name} still has the .env.example placeholder value.`;
    }
    if (raw.length < 32) return `${name} must be at least 32 characters.`;
    return null;
  };
  return (
    check('TWO_FACTOR_ENCRYPTION_KEY', process.env.TWO_FACTOR_ENCRYPTION_KEY, true) ??
    check(
      'TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS',
      process.env.TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS,
      false,
    )
  );
}

interface TwoFactorKey {
  id: string;
  key: Buffer;
}

function deriveKey(raw: string): TwoFactorKey {
  return {
    // Short, non-secret identifier so each stored secret records which key encrypted it
    id: crypto.createHash('sha256').update(`kid:${raw}`).digest('hex').slice(0, 8),
    key: crypto.createHash('sha256').update(raw).digest(),
  };
}

/** Current key first, then the optional previous key (for rotation). No other fallback (DA-20). */
function twoFactorKeys(): TwoFactorKey[] {
  const keys: TwoFactorKey[] = [];
  const current = process.env.TWO_FACTOR_ENCRYPTION_KEY;
  const previous = process.env.TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS;
  if (current) keys.push(deriveKey(current));
  if (previous && previous !== current) keys.push(deriveKey(previous));
  return keys;
}

function currentTwoFactorKey(): TwoFactorKey {
  const [current] = twoFactorKeys();
  if (!current || !process.env.TWO_FACTOR_ENCRYPTION_KEY) {
    throw new TwoFactorKeyError('TWO_FACTOR_ENCRYPTION_KEY is not configured.');
  }
  return current;
}

export function encryptTwoFactorSecret(plainSecret: string): string {
  const { id, key } = currentTwoFactorKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plainSecret, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `enc:v2:${id}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function tryDecrypt(key: Buffer, ivB64: string, tagB64: string, dataB64: string): string | null {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

/**
 * Decrypts a stored 2FA secret. `needsReencrypt` is true when the secret was
 * not encrypted with the current key (previous key, old v1 format, or legacy
 * plaintext), so callers can upgrade it in place after a successful check.
 */
export function decryptTwoFactorSecretWithMeta(stored: string): {
  secret: string;
  needsReencrypt: boolean;
} {
  const keys = twoFactorKeys();
  const currentId = keys[0]?.id;
  if (stored.startsWith('enc:v2:')) {
    const parts = stored.split(':');
    if (parts.length !== 6) throw new TwoFactorKeyError('Invalid 2FA secret format.');
    const [, , kid, iv, tag, data] = parts;
    const match = keys.find((k) => k.id === kid);
    const secret = match ? tryDecrypt(match.key, iv, tag, data) : null;
    if (secret === null) {
      throw new TwoFactorKeyError(
        match
          ? '2FA secret failed authentication with its key.'
          : `No configured key matches 2FA key id ${kid}.`,
      );
    }
    return { secret, needsReencrypt: kid !== currentId };
  }
  if (stored.startsWith('enc:v1:')) {
    const parts = stored.split(':');
    if (parts.length !== 5) throw new TwoFactorKeyError('Invalid 2FA secret format.');
    for (const k of keys) {
      const secret = tryDecrypt(k.key, parts[2], parts[3], parts[4]);
      if (secret !== null) return { secret, needsReencrypt: true };
    }
    throw new TwoFactorKeyError('No configured key can decrypt this 2FA secret.');
  }
  // Legacy plaintext secret from before encryption at rest (DA-18)
  return { secret: stored, needsReencrypt: true };
}

export function decryptTwoFactorSecret(stored: string): string {
  return decryptTwoFactorSecretWithMeta(stored).secret;
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateBase32Secret(byteLength = 20): string {
  const bytes = crypto.randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpCode(secret: string, counter: number): string {
  const key = decodeBase32(secret);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function matchTotpStep(
  secret: string,
  code: string,
  windowSteps = 1,
  nowMs = Date.now(),
): number | null {
  const cleanCode = (code ?? '').trim();
  if (!/^\d{6}$/.test(cleanCode)) return null;
  const currentStep = Math.floor(nowMs / 1000 / 30);
  const codeBuf = Buffer.from(cleanCode, 'utf8');
  for (let delta = -windowSteps; delta <= windowSteps; delta += 1) {
    const step = currentStep + delta;
    const expected = generateTotpCode(secret, step);
    const expBuf = Buffer.from(expected, 'utf8');
    if (crypto.timingSafeEqual(codeBuf, expBuf)) {
      return step;
    }
  }
  return null;
}

export function verifyTotpCode(
  secret: string,
  code: string,
  windowSteps = 1,
  nowMs = Date.now(),
): boolean {
  return matchTotpStep(secret, code, windowSteps, nowMs) !== null;
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function validatePasswordStrength(plain: string): void {
  if (!plain || plain.length < 12) {
    throw new BadRequestException(
      'Password must be at least 12 characters long.',
    );
  }
  if (plain.length > 128) {
    throw new BadRequestException(
      'Password must not exceed 128 characters.',
    );
  }
  if (!/[A-Za-z]/.test(plain) || !/[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(plain)) {
    throw new BadRequestException(
      'Password must include at least one letter and one number or symbol.',
    );
  }
  const lowered = plain.toLowerCase();
  if (COMMON_WEAK_PASSWORDS.has(lowered) || /(.)\1{3,}/.test(lowered)) {
    throw new BadRequestException(
      'Password is too common or contains repeated characters.',
    );
  }
}

@Injectable()
export class AuthService {
  private readonly failedAttempts = new Map<
    string,
    { count: number; resetAt: number }
  >();
  private readonly ipFailures = new Map<
    string,
    { count: number; resetAt: number }
  >();
  private readonly redis: Redis | null = null;

  private gateway: BoardGateway | null = null;
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {
    const redisUrl =
      process.env.REDIS_URL ||
      (process.env.REDIS_HOST
        ? `redis://${process.env.REDIS_HOST}:${process.env.REDIS_PORT || 6379}`
        : '');
    if (redisUrl && process.env.NODE_ENV !== 'test') {
      this.redis = new Redis(redisUrl, {
        connectTimeout: 1000,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        lazyConnect: true,
      });
      this.redis.on('error', () => {
        // Fallback to in-memory rate limiting when Redis is offline
      });
      void this.redis.connect().catch(() => undefined);
    }
  }

  /**
   * DA-21: decrypt a user's 2FA secret; a key problem (rotated or missing key)
   * is logged, audited and reported as 503 instead of an unhandled 500.
   */
  private async readTwoFactorSecret(
    userId: number,
    stored: string,
    ipAddress?: string,
  ): Promise<{ secret: string; needsReencrypt: boolean }> {
    try {
      return decryptTwoFactorSecretWithMeta(stored);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `2FA secret for user ${userId} cannot be decrypted (${reason}). ` +
          'Check TWO_FACTOR_ENCRYPTION_KEY / TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS.',
      );
      await this.audit
        .log({
          actorId: userId,
          action: 'AUTH_2FA_KEY_ERROR',
          entityType: 'User',
          entityId: userId,
          metadata: { reason, ipAddress },
        })
        .catch(() => undefined);
      throw new ServiceUnavailableException(
        'Two-factor sign-in is temporarily unavailable. Please contact an administrator.',
      );
    }
  }

  registerGateway(gateway: BoardGateway): void {
    this.gateway = gateway;
  }

  disconnectUser(userId: number): void {
    this.gateway?.disconnectUser(userId);
  }

  async verifyPassword(hash: string, plain: string): Promise<boolean> {
    if (hash.startsWith('$argon2')) {
      return argon2.verify(hash, plain);
    }
    if (hash.startsWith('$2a$') || hash.startsWith('$2b$') || hash.startsWith('$2y$')) {
      return bcrypt.compare(plain, hash);
    }
    return false;
  }

  async hashPassword(plain: string): Promise<string> {
    return argon2.hash(plain);
  }

  private pruneExpiredFailures(now: number): void {
    if (this.failedAttempts.size < 200) return;
    for (const [k, v] of this.failedAttempts.entries()) {
      if (v.resetAt <= now) {
        this.failedAttempts.delete(k);
      }
    }
  }

  private async reserveLoginAttempt(
    key: string,
    maxAttempts = MAX_LOGIN_ATTEMPTS,
  ): Promise<void> {
    if (this.redis && this.redis.status === 'ready') {
      try {
        const rKey = `rl:${key}`;
        const count = await this.redis.incr(rKey);
        if (count === 1) {
          await this.redis.pexpire(rKey, LOCKOUT_WINDOW_MS);
        }
        if (count > maxAttempts) {
          throw new ForbiddenException(
            'Too many failed login attempts. Please try again in 15 minutes.',
          );
        }
        return;
      } catch (err) {
        if (err instanceof ForbiddenException) throw err;
      }
    }
    const now = Date.now();
    this.pruneExpiredFailures(now);
    const entry = this.failedAttempts.get(key);
    if (!entry || entry.resetAt <= now) {
      this.failedAttempts.set(key, {
        count: 1,
        resetAt: now + LOCKOUT_WINDOW_MS,
      });
      return;
    }
    entry.count += 1;
    if (entry.count > maxAttempts) {
      throw new ForbiddenException(
        'Too many failed login attempts. Please try again in 15 minutes.',
      );
    }
  }

  /**
   * F-06 / DA-22: atomically reserve one sign-in attempt for the source network
   * BEFORE the password is checked (Redis INCR, or a synchronous in-memory
   * increment), so parallel bursts cannot slip past the limit (DA-05).
   * Returns the attempt count in the current window. Successful sign-ins give
   * their reservation back via releaseIpAttempt, so only failures accumulate.
   */
  private async reserveIpAttempt(ip: string): Promise<number> {
    if (this.redis && this.redis.status === 'ready') {
      try {
        const rKey = `rlip:${ip}`;
        const count = await this.redis.incr(rKey);
        if (count === 1) {
          await this.redis.pexpire(rKey, LOCKOUT_WINDOW_MS);
        }
        return count;
      } catch {
        // fall through to in-memory counter
      }
    }
    const now = Date.now();
    if (this.ipFailures.size >= 200) {
      for (const [k, v] of this.ipFailures.entries()) {
        if (v.resetAt <= now) this.ipFailures.delete(k);
      }
    }
    const entry = this.ipFailures.get(ip);
    if (!entry || entry.resetAt <= now) {
      this.ipFailures.set(ip, { count: 1, resetAt: now + LOCKOUT_WINDOW_MS });
      return 1;
    }
    entry.count += 1;
    return entry.count;
  }

  private async releaseIpAttempt(ip: string): Promise<void> {
    if (this.redis && this.redis.status === 'ready') {
      try {
        const rKey = `rlip:${ip}`;
        const left = await this.redis.decr(rKey);
        if (left <= 0) await this.redis.del(rKey);
        return;
      } catch {
        // fall through
      }
    }
    const entry = this.ipFailures.get(ip);
    if (entry && entry.count > 0) entry.count -= 1;
  }

  private readonly knownNetworks = new Map<string, { known: boolean; at: number }>();

  /** DA-04: some user has signed in successfully from this address recently. */
  private async isKnownNetwork(ip: string): Promise<boolean> {
    const hit = this.knownNetworks.get(ip);
    if (hit && Date.now() - hit.at < KNOWN_NETWORK_CACHE_MS) return hit.known;
    let known = false;
    try {
      const login = await this.prisma.auditLog.findFirst({
        where: {
          action: 'AUTH_LOGIN',
          createdAt: { gte: new Date(Date.now() - KNOWN_IP_LOOKBACK_MS) },
          metadata: { path: ['ipAddress'], equals: ip },
        },
        select: { id: true },
      });
      known = Boolean(login);
    } catch {
      known = false;
    }
    if (this.knownNetworks.size > 500) this.knownNetworks.clear();
    this.knownNetworks.set(ip, { known, at: Date.now() });
    return known;
  }

  /** DA-04: whether this account has ever completed a sign-in. */
  private async hasEverSignedIn(userId: number): Promise<boolean> {
    try {
      const login = await this.prisma.auditLog.findFirst({
        where: { actorId: userId, action: 'AUTH_LOGIN' },
        select: { id: true },
      });
      return Boolean(login);
    } catch {
      return true; // fail closed: treat as an existing account
    }
  }

  /** True when this user has an active session or a recent successful login from this IP. */
  private async isKnownLoginIp(userId: number, ip: string): Promise<boolean> {
    try {
      const session = await this.prisma.session.findFirst({
        where: { userId, ipAddress: ip },
        select: { id: true },
      });
      if (session) return true;
      const login = await this.prisma.auditLog.findFirst({
        where: {
          actorId: userId,
          action: 'AUTH_LOGIN',
          createdAt: { gte: new Date(Date.now() - KNOWN_IP_LOOKBACK_MS) },
          metadata: { path: ['ipAddress'], equals: ip },
        },
        select: { id: true },
      });
      return Boolean(login);
    } catch {
      return false;
    }
  }

  private async clearFailures(key: string): Promise<void> {
    this.failedAttempts.delete(key);
    if (this.redis && this.redis.status === 'ready') {
      await this.redis.del(`rl:${key}`).catch(() => undefined);
    }
  }

  async login(
    usernameOrEmail: string,
    password: string,
    userAgent?: string,
    ipAddress?: string,
    totpCode?: string,
  ) {
    const normalized = usernameOrEmail.trim().toLowerCase();
    const ipKey = ipAddress ?? 'local';
    const rateKey = `${normalized}:${ipKey}`;
    await this.reserveLoginAttempt(rateKey, MAX_LOGIN_ATTEMPTS);

    const user = await this.prisma.user.findFirst({
      where: {
        OR: [{ username: normalized }, { email: normalized }],
      },
    });

    // F-06 / DA-22: password-spraying guard. Every attempt reserves a slot for
    // its network first; once a network is over the limit, only accounts that
    // have signed in from that network before may keep trying (they remain
    // protected by the per-account lockout above), so one address can neither
    // spray the staff list nor lock everyone out (DA-04).
    const ipAttempts = await this.reserveIpAttempt(ipKey);
    if (ipAttempts > MAX_IP_FAILURES) {
      let allowed =
        user && user.isActive ? await this.isKnownLoginIp(user.id, ipKey) : false;
      // DA-04: first sign-in of a real, never-used account from a known network
      if (
        !allowed &&
        user &&
        user.isActive &&
        ipAttempts <= MAX_IP_FAILURES_FIRST_LOGIN
      ) {
        allowed =
          !(await this.hasEverSignedIn(user.id)) && (await this.isKnownNetwork(ipKey));
        if (allowed) {
          // DA-25: cap first-sign-in attempts per account (reserved atomically)
          try {
            await this.reserveLoginAttempt(
              `first:${user.id}`,
              MAX_FIRST_LOGIN_ATTEMPTS_PER_ACCOUNT,
            );
          } catch {
            allowed = false;
          }
        }
      }
      if (!allowed) {
        await argon2.verify(DUMMY_ARGON2_HASH, password).catch(() => false);
        await this.audit.log({
          actorId: user?.id,
          action: 'AUTH_LOGIN_THROTTLED_IP',
          entityType: 'User',
          entityId: user?.id ?? normalized,
          metadata: { username: normalized, ipAddress, userAgent },
        });
        throw new ForbiddenException(
          'Too many failed sign-in attempts from your network. Please try again in 15 minutes.',
        );
      }
    }

    if (!user || !user.isActive) {
      await argon2.verify(DUMMY_ARGON2_HASH, password).catch(() => false);
      await this.audit.log({
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        entityId: normalized,
        metadata: { username: normalized, ipAddress, userAgent },
      });
      throw new UnauthorizedException('Invalid username or password.');
    }

    const valid = await this.verifyPassword(user.passwordHash, password);
    if (!valid) {
      await this.audit.log({
        actorId: user.id,
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        entityId: user.id,
        metadata: { ipAddress, userAgent },
      });
      throw new UnauthorizedException('Invalid username or password.');
    }

    if (user.twoFactorEnabled && user.twoFactorSecret) {
      const { secret: plainSecret, needsReencrypt } = await this.readTwoFactorSecret(
        user.id,
        user.twoFactorSecret,
        ipAddress,
      );
      const matchedStep = totpCode ? matchTotpStep(plainSecret, totpCode) : null;
      if (
        matchedStep === null ||
        (user.twoFactorLastStep !== null &&
          user.twoFactorLastStep !== undefined &&
          matchedStep <= user.twoFactorLastStep)
      ) {
        if (!totpCode) {
          // Correct password, code not sent yet: the normal first step of a 2FA
          // sign-in, so it does not count against the network limit.
          await this.releaseIpAttempt(ipKey);
        }
        await this.audit.log({
          actorId: user.id,
          action: 'AUTH_2FA_FAILED',
          entityType: 'User',
          entityId: user.id,
          metadata: { ipAddress, userAgent },
        });
        throw new UnauthorizedException(
          totpCode
            ? 'Invalid or already-used two-factor authentication code.'
            : 'Two-factor authentication code required.',
        );
      }
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          twoFactorLastStep: matchedStep,
          // Lazy key rotation: re-encrypt with the current key after a good code
          ...(needsReencrypt
            ? { twoFactorSecret: encryptTwoFactorSecret(plainSecret) }
            : {}),
        },
      });
    }

    await this.clearFailures(rateKey);
    await this.releaseIpAttempt(ipKey);
    // Prune expired sessions opportunistically (F-15)
    await this.prisma.session
      .deleteMany({ where: { expiresAt: { lt: new Date() } } })
      .catch(() => undefined);

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    await this.prisma.session.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
        userAgent,
        ipAddress,
      },
    });

    await this.audit.log({
      actorId: user.id,
      action: 'AUTH_LOGIN',
      entityType: 'User',
      entityId: user.id,
      metadata: { ipAddress },
    });

    return {
      sessionToken: rawToken,
      expiresAt,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.name,
        employeeId: user.employeeId,
        displayName: formatUserDisplayName(user.name, user.employeeId),
        appRole: user.appRole,
        mustChangePassword: user.mustChangePassword,
        notificationPreference: user.notificationPreference,
      },
    };
  }

  async logout(rawToken?: string, actorId?: number): Promise<void> {
    if (rawToken) {
      await this.prisma.session.deleteMany({
        where: { tokenHash: hashToken(rawToken) },
      });
    }
    if (actorId) {
      this.gateway?.disconnectUser(actorId);
      await this.audit.log({
        actorId,
        action: 'AUTH_LOGOUT',
        entityType: 'User',
        entityId: actorId,
      });
    }
  }

  /**
   * BR-35: Changing your own password clears mustChangePassword and rotates session.
   */
  async changePassword(
    userId: number,
    currentPassword: string,
    newPassword: string,
    userAgent?: string,
    ipAddress?: string,
  ): Promise<{ ok: true; sessionToken: string; expiresAt: Date }> {
    validatePasswordStrength(newPassword);
    if (currentPassword === newPassword) {
      throw new BadRequestException(
        'New password must be different from your current password.',
      );
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) {
      throw new UnauthorizedException();
    }

    const valid = await this.verifyPassword(user.passwordHash, currentPassword);
    if (!valid) {
      throw new UnauthorizedException('Current password is incorrect.');
    }

    const newHash = await this.hashPassword(newPassword);
    const rawToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          passwordHash: newHash,
          mustChangePassword: false,
        },
      }),
      // Revoke all existing sessions and API tokens on password change, then issue rotated session
      this.prisma.session.deleteMany({ where: { userId } }),
      this.prisma.session.create({
        data: {
          userId,
          tokenHash: hashToken(rawToken),
          expiresAt,
          userAgent,
          ipAddress,
        },
      }),
      this.prisma.apiToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    this.gateway?.disconnectUser(userId);
    await this.audit.log({
      actorId: userId,
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'User',
      entityId: userId,
      metadata: { ipAddress },
    });

    return { ok: true, sessionToken: rawToken, expiresAt };
  }

  async setupTwoFactor(userId: number) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) throw new UnauthorizedException();
    if (user.twoFactorEnabled) {
      throw new BadRequestException(
        'Two-factor authentication is already enabled. Disable it first before re-enrolling.',
      );
    }
    const secret = generateBase32Secret();
    let encryptedSecret: string;
    try {
      encryptedSecret = encryptTwoFactorSecret(secret);
    } catch (err) {
      if (err instanceof TwoFactorKeyError) {
        this.logger.error(`2FA setup unavailable: ${err.message}`);
        throw new ServiceUnavailableException(
          'Two-factor authentication is not configured on this server. Please contact an administrator.',
        );
      }
      throw err;
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorSecret: encryptedSecret,
        twoFactorEnabled: false,
        twoFactorLastStep: null,
      },
    });
    const issuer = encodeURIComponent('SUPERBEE PMO');
    const account = encodeURIComponent(user.username);
    return {
      secret,
      otpauthUrl: `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}`,
    };
  }

  async enableTwoFactor(userId: number, totpCode: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.twoFactorSecret) {
      throw new BadRequestException('Run 2FA setup first.');
    }
    const attemptKey = `2fa:${userId}`;
    await this.reserveLoginAttempt(attemptKey, MAX_TWO_FACTOR_ATTEMPTS);
    const { secret: plainSecret } = await this.readTwoFactorSecret(
      userId,
      user.twoFactorSecret,
    );
    const matchedStep = matchTotpStep(plainSecret, totpCode);
    if (matchedStep === null) {
      throw new BadRequestException('Invalid verification code.');
    }
    await this.clearFailures(attemptKey);
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: true, twoFactorLastStep: matchedStep },
    });
    await this.audit.log({
      actorId: userId,
      action: 'AUTH_2FA_ENABLED',
      entityType: 'User',
      entityId: userId,
    });
    return { ok: true, twoFactorEnabled: true };
  }

  async disableTwoFactor(userId: number, totpCode: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.twoFactorEnabled || !user.twoFactorSecret) {
      throw new BadRequestException('Two-factor authentication is not enabled.');
    }
    const attemptKey = `2fa:${userId}`;
    await this.reserveLoginAttempt(attemptKey, MAX_TWO_FACTOR_ATTEMPTS);
    const { secret: plainSecret } = await this.readTwoFactorSecret(
      userId,
      user.twoFactorSecret,
    );
    const matchedStep = matchTotpStep(plainSecret, totpCode);
    // Reject codes from a time step that was already used (replay protection, DA-12)
    if (
      matchedStep === null ||
      (user.twoFactorLastStep !== null &&
        user.twoFactorLastStep !== undefined &&
        matchedStep <= user.twoFactorLastStep)
    ) {
      throw new BadRequestException('Invalid or already-used verification code.');
    }
    await this.clearFailures(attemptKey);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorLastStep: null,
      },
    });
    await this.audit.log({
      actorId: userId,
      action: 'AUTH_2FA_DISABLED',
      entityType: 'User',
      entityId: userId,
    });
    return { ok: true, twoFactorEnabled: false };
  }

  async listSessions(userId: number, currentSessionToken?: string) {
    const currentHash = currentSessionToken
      ? hashToken(currentSessionToken)
      : null;
    const rows = await this.prisma.session.findMany({
      where: { userId, expiresAt: { gt: new Date() } },
      select: {
        id: true,
        tokenHash: true,
        createdAt: true,
        lastActivityAt: true,
        expiresAt: true,
        ipAddress: true,
        userAgent: true,
      },
      orderBy: { lastActivityAt: 'desc' },
    });
    return rows.map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      lastActivityAt: s.lastActivityAt,
      expiresAt: s.expiresAt,
      ipAddress: s.ipAddress,
      userAgent: s.userAgent,
      isCurrent: currentHash !== null && s.tokenHash === currentHash,
    }));
  }

  async revokeSession(userId: number, sessionId: string) {
    await this.prisma.session.deleteMany({
      where: { id: sessionId, userId },
    });
    this.gateway?.disconnectUser(userId);
    await this.audit.log({
      actorId: userId,
      action: 'AUTH_SESSION_REVOKED',
      entityType: 'Session',
      entityId: sessionId,
    });
    return { ok: true };
  }

  async revokeAllSessions(userId: number) {
    await this.prisma.session.deleteMany({ where: { userId } });
    this.gateway?.disconnectUser(userId);
    await this.audit.log({
      actorId: userId,
      action: 'AUTH_SESSIONS_REVOKED_ALL',
      entityType: 'User',
      entityId: userId,
    });
    return { ok: true };
  }

  async createApiToken(
    userId: number,
    name: string,
    scope: ApiTokenScope = ApiTokenScope.READ_ONLY,
  ) {
    if (!name.trim()) {
      throw new BadRequestException('Token name is required.');
    }
    const rawToken = `sb_${crypto.randomBytes(24).toString('hex')}`;
    const expiresAt = new Date(Date.now() + API_TOKEN_TTL_MS);
    const record = await this.prisma.apiToken.create({
      data: {
        userId,
        name: name.trim(),
        tokenHash: hashToken(rawToken),
        scope,
        expiresAt,
      },
    });
    await this.audit.log({
      actorId: userId,
      action: 'API_TOKEN_CREATED',
      entityType: 'ApiToken',
      entityId: record.id,
      metadata: { name: record.name, scope: record.scope, expiresAt },
    });
    return {
      id: record.id,
      name: record.name,
      scope: record.scope,
      token: rawToken,
      expiresAt: record.expiresAt,
      createdAt: record.createdAt,
    };
  }

  async listApiTokens(userId: number) {
    return this.prisma.apiToken.findMany({
      where: { userId, revokedAt: null },
      select: {
        id: true,
        name: true,
        scope: true,
        lastUsedAt: true,
        lastUsedIp: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeApiToken(userId: number, tokenId: number) {
    await this.prisma.apiToken.updateMany({
      where: { id: tokenId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.log({
      actorId: userId,
      action: 'API_TOKEN_REVOKED',
      entityType: 'ApiToken',
      entityId: tokenId,
    });
    return { ok: true };
  }

  async getPreferences(userId: number) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { notificationPreference: true },
    });
  }

  async updatePreferences(
    userId: number,
    input: {
      notificationPreference?: 'EMAIL' | 'WEB' | 'DIGEST';
    },
  ) {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(input.notificationPreference !== undefined
          ? { notificationPreference: input.notificationPreference }
          : {}),
      },
      select: { notificationPreference: true },
    });
  }
}
