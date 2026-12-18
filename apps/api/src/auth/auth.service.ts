import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as argon2 from 'argon2';
import * as bcrypt from 'bcryptjs';
import Redis from 'ioredis';
import { ApiTokenScope } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { formatUserDisplayName } from '@superbee/shared';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const API_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const MAX_LOGIN_ATTEMPTS = 5;
const MAX_IP_ATTEMPTS = 20;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHRmb3JkdW1teQ$q4l+0n0V7R9zV6O+hX6o9oW4c7nK2K1fN1u4mQ3lL8Y';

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

export function verifyTotpCode(
  secret: string,
  code: string,
  windowSteps = 1,
  nowMs = Date.now(),
): boolean {
  const cleanCode = (code ?? '').trim();
  if (!/^\d{6}$/.test(cleanCode)) return false;
  const currentStep = Math.floor(nowMs / 1000 / 30);
  const codeBuf = Buffer.from(cleanCode, 'utf8');
  for (let delta = -windowSteps; delta <= windowSteps; delta += 1) {
    const expected = generateTotpCode(secret, currentStep + delta);
    const expBuf = Buffer.from(expected, 'utf8');
    if (crypto.timingSafeEqual(codeBuf, expBuf)) {
      return true;
    }
  }
  return false;
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function validatePasswordStrength(plain: string): void {
  if (!plain || plain.length < 8) {
    throw new BadRequestException(
      'Password must be at least 8 characters long.',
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
}

@Injectable()
export class AuthService {
  private readonly failedAttempts = new Map<
    string,
    { count: number; resetAt: number }
  >();
  private readonly redis: Redis | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {
    const redisUrl = process.env.REDIS_URL;
    if (redisUrl) {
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

  private async checkRateLimit(
    key: string,
    maxAttempts = MAX_LOGIN_ATTEMPTS,
  ): Promise<void> {
    if (this.redis && this.redis.status === 'ready') {
      try {
        const count = Number((await this.redis.get(`rl:${key}`)) ?? 0);
        if (count >= maxAttempts) {
          throw new ForbiddenException(
            'Too many failed login attempts. Please try again in 15 minutes.',
          );
        }
        return;
      } catch (err) {
        if (err instanceof ForbiddenException) throw err;
      }
    }
    const entry = this.failedAttempts.get(key);
    const now = Date.now();
    this.pruneExpiredFailures(now);
    if (entry && entry.resetAt > now && entry.count >= maxAttempts) {
      throw new ForbiddenException(
        'Too many failed login attempts. Please try again in 15 minutes.',
      );
    }
    if (entry && entry.resetAt <= now) {
      this.failedAttempts.delete(key);
    }
  }

  private async recordFailure(key: string): Promise<void> {
    if (this.redis && this.redis.status === 'ready') {
      try {
        const rKey = `rl:${key}`;
        const count = await this.redis.incr(rKey);
        if (count === 1) {
          await this.redis.pexpire(rKey, LOCKOUT_WINDOW_MS);
        }
        return;
      } catch {
        // fallback below
      }
    }
    const now = Date.now();
    const entry = this.failedAttempts.get(key);
    if (!entry || entry.resetAt <= now) {
      this.failedAttempts.set(key, {
        count: 1,
        resetAt: now + LOCKOUT_WINDOW_MS,
      });
    } else {
      entry.count += 1;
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
    const ipKey = `ip:${ipAddress ?? 'local'}`;
    const rateKey = `${normalized}:${ipAddress ?? 'local'}`;
    await this.checkRateLimit(ipKey, MAX_IP_ATTEMPTS);
    await this.checkRateLimit(rateKey, MAX_LOGIN_ATTEMPTS);

    const user = await this.prisma.user.findFirst({
      where: {
        OR: [{ username: normalized }, { email: normalized }],
      },
    });

    if (!user || !user.isActive) {
      await argon2.verify(DUMMY_ARGON2_HASH, password).catch(() => false);
      await this.recordFailure(rateKey);
      await this.recordFailure(ipKey);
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
      await this.recordFailure(rateKey);
      await this.recordFailure(ipKey);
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
      if (!totpCode || !verifyTotpCode(user.twoFactorSecret, totpCode)) {
        await this.recordFailure(rateKey);
        await this.recordFailure(ipKey);
        await this.audit.log({
          actorId: user.id,
          action: 'AUTH_2FA_FAILED',
          entityType: 'User',
          entityId: user.id,
          metadata: { ipAddress, userAgent },
        });
        throw new UnauthorizedException(
          totpCode
            ? 'Invalid two-factor authentication code.'
            : 'Two-factor authentication code required.',
        );
      }
    }

    await this.clearFailures(rateKey);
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
    const secret = generateBase32Secret();
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorSecret: secret, twoFactorEnabled: false },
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
    if (!verifyTotpCode(user.twoFactorSecret, totpCode)) {
      throw new BadRequestException('Invalid verification code.');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: true },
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
    if (!verifyTotpCode(user.twoFactorSecret, totpCode)) {
      throw new BadRequestException('Invalid verification code.');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: false, twoFactorSecret: null },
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
