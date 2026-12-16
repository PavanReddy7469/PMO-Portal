import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as argon2 from 'argon2';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { formatUserDisplayName } from '@superbee/shared';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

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

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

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

  private checkRateLimit(key: string): void {
    const entry = this.failedAttempts.get(key);
    const now = Date.now();
    if (entry && entry.resetAt > now && entry.count >= MAX_LOGIN_ATTEMPTS) {
      throw new ForbiddenException(
        'Too many failed login attempts. Please try again in 15 minutes.',
      );
    }
    if (entry && entry.resetAt <= now) {
      this.failedAttempts.delete(key);
    }
  }

  private recordFailure(key: string): void {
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

  private clearFailures(key: string): void {
    this.failedAttempts.delete(key);
  }

  async login(
    usernameOrEmail: string,
    password: string,
    userAgent?: string,
    ipAddress?: string,
  ) {
    const normalized = usernameOrEmail.trim().toLowerCase();
    const rateKey = `${normalized}:${ipAddress ?? 'local'}`;
    this.checkRateLimit(rateKey);

    const user = await this.prisma.user.findFirst({
      where: {
        OR: [{ username: normalized }, { email: normalized }],
      },
    });

    if (!user || !user.isActive) {
      this.recordFailure(rateKey);
      throw new UnauthorizedException('Invalid username or password.');
    }

    const valid = await this.verifyPassword(user.passwordHash, password);
    if (!valid) {
      this.recordFailure(rateKey);
      throw new UnauthorizedException('Invalid username or password.');
    }

    this.clearFailures(rateKey);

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

  async logout(rawToken?: string): Promise<void> {
    if (!rawToken) return;
    await this.prisma.session.deleteMany({
      where: { tokenHash: hashToken(rawToken) },
    });
  }

  /**
   * BR-35: Changing your own password clears mustChangePassword.
   */
  async changePassword(
    userId: number,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ ok: true }> {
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
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          passwordHash: newHash,
          mustChangePassword: false,
        },
      }),
      // Revoke all existing sessions on password change
      this.prisma.session.deleteMany({ where: { userId } }),
    ]);

    await this.audit.log({
      actorId: userId,
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'User',
      entityId: userId,
    });

    return { ok: true };
  }

  async createApiToken(userId: number, name: string) {
    if (!name.trim()) {
      throw new BadRequestException('Token name is required.');
    }
    const rawToken = `sb_${crypto.randomBytes(24).toString('hex')}`;
    const record = await this.prisma.apiToken.create({
      data: {
        userId,
        name: name.trim(),
        tokenHash: hashToken(rawToken),
      },
    });
    return {
      id: record.id,
      name: record.name,
      token: rawToken,
      createdAt: record.createdAt,
    };
  }

  async listApiTokens(userId: number) {
    return this.prisma.apiToken.findMany({
      where: { userId, revokedAt: null },
      select: {
        id: true,
        name: true,
        lastUsedAt: true,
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
