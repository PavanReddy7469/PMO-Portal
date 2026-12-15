import { describe, it, expect, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppRole } from '@prisma/client';
import { FilesService, sanitizeFilename } from '../src/files/files.service';
import {
  AuthService,
  hashToken,
  validatePasswordStrength,
} from '../src/auth/auth.service';
import { AuthGuard, SESSION_COOKIE_NAME } from '../src/auth/auth.guard';
import { HealthController } from '../src/health/health.controller';
import { ProjectRole } from '@superbee/shared';

describe('Security Audit Hardening Suite', () => {
  it('sanitizes filenames against header injection and path traversal', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('bad\r\nSet-Cookie: evil=1"file.pdf')).toBe(
      'bad__Set-Cookie: evil=1_file.pdf',
    );
  });

  it('refuses file download if resolved storagePath escapes uploadDir', async () => {
    const prisma: any = {
      attachment: {
        findUnique: vi.fn().mockResolvedValue({
          id: 1,
          projectId: 1,
          originalName: 'secret.txt',
          mimeType: 'text/plain',
          storagePath: '/etc/passwd',
          isMarkupLegacy: false,
        }),
      },
    };
    const projectsService: any = {
      assertProjectAccess: vi.fn().mockResolvedValue(ProjectRole.VIEWER),
    };
    const service = new FilesService(prisma, projectsService);

    await expect(
      service.getFileForDownload(1, {
        id: 1,
        username: 'v',
        email: 'v@sb.test',
        name: 'Viewer',
        employeeId: null,
        appRole: AppRole.USER,
        mustChangePassword: false,
        twoFactorEnabled: false,
        isLdap: false,
        authMethod: 'session',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('enforces password strength and max length DoS bounds', () => {
    expect(() => validatePasswordStrength('short1')).toThrow(BadRequestException);
    expect(() => validatePasswordStrength('onlyletters')).toThrow(BadRequestException);
    expect(() => validatePasswordStrength('a'.repeat(129) + '1')).toThrow(
      BadRequestException,
    );
    expect(() => validatePasswordStrength('Superbee2026!')).not.toThrow();
  });

  it('rejects cross-origin state-changing cookie requests (CSRF)', async () => {
    process.env.APP_URL = 'http://localhost:5173';
    const prisma: any = {
      session: {
        findUnique: vi.fn().mockResolvedValue({
          tokenHash: hashToken('tok'),
          expiresAt: new Date(Date.now() + 60000),
          user: {
            id: 1,
            username: 'pm',
            email: 'pm@sb.test',
            name: 'PM',
            employeeId: 'SB003',
            appRole: AppRole.MANAGER,
            isActive: true,
            mustChangePassword: false,
            twoFactorEnabled: false,
            isLdap: false,
          },
        }),
      },
    };
    const guard = new AuthGuard(
      new Reflector(),
      prisma,
      new AuthService(prisma, { log: vi.fn() } as any),
    );

    const ctx: any = {
      getHandler: () => () => {},
      getClass: () => class {},
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          cookies: { [SESSION_COOKIE_NAME]: 'tok' },
          headers: { origin: 'https://evil.attacker.test' },
        }),
      }),
    };

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('compares healthcheck tokens in constant time without leaking length errors', () => {
    process.env.HEALTHCHECK_TOKEN = 'super-secret-health-token';
    const hc = new HealthController();
    expect(() => hc.check('short')).toThrow(NotFoundException);
    expect(() => hc.check('super-secret-health-tokeX')).toThrow(
      NotFoundException,
    );
    expect(hc.check('super-secret-health-token').status).toBe('ok');
  });
});
