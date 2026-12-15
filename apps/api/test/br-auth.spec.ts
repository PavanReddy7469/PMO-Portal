import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppRole } from '@prisma/client';
import { AuthGuard, SESSION_COOKIE_NAME } from '../src/auth/auth.guard';
import { AuthService, hashToken } from '../src/auth/auth.service';
import { HealthController } from '../src/health/health.controller';

describe('BR-35, BR-36, BR-37, BR-43: Auth, Password Gate & Healthcheck', () => {
  it('BR-43: healthcheck returns 404 without valid token and ok with matching token', () => {
    const controller = new HealthController();
    process.env.HEALTHCHECK_TOKEN = 'secret-token-123';

    expect(() => controller.check(undefined)).toThrow(NotFoundException);
    expect(() => controller.check('wrong-token')).toThrow(NotFoundException);
    expect(controller.check('secret-token-123')).toMatchObject({
      status: 'ok',
      timezone: 'Asia/Kolkata',
    });
  });

  describe('BR-36: Forced password change gate', () => {
    let prisma: any;
    let reflector: Reflector;
    let guard: AuthGuard;
    let authService: AuthService;

    beforeEach(() => {
      prisma = {
        session: {
          findUnique: vi.fn(),
        },
        apiToken: {
          findUnique: vi.fn(),
          update: vi.fn(),
        },
        user: {
          findUnique: vi.fn(),
        },
      };
      reflector = new Reflector();
      authService = new AuthService(prisma, { log: vi.fn() } as any);
      guard = new AuthGuard(reflector, prisma, authService);
    });

    it('blocks normal routes when mustChangePassword is true', async () => {
      prisma.session.findUnique.mockResolvedValue({
        tokenHash: hashToken('tok1'),
        expiresAt: new Date(Date.now() + 60000),
        user: {
          id: 1,
          username: 'newuser',
          email: 'n@s.com',
          name: 'New User',
          employeeId: null,
          appRole: AppRole.USER,
          isActive: true,
          mustChangePassword: true,
          twoFactorEnabled: false,
          isLdap: false,
        },
      });

      const ctx: any = {
        getHandler: () => () => {},
        getClass: () => class {},
        switchToHttp: () => ({
          getRequest: () => ({
            cookies: { [SESSION_COOKIE_NAME]: 'tok1' },
            headers: {},
          }),
        }),
      };

      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });
  });
});
