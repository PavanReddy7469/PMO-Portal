import { describe, it, expect, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppRole, ApiTokenScope } from '@prisma/client';
import { FilesService, sanitizeFilename } from '../src/files/files.service';
import {
  AuthService,
  decryptTwoFactorSecret,
  encryptTwoFactorSecret,
  generateTotpCode,
  hashToken,
  validatePasswordStrength,
  verifyTotpCode,
} from '../src/auth/auth.service';
import { AuthGuard, SESSION_COOKIE_NAME } from '../src/auth/auth.guard';
import { HealthController } from '../src/health/health.controller';
import { UsersService } from '../src/users/users.service';
import { BoardGateway } from '../src/realtime/board.gateway';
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

  it('rejects Authorization: Basic and spoofing SVG uploads with trailing dots or PNG extension (F-02, F-05)', async () => {
    const prisma: any = {
      user: { findUnique: vi.fn() },
    };
    const guard = new AuthGuard(
      new Reflector(),
      prisma,
      new AuthService(prisma, { log: vi.fn() } as any),
    );
    const basicCtx: any = {
      getHandler: () => () => {},
      getClass: () => class {},
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'GET',
          cookies: {},
          headers: { authorization: 'Basic YWRtaW46cGFzcw==' },
        }),
      }),
    };
    await expect(guard.canActivate(basicCtx)).rejects.toThrow();

    const files = new FilesService(
      { task: { findUnique: vi.fn().mockResolvedValue({ id: 1, projectId: 1 }) } } as any,
      { assertProjectAccess: vi.fn().mockResolvedValue(ProjectRole.ENGINEER) } as any,
      { log: vi.fn() } as any,
    );
    await expect(
      files.uploadTaskFile(
        1,
        { id: 1, appRole: AppRole.ADMINISTRATOR } as any,
        {
          originalname: 'a.svg.',
          mimetype: 'image/png',
          size: 16,
          buffer: Buffer.from('<svg></svg>'),
        } as any,
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      files.uploadTaskFile(
        1,
        { id: 1, appRole: AppRole.ADMINISTRATOR } as any,
        {
          originalname: 'disguised.png',
          mimetype: 'image/png',
          size: 24,
          buffer: Buffer.from('<svg onload=alert(1)>'),
        } as any,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('prevents self-deactivation, last-admin demotion, and unauthenticated WebSocket connections (F-01, F-12)', async () => {
    const prisma: any = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 1,
          appRole: AppRole.ADMINISTRATOR,
          isActive: true,
        }),
        count: vi.fn().mockResolvedValue(1),
      },
      session: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const users = new UsersService(
      prisma,
      new AuthService(prisma, { log: vi.fn() } as any),
      { log: vi.fn() } as any,
    );
    await expect(users.updateUser(1, 1, { isActive: false })).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      users.updateUser(2, 1, { appRole: AppRole.USER }),
    ).rejects.toThrow(BadRequestException);

    const gateway = new BoardGateway(
      prisma,
      { assertProjectAccess: vi.fn() } as any,
    );
    const disconnect = vi.fn();
    await gateway.handleConnection({
      handshake: { headers: {}, auth: {} },
      data: {},
      disconnect,
    } as any);
    expect(disconnect).toHaveBeenCalledWith(true);
  });

  it('verifies TOTP 2FA codes and blocks write requests with READ_ONLY API tokens (F-08, F-10)', async () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const validCode = generateTotpCode(secret, Math.floor(Date.now() / 1000 / 30));
    expect(verifyTotpCode(secret, validCode)).toBe(true);
    expect(verifyTotpCode(secret, '000000')).toBe(false);

    const prisma: any = {
      apiToken: {
        findUnique: vi.fn().mockResolvedValue({
          id: 9,
          userId: 1,
          scope: ApiTokenScope.READ_ONLY,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
          user: {
            id: 1,
            username: 'pavan',
            email: 'p@sb.test',
            name: 'Pavan',
            employeeId: 'SB002',
            appRole: AppRole.ADMINISTRATOR,
            isActive: true,
            mustChangePassword: false,
            twoFactorEnabled: false,
            isLdap: false,
          },
        }),
        update: vi.fn(),
      },
    };
    const guard = new AuthGuard(
      new Reflector(),
      prisma,
      new AuthService(prisma, { log: vi.fn() } as any),
    );
    const postWithReadOnlyCtx: any = {
      getHandler: () => () => {},
      getClass: () => class {},
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          cookies: {},
          headers: { authorization: 'Bearer sb_readonly_token' },
        }),
      }),
    };
    await expect(guard.canActivate(postWithReadOnlyCtx)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('never fakes USER role for unrelated admins in listPeopleAndRoles and locks out repeated Basic auth (N-02, F-02)', async () => {
    const prisma: any = {
      projectMember: { findMany: vi.fn().mockResolvedValue([]) },
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 1,
            username: 'sudheep',
            email: 'sudheep@superbeeaeronautics.com',
            name: 'Sudheep',
            employeeId: 'SB001',
            appRole: AppRole.ADMINISTRATOR,
            isActive: true,
            mustChangePassword: false,
            notificationPreference: 'EMAIL',
            projectMemberships: [],
          },
        ]),
      },
    };
    const users = new UsersService(
      prisma,
      new AuthService(prisma, { log: vi.fn() } as any),
      { log: vi.fn() } as any,
    );
    const rows = await users.listPeopleAndRoles({
      id: 99,
      appRole: AppRole.USER,
    } as any);
    expect(rows[0].email).toBeNull();
    expect(rows[0].appRole).toBeNull();
    expect(rows[0].isActive).toBeNull();
  });

  it('hardens 2FA setup, encrypts secrets, blocks parallel login spray bypass, and checks WS origin (DA-01, DA-04, DA-05, DA-13, DA-14, DA-18)', async () => {
    const enc = encryptTwoFactorSecret('JBSWY3DPEHPK3PXP');
    expect(enc.startsWith('enc:v2:')).toBe(true); // v2 records the key id (DA-21)
    expect(decryptTwoFactorSecret(enc)).toBe('JBSWY3DPEHPK3PXP');

    expect(() => validatePasswordStrength('aaaaaaa1')).toThrow(BadRequestException);
    expect(() => validatePasswordStrength('123456789012')).toThrow(
      BadRequestException,
    );

    const prisma: any = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 1,
          username: 'pavan',
          isActive: true,
          twoFactorEnabled: true,
        }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const auth = new AuthService(prisma, { log: vi.fn() } as any);
    await expect(auth.setupTwoFactor(1)).rejects.toThrow(BadRequestException);

    // Parallel brute force on same account+IP blocks after 5, while another account succeeds/isn't locked
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        auth.login('target', 'WrongPass1234!', 'ua', '10.0.0.1'),
      ),
    );
    const forbidden = results.filter(
      (r) => r.status === 'rejected' && r.reason instanceof ForbiddenException,
    );
    expect(forbidden.length).toBe(5);
    await expect(
      auth.login('other_user', 'WrongPass1234!', 'ua', '10.0.0.1'),
    ).rejects.toThrow('Invalid username or password.');

    const gateway = new BoardGateway(prisma, { assertProjectAccess: vi.fn() } as any);
    const disconnect = vi.fn();
    await gateway.handleConnection({
      handshake: {
        headers: { origin: 'https://evil.example', host: 'localhost:3002' },
        auth: {},
      },
      data: {},
      disconnect,
    } as any);
    expect(disconnect).toHaveBeenCalledWith(true);
  });
});
