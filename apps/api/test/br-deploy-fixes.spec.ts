import { describe, it, expect, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AppRole } from '@prisma/client';
import * as argon2 from 'argon2';
import {
  AuthService,
  MAX_IP_FAILURES,
  TwoFactorKeyError,
  decryptTwoFactorSecretWithMeta,
  encryptTwoFactorSecret,
  generateTotpCode,
  twoFactorKeyProblem,
} from '../src/auth/auth.service';
import { BoardGateway } from '../src/realtime/board.gateway';
import { RealtimeModule } from '../src/realtime/realtime.module';
import { AuthModule } from '../src/auth/auth.module';
import { ProjectsModule } from '../src/projects/projects.module';
import { TasksService } from '../src/tasks/tasks.service';
import { ProjectRole } from '@superbee/shared';

const user = (id: number, appRole: AppRole = AppRole.USER) => ({
  id,
  username: `u${id}`,
  email: `u${id}@sb.test`,
  name: `User ${id}`,
  employeeId: null,
  appRole,
  mustChangePassword: false,
  twoFactorEnabled: false,
  isLdap: false,
  authMethod: 'session' as const,
});

function fakeSocket(userId: number | null, rooms: string[] = []) {
  const set = new Set(rooms);
  return {
    data: userId ? { user: user(userId) } : {},
    rooms: set,
    connected: true,
    disconnect: vi.fn(),
    leave: vi.fn((r: string) => set.delete(r)),
    join: vi.fn((r: string) => set.add(r)),
  };
}

describe('Pre-deploy fixes: realtime (DA-02, DA-03, residuals)', () => {
  it('RealtimeModule imports AuthModule and ProjectsModule (DA-02/DA-03 wiring)', () => {
    const imports: any[] = Reflect.getMetadata('imports', RealtimeModule) ?? [];
    const resolved = imports.map((i) => (i?.forwardRef ? i.forwardRef() : i));
    expect(resolved).toContain(AuthModule);
    expect(resolved).toContain(ProjectsModule);
  });

  it('gateway refuses to start without AuthService and registers itself when present', () => {
    expect(() => new BoardGateway({} as any, {} as any).onModuleInit()).toThrow(
      /AuthModule/,
    );
    const auth = { registerGateway: vi.fn() } as any;
    const gw = new BoardGateway({} as any, {} as any, auth);
    gw.onModuleInit();
    expect(auth.registerGateway).toHaveBeenCalledWith(gw);
  });

  it('disconnectUser ends sockets by user id even after the client left its user room', async () => {
    const gw = new BoardGateway({} as any, {} as any, {} as any);
    const left = fakeSocket(7, ['project:1']); // emitted user:leave
    const other = fakeSocket(8, ['user:8']);
    const disconnectSockets = vi.fn();
    gw.server = {
      in: vi.fn(() => ({ disconnectSockets })),
      fetchSockets: vi.fn().mockResolvedValue([left, other]),
    } as any;
    gw.disconnectUser(7);
    await new Promise((r) => setTimeout(r, 0));
    expect(disconnectSockets).toHaveBeenCalledWith(true);
    expect(left.disconnect).toHaveBeenCalledWith(true);
    expect(other.disconnect).not.toHaveBeenCalled();
  });

  it('removeUserFromProject and revalidateProjectRoom take sockets out of the project room', async () => {
    const projects = {
      assertProjectAccess: vi.fn(async (_pid: number, u: any) => {
        if (u.id === 2) throw new ForbiddenException();
        return ProjectRole.ENGINEER;
      }),
    } as any;
    const gw = new BoardGateway({} as any, projects, {} as any);
    const a = fakeSocket(1, ['project:5']);
    const b = fakeSocket(2, ['project:5']);
    gw.server = {
      fetchSockets: vi.fn().mockResolvedValue([a, b]),
      in: vi.fn(() => ({ fetchSockets: vi.fn().mockResolvedValue([a, b]) })),
    } as any;
    await gw.removeUserFromProject(1, 5);
    expect(a.leave).toHaveBeenCalledWith('project:5');
    expect(b.leave).not.toHaveBeenCalled();
    a.leave.mockClear();
    await gw.revalidateProjectRoom(5);
    expect(b.leave).toHaveBeenCalledWith('project:5');
    expect(a.leave).not.toHaveBeenCalled();
  });

  it('project:join sent before the handshake finishes is processed, not dropped', async () => {
    let release!: () => void;
    const lookup = new Promise<void>((r) => (release = r));
    const prisma: any = {
      session: {
        findUnique: vi.fn(async () => {
          await lookup;
          return {
            expiresAt: new Date(Date.now() + 60_000),
            lastActivityAt: new Date(),
            user: { ...user(3), isActive: true },
          };
        }),
      },
    };
    const projects = { assertProjectAccess: vi.fn().mockResolvedValue(ProjectRole.ENGINEER) } as any;
    const gw = new BoardGateway(prisma, projects, {} as any);
    const client: any = {
      handshake: { headers: { cookie: 'sb_session=abc', origin: 'http://localhost:5173' } },
      data: {},
      connected: true,
      disconnect: vi.fn(),
      join: vi.fn(),
    };
    const conn = gw.handleConnection(client);
    const join = gw.handleJoinProject(client, { projectId: 9 });
    release();
    await Promise.all([conn, join]);
    expect(client.join).toHaveBeenCalledWith('project:9');
  });

  it('socket handshake rejects a session past the 12h idle timeout', async () => {
    const prisma: any = {
      session: {
        findUnique: vi.fn().mockResolvedValue({
          expiresAt: new Date(Date.now() + 60_000),
          lastActivityAt: new Date(Date.now() - 13 * 60 * 60 * 1000),
          user: { ...user(3), isActive: true },
        }),
      },
    };
    const gw = new BoardGateway(prisma, {} as any, {} as any);
    const client: any = {
      handshake: { headers: { cookie: 'sb_session=abc', origin: 'http://localhost:5173' } },
      data: {},
      disconnect: vi.fn(),
      join: vi.fn(),
    };
    await gw.handleConnection(client);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(client.join).not.toHaveBeenCalled();
  });
});

describe('Pre-deploy fixes: auth (F-06 spraying, 2FA disable, key check)', () => {
  function authWith(prisma: any) {
    return new AuthService(prisma, { log: vi.fn() } as any);
  }

  it('F-06: after MAX_IP_FAILURES from one IP, unknown accounts are refused but known accounts still sign in', async () => {
    const hash = await argon2.hash('Correct-Horse-2026');
    const known = { ...user(1), isActive: true, passwordHash: hash, twoFactorEnabled: false };
    const prisma: any = {
      user: {
        findFirst: vi.fn(async ({ where }: any) =>
          where.OR[0].username === 'known' ? known : null,
        ),
      },
      session: {
        findFirst: vi.fn().mockResolvedValue({ id: 's1' }), // known has signed in from this IP
        deleteMany: vi.fn().mockResolvedValue({}),
        create: vi.fn().mockResolvedValue({}),
      },
      auditLog: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const auth = authWith(prisma);
    for (let i = 0; i < MAX_IP_FAILURES; i++) {
      await expect(auth.login(`spray${i}`, 'x', 'ua', '10.9.9.9')).rejects.toThrow(
        UnauthorizedException,
      );
    }
    await expect(auth.login('spray-next', 'x', 'ua', '10.9.9.9')).rejects.toThrow(
      /from your network/,
    );
    const ok = await auth.login('known', 'Correct-Horse-2026', 'ua', '10.9.9.9');
    expect(ok.user.id).toBe(1);
    // a different network is unaffected
    await expect(auth.login('spray-x', 'x', 'ua', '10.1.1.1')).rejects.toThrow(
      'Invalid username or password.',
    );
  });

  it('2FA disable rejects a code from an already-used time step', async () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const step = Math.floor(Date.now() / 30000);
    const prisma: any = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 4,
          twoFactorEnabled: true,
          twoFactorSecret: encryptTwoFactorSecret(secret),
          twoFactorLastStep: step,
        }),
        update: vi.fn(),
      },
    };
    const auth = authWith(prisma);
    await expect(
      auth.disableTwoFactor(4, generateTotpCode(secret, step)),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('2FA enable/disable attempts are limited per user', async () => {
    const prisma: any = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 5,
          twoFactorEnabled: true,
          twoFactorSecret: encryptTwoFactorSecret('JBSWY3DPEHPK3PXP'),
          twoFactorLastStep: null,
        }),
        update: vi.fn(),
      },
    };
    const auth = authWith(prisma);
    for (let i = 0; i < 5; i++) {
      await expect(auth.disableTwoFactor(5, '000000')).rejects.toThrow(BadRequestException);
    }
    await expect(auth.disableTwoFactor(5, '000000')).rejects.toThrow(ForbiddenException);
  });

  it('flags a missing, placeholder or short TWO_FACTOR_ENCRYPTION_KEY', () => {
    const saved = process.env.TWO_FACTOR_ENCRYPTION_KEY;
    try {
      delete process.env.TWO_FACTOR_ENCRYPTION_KEY;
      expect(twoFactorKeyProblem()).toMatch(/not set/);
      process.env.TWO_FACTOR_ENCRYPTION_KEY = 'change-me-32-byte-hex-or-passphrase';
      expect(twoFactorKeyProblem()).toMatch(/placeholder/);
      process.env.TWO_FACTOR_ENCRYPTION_KEY = 'short';
      expect(twoFactorKeyProblem()).toMatch(/32/);
      process.env.TWO_FACTOR_ENCRYPTION_KEY = 'a'.repeat(64);
      expect(twoFactorKeyProblem()).toBeNull();
    } finally {
      if (saved === undefined) delete process.env.TWO_FACTOR_ENCRYPTION_KEY;
      else process.env.TWO_FACTOR_ENCRYPTION_KEY = saved;
    }
  });
});

describe('Pre-deploy fixes: subtasks (DA-10, DA-17)', () => {
  function svc(prisma: any) {
    return new TasksService(
      prisma,
      { assertProjectAccess: vi.fn().mockResolvedValue(ProjectRole.PROJECT_MANAGER) } as any,
      {} as any,
      { emitProjectEvent: vi.fn() } as any,
      { createInAppNotification: vi.fn() } as any,
      { log: vi.fn() } as any,
    );
  }
  const pm = user(1, AppRole.MANAGER);
  const future = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);

  it('rejects subtask dueDate before startDate on create and update', async () => {
    const prisma: any = {
      task: { findUnique: vi.fn().mockResolvedValue({ id: 1, projectId: 1, assigneeId: null, code: 'MC01-001' }) },
      subtask: {
        create: vi.fn(),
        update: vi.fn(),
        findUnique: vi.fn().mockResolvedValue({
          id: 3,
          taskId: 1,
          assigneeId: null,
          startDate: new Date(future(10)),
          dueDate: new Date(future(20)),
          task: { id: 1, projectId: 1, assigneeId: null, code: 'MC01-001' },
        }),
      },
      projectMember: { findUnique: vi.fn().mockResolvedValue({ role: 'ENGINEER' }) },
    };
    const s = svc(prisma);
    await expect(
      s.createSubtask(1, pm, { title: 'x', startDate: future(10), dueDate: future(5) }),
    ).rejects.toThrow(BadRequestException);
    await expect(s.updateSubtask(3, pm, { dueDate: future(5) })).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.subtask.create).not.toHaveBeenCalled();
    expect(prisma.subtask.update).not.toHaveBeenCalled();
  });

  it('rejects a subtask assignee who is not a project member', async () => {
    const prisma: any = {
      task: { findUnique: vi.fn().mockResolvedValue({ id: 1, projectId: 1, assigneeId: null, code: 'MC01-001' }) },
      subtask: { create: vi.fn() },
      projectMember: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    await expect(
      svc(prisma).createSubtask(1, pm, { title: 'x', assigneeId: 99 }),
    ).rejects.toThrow('Assignee must be a member of this project.');
    expect(prisma.subtask.create).not.toHaveBeenCalled();
  });
});

describe('Audit 2c18af7 follow-ups (DA-05/22, DA-20, DA-21, DA-11, DA-14)', () => {
  const withEnv = async (vars: Record<string, string | undefined>, fn: () => Promise<void> | void) => {
    const saved: Record<string, string | undefined> = {};
    for (const k of Object.keys(vars)) {
      saved[k] = process.env[k];
      if (vars[k] === undefined) delete process.env[k];
      else process.env[k] = vars[k];
    }
    try {
      await fn();
    } finally {
      for (const k of Object.keys(saved)) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  };

  it('DA-05/DA-22: 60 PARALLEL attempts with distinct usernames from one IP are throttled after the limit', async () => {
    const prisma: any = {
      user: { findFirst: vi.fn().mockResolvedValue(null) },
      session: { findFirst: vi.fn().mockResolvedValue(null) },
      auditLog: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const auth = new AuthService(prisma, { log: vi.fn() } as any);
    const results = await Promise.allSettled(
      Array.from({ length: 60 }, (_, i) => auth.login(`spray${i}`, 'x', 'ua', '10.7.7.7')),
    );
    const unauthorized = results.filter(
      (r) => r.status === 'rejected' && r.reason instanceof UnauthorizedException,
    ).length;
    const throttled = results.filter(
      (r) => r.status === 'rejected' && r.reason instanceof ForbiddenException,
    ).length;
    expect(unauthorized).toBe(MAX_IP_FAILURES);
    expect(throttled).toBe(60 - MAX_IP_FAILURES);
  }, 20_000);

  it('DA-20: no fallback key: encryption fails without TWO_FACTOR_ENCRYPTION_KEY even if HEALTHCHECK_TOKEN is set', async () => {
    await withEnv({ TWO_FACTOR_ENCRYPTION_KEY: undefined, HEALTHCHECK_TOKEN: 'hc-token' }, () => {
      expect(() => encryptTwoFactorSecret('JBSWY3DPEHPK3PXP')).toThrow(TwoFactorKeyError);
    });
  });

  it('DA-21: key rotation with TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS keeps 2FA logins working and re-encrypts with the new key', async () => {
    const oldKey = 'old-key-0123456789abcdef0123456789abcdef';
    const newKey = 'new-key-fedcba9876543210fedcba9876543210';
    const secret = 'JBSWY3DPEHPK3PXP';
    let stored = '';
    await withEnv({ TWO_FACTOR_ENCRYPTION_KEY: oldKey }, () => {
      stored = encryptTwoFactorSecret(secret);
    });
    const hash = await argon2.hash('Correct-Horse-2026');
    const prismaFor = () => ({
      user: {
        findFirst: vi.fn().mockResolvedValue({
          ...user(11),
          isActive: true,
          passwordHash: hash,
          twoFactorEnabled: true,
          twoFactorSecret: stored,
          twoFactorLastStep: null,
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      session: {
        findFirst: vi.fn().mockResolvedValue(null),
        deleteMany: vi.fn().mockResolvedValue({}),
        create: vi.fn().mockResolvedValue({}),
      },
      auditLog: { findFirst: vi.fn().mockResolvedValue(null) },
    });

    // Rotated WITHOUT the previous key: clear 503, not an unhandled 500
    await withEnv({ TWO_FACTOR_ENCRYPTION_KEY: newKey, TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS: undefined }, async () => {
      const auth = new AuthService(prismaFor() as any, { log: vi.fn().mockResolvedValue({}) } as any);
      await expect(
        auth.login('u11', 'Correct-Horse-2026', 'ua', '10.2.2.2', generateTotpCode(secret, Math.floor(Date.now() / 30000))),
      ).rejects.toThrow(ServiceUnavailableException);
    });

    // Rotated WITH the previous key: login works and the secret is upgraded to the new key
    await withEnv({ TWO_FACTOR_ENCRYPTION_KEY: newKey, TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS: oldKey }, async () => {
      const prisma = prismaFor();
      const auth = new AuthService(prisma as any, { log: vi.fn().mockResolvedValue({}) } as any);
      const ok = await auth.login('u11', 'Correct-Horse-2026', 'ua', '10.2.2.3', generateTotpCode(secret, Math.floor(Date.now() / 30000)));
      expect(ok.user.id).toBe(11);
      const upgraded = prisma.user.update.mock.calls[0][0].data.twoFactorSecret as string;
      expect(upgraded).toMatch(/^enc:v2:/);
      expect(upgraded.split(':')[2]).not.toBe(stored.split(':')[2]);
      expect(decryptTwoFactorSecretWithMeta(upgraded)).toEqual({ secret, needsReencrypt: false });
    });
  });

  it('DA-21: old v1 secrets still decrypt and are flagged for re-encryption', async () => {
    await withEnv({ TWO_FACTOR_ENCRYPTION_KEY: 'v1-key-0123456789abcdef0123456789abcdef' }, () => {
      const crypto = require('node:crypto');
      const key = crypto.createHash('sha256').update(process.env.TWO_FACTOR_ENCRYPTION_KEY).digest();
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([c.update('JBSWY3DPEHPK3PXP', 'utf8'), c.final()]);
      const v1 = `enc:v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${data.toString('base64')}`;
      expect(decryptTwoFactorSecretWithMeta(v1)).toEqual({ secret: 'JBSWY3DPEHPK3PXP', needsReencrypt: true });
    });
  });

  it('DA-11: duplicate username returns 409 even when the password is also weak, and a create race maps P2002 to 409', async () => {
    const { UsersService } = await import('../src/users/users.service');
    const { ConflictException } = await import('@nestjs/common');
    const { Prisma } = await import('@prisma/client');
    const dupPrisma: any = { user: { findFirst: vi.fn().mockResolvedValue({ id: 3 }) } };
    const users = new UsersService(dupPrisma, { hashPassword: vi.fn() } as any, { log: vi.fn() } as any);
    await expect(
      users.createUser(1, { username: 'pm_user', email: 'x@sb.test', name: 'X', password: 'weak' } as any),
    ).rejects.toThrow(ConflictException);

    const racePrisma: any = {
      user: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }),
        ),
      },
    };
    const users2 = new UsersService(racePrisma, { hashPassword: vi.fn().mockResolvedValue('h') } as any, { log: vi.fn() } as any);
    await expect(
      users2.createUser(1, { username: 'newbie', email: 'n@sb.test', name: 'N', password: 'Strong-Pass-2026!' } as any),
    ).rejects.toThrow(ConflictException);
  });

  it('DA-14: handshake middleware rejects a bad Origin before the connection is accepted', async () => {
    const prisma: any = {
      session: {
        findUnique: vi.fn().mockResolvedValue({
          expiresAt: new Date(Date.now() + 60_000),
          lastActivityAt: new Date(),
          user: { ...user(3), isActive: true },
        }),
      },
    };
    const gw = new BoardGateway(prisma, {} as any, {} as any);
    let middleware: any;
    gw.afterInit({ use: (fn: any) => (middleware = fn) } as any);
    const run = (origin: string) =>
      new Promise<{ err?: Error; data: any }>((resolve) => {
        const socket: any = { handshake: { headers: { cookie: 'sb_session=abc', origin, host: 'localhost:3002' } }, data: {} };
        middleware(socket, (err?: Error) => resolve({ err, data: socket.data }));
      });
    const bad = await run('https://evil.example');
    expect(bad.err).toBeInstanceOf(Error);
    expect(bad.data.user).toBeUndefined();
    const good = await run('http://localhost:5173');
    expect(good.err).toBeUndefined();
    expect(good.data.user.id).toBe(3);
  });
});

describe('Audit 7be7985 follow-ups (DA-23, DA-24, DA-04, DA-16, DA-21)', () => {
  const setEnv = (vars: Record<string, string | undefined>) => {
    const saved: Record<string, string | undefined> = {};
    for (const k of Object.keys(vars)) {
      saved[k] = process.env[k];
      if (vars[k] === undefined) delete process.env[k];
      else process.env[k] = vars[k];
    }
    return () => {
      for (const k of Object.keys(saved)) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    };
  };

  it('DA-23: only the configured proxy address is trusted; hop counts are refused', async () => {
    const pt = await import('../src/common/proxy-trust');
    const restore = setEnv({ TRUST_PROXY: '172.28.0.10', REQUIRE_PROXY: 'true' });
    try {
      expect(pt.isTrustedProxy('172.28.0.10')).toBe(true);
      expect(pt.isTrustedProxy('::ffff:172.28.0.10')).toBe(true);
      expect(pt.isTrustedProxy('172.28.0.11')).toBe(false);
      expect(pt.isTrustedProxy('203.0.113.9')).toBe(false);
      // REQUIRE_PROXY: proxy and loopback (health check) allowed, anyone else refused
      expect(pt.isAllowedPeer('172.28.0.10')).toBe(true);
      expect(pt.isAllowedPeer('127.0.0.1')).toBe(true);
      expect(pt.isAllowedPeer('::1')).toBe(true);
      expect(pt.isAllowedPeer('203.0.113.9')).toBe(false);
      expect(pt.isAllowedPeer('172.28.0.5')).toBe(false);
      expect(pt.trustProxyProblem('1')).toMatch(/hop count/);
      expect(pt.trustProxyProblem('not-an-ip')).toMatch(/not a valid/);
      expect(pt.trustProxyProblem('10.0.0.0/8,172.28.0.10')).toBeNull();
      expect(pt.trustProxyProblem('false')).toBeNull();
    } finally {
      restore();
    }
    const restore2 = setEnv({ TRUST_PROXY: undefined, REQUIRE_PROXY: undefined });
    try {
      expect(pt.isTrustedProxy('172.28.0.10')).toBe(false);
      expect(pt.isAllowedPeer('203.0.113.9')).toBe(true); // dev: no proxy requirement
    } finally {
      restore2();
    }
  });

  it('DA-23: CSRF check ignores X-Forwarded-Host from a client that is not the proxy', async () => {
    const { AuthGuard } = await import('../src/auth/auth.guard');
    const { Reflector } = await import('@nestjs/core');
    const restore = setEnv({ TRUST_PROXY: '172.28.0.10', APP_URL: 'https://pmo.example' });
    try {
      const prisma: any = {
        session: {
          findUnique: vi.fn().mockResolvedValue({
            id: 's', expiresAt: new Date(Date.now() + 60_000), lastActivityAt: new Date(),
            user: { ...user(1), isActive: true },
          }),
          update: vi.fn(),
        },
      };
      const guard = new AuthGuard(new Reflector(), prisma, {} as any);
      const ctx = (peer: string) =>
        ({
          getHandler: () => function handler() {},
          getClass: () => class Controller {},
          switchToHttp: () => ({
            getRequest: () => ({
              method: 'POST',
              cookies: { sb_session: 'tok' },
              socket: { remoteAddress: peer },
              headers: { origin: 'https://evil.example', host: 'api:3001', 'x-forwarded-host': 'evil.example' },
            }),
          }),
        }) as any;
      await expect(guard.canActivate(ctx('203.0.113.9'))).rejects.toThrow(ForbiddenException);
    } finally {
      restore();
    }
  });

  it('DA-04: a brand-new account can make its first sign-in from a known network while that network is throttled', async () => {
    const hash = await argon2.hash('Correct-Horse-2026');
    const accounts: Record<string, any> = {
      newbie: { ...user(21), username: 'newbie', isActive: true, passwordHash: hash, twoFactorEnabled: false },
      oldtimer: { ...user(22), username: 'oldtimer', isActive: true, passwordHash: hash, twoFactorEnabled: false },
    };
    const knownNetworkIp = '10.50.0.1';
    const prisma: any = {
      user: { findFirst: vi.fn(async ({ where }: any) => accounts[where.OR[0].username] ?? null) },
      session: {
        findFirst: vi.fn().mockResolvedValue(null), // nobody known on this exact IP by session
        deleteMany: vi.fn().mockResolvedValue({}),
        create: vi.fn().mockResolvedValue({}),
      },
      auditLog: {
        findFirst: vi.fn(async ({ where }: any) => {
          if (where.actorId === 22 && !where.metadata) return { id: 1 }; // oldtimer has signed in before (elsewhere)
          if (!where.actorId && where.metadata?.equals === knownNetworkIp) return { id: 2 }; // office network is known
          return null;
        }),
      },
    };
    const auth = new AuthService(prisma, { log: vi.fn() } as any);
    for (let i = 0; i < MAX_IP_FAILURES; i++) {
      await expect(auth.login(`spray${i}`, 'x', 'ua', knownNetworkIp)).rejects.toThrow(UnauthorizedException);
    }
    // unknown usernames stay throttled (DA-22 unchanged)
    await expect(auth.login('spray-more', 'x', 'ua', knownNetworkIp)).rejects.toThrow(/from your network/);
    // existing account never seen on this IP: still throttled
    await expect(auth.login('oldtimer', 'Correct-Horse-2026', 'ua', knownNetworkIp)).rejects.toThrow(/from your network/);
    // brand-new employee's first sign-in from the office: allowed
    const ok = await auth.login('newbie', 'Correct-Horse-2026', 'ua', knownNetworkIp);
    expect(ok.user.id).toBe(21);
    // the same new account from an UNKNOWN network over the limit: refused
    const auth2 = new AuthService(prisma, { log: vi.fn() } as any);
    for (let i = 0; i < MAX_IP_FAILURES; i++) {
      await expect(auth2.login(`x${i}`, 'x', 'ua', '198.51.100.7')).rejects.toThrow(UnauthorizedException);
    }
    await expect(auth2.login('newbie', 'Correct-Horse-2026', 'ua', '198.51.100.7')).rejects.toThrow(/from your network/);
  });

  it('DA-16: upload names longer than 255 characters are refused; 181-255 are shortened to 180', async () => {
    const { FilesService, sanitizeFilename, MAX_UPLOAD_FILENAME_LENGTH } = await import('../src/files/files.service');
    expect(MAX_UPLOAD_FILENAME_LENGTH).toBe(255);
    const files = new FilesService({} as any, {} as any);
    await expect(
      files.uploadTaskFile(1, user(1) as any, { originalname: 'n'.repeat(296) + '.png', buffer: Buffer.alloc(8), size: 8, mimetype: 'image/png' } as any),
    ).rejects.toThrow(/too long/);
    expect(sanitizeFilename('n'.repeat(240) + '.png').length).toBe(180);
  });

  it('DA-21: re-encryption script moves every readable secret to the current key and reports unreadable ones', async () => {
    const { reencryptAllTwoFactorSecrets } = await import('../src/scripts/reencrypt-2fa');
    const oldKey = 'old-key-0123456789abcdef0123456789abcdef';
    const newKey = 'new-key-fedcba9876543210fedcba9876543210';
    let onOld = '';
    let restore = setEnv({ TWO_FACTOR_ENCRYPTION_KEY: oldKey, TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS: undefined });
    onOld = encryptTwoFactorSecret('JBSWY3DPEHPK3PXP');
    restore();
    restore = setEnv({ TWO_FACTOR_ENCRYPTION_KEY: newKey, TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS: oldKey });
    try {
      const onNew = encryptTwoFactorSecret('KRSXG5CTMVRXEZLU');
      const updates: any[] = [];
      const prisma: any = {
        user: {
          findMany: vi.fn().mockResolvedValue([
            { id: 1, username: 'a', twoFactorSecret: onOld },
            { id: 2, username: 'b', twoFactorSecret: onNew },
            { id: 3, username: 'c', twoFactorSecret: 'enc:v2:deadbeef:AAAA:AAAA:AAAA' },
          ]),
          update: vi.fn(async (args: any) => updates.push(args)),
        },
      };
      const dry = await reencryptAllTwoFactorSecrets(prisma, true);
      expect(dry).toMatchObject({ total: 3, reencrypted: 1, alreadyCurrent: 1 });
      expect(updates).toHaveLength(0);
      const r = await reencryptAllTwoFactorSecrets(prisma, false);
      expect(r.reencrypted).toBe(1);
      expect(r.unreadable.map((u) => u.id)).toEqual([3]);
      expect(decryptTwoFactorSecretWithMeta(updates[0].data.twoFactorSecret)).toEqual({ secret: 'JBSWY3DPEHPK3PXP', needsReencrypt: false });
    } finally {
      restore();
    }
  });
});

describe('Audit f834190 follow-ups (DA-25, DA-26)', () => {
  it('DA-25: a never-used account gets only 3 first-sign-in attempts on a throttled network', async () => {
    const { MAX_FIRST_LOGIN_ATTEMPTS_PER_ACCOUNT } = await import('../src/auth/auth.service');
    expect(MAX_FIRST_LOGIN_ATTEMPTS_PER_ACCOUNT).toBe(3);
    const hash = await argon2.hash('Correct-Horse-2026');
    const fresh = (id: number) => ({ ...user(id), username: `fresh${id}`, isActive: true, passwordHash: hash, twoFactorEnabled: false });
    const ip = '10.60.0.1';
    const prisma: any = {
      user: {
        findFirst: vi.fn(async ({ where }: any) => {
          const m = /^fresh(\d+)$/.exec(where.OR[0].username);
          return m ? fresh(Number(m[1])) : null;
        }),
      },
      session: { findFirst: vi.fn().mockResolvedValue(null), deleteMany: vi.fn().mockResolvedValue({}), create: vi.fn().mockResolvedValue({}) },
      auditLog: {
        findFirst: vi.fn(async ({ where }: any) => (!where.actorId && where.metadata?.equals === ip ? { id: 1 } : null)),
      },
    };
    const auth = new AuthService(prisma, { log: vi.fn() } as any);
    for (let i = 0; i < MAX_IP_FAILURES; i++) {
      await expect(auth.login(`nobody${i}`, 'x', 'ua', ip)).rejects.toThrow(UnauthorizedException);
    }
    // guessing against one never-used account: 3 tries, then refused even with the right password
    for (let i = 0; i < 3; i++) {
      await expect(auth.login('fresh50', 'wrong-guess', 'ua', ip)).rejects.toThrow(UnauthorizedException);
    }
    await expect(auth.login('fresh50', 'Correct-Horse-2026', 'ua', ip)).rejects.toThrow(/from your network/);
    // a real new employee who types the right password still gets in
    const ok = await auth.login('fresh51', 'Correct-Horse-2026', 'ua', ip);
    expect(ok.user.id).toBe(51);
  });

  it('DA-25: the first-sign-in allowance stops at the network cap (40)', async () => {
    const { MAX_IP_FAILURES_FIRST_LOGIN } = await import('../src/auth/auth.service');
    expect(MAX_IP_FAILURES_FIRST_LOGIN).toBe(40);
    const hash = await argon2.hash('Correct-Horse-2026');
    const ip = '10.61.0.1';
    const prisma: any = {
      user: {
        findFirst: vi.fn(async ({ where }: any) => {
          const m = /^fresh(\d+)$/.exec(where.OR[0].username);
          return m ? { ...user(Number(m[1])), isActive: true, passwordHash: hash, twoFactorEnabled: false } : null;
        }),
      },
      session: { findFirst: vi.fn().mockResolvedValue(null) },
      auditLog: { findFirst: vi.fn(async ({ where }: any) => (!where.actorId ? { id: 1 } : null)) },
    };
    const auth = new AuthService(prisma, { log: vi.fn() } as any);
    const outcomes: string[] = [];
    for (let i = 0; i < 60; i++) {
      try {
        await auth.login(`fresh${100 + i}`, 'wrong-guess', 'ua', ip);
      } catch (e: any) {
        outcomes.push(e instanceof ForbiddenException ? '403' : '401');
      }
    }
    // one guess each against 60 never-used accounts: only the first 40 network attempts are answered
    expect(outcomes.filter((o) => o === '401').length).toBe(MAX_IP_FAILURES_FIRST_LOGIN);
    expect(outcomes.filter((o) => o === '403').length).toBe(60 - MAX_IP_FAILURES_FIRST_LOGIN);
  });

  it('DA-26: an administrator can clear another user\'s 2FA (audited), never their own', async () => {
    const { UsersService } = await import('../src/users/users.service');
    const { NotFoundException } = await import('@nestjs/common');
    const { UsersController } = await import('../src/users/users.controller');
    const { REQUIRED_APP_ROLES_KEY } = await import('../src/auth/roles.decorator');
    const { AppRole } = await import('@prisma/client');
    // route is administrator-only
    const roles = Reflect.getMetadata(REQUIRED_APP_ROLES_KEY, UsersController.prototype.resetTwoFactor);
    expect(roles).toEqual([AppRole.ADMINISTRATOR]);

    const audit = { log: vi.fn() };
    const auth = { disconnectUser: vi.fn() };
    const prisma: any = {
      user: {
        findUnique: vi.fn(async ({ where }: any) =>
          where.id === 7 ? { id: 7, twoFactorEnabled: true, twoFactorSecret: 'enc:v2:dead:AA:AA:AA' } : null,
        ),
        update: vi.fn((args: any) => ({ op: 'update', args })),
      },
      session: { deleteMany: vi.fn((args: any) => ({ op: 'deleteSessions', args })) },
      $transaction: vi.fn(async (ops: any[]) => ops),
    };
    const svc = new UsersService(prisma, auth as any, audit as any);
    await expect(svc.resetTwoFactor(1, 1)).rejects.toThrow(BadRequestException);
    await expect(svc.resetTwoFactor(1, 999)).rejects.toThrow(NotFoundException);
    const r = await svc.resetTwoFactor(1, 7);
    expect(r).toEqual({ ok: true, twoFactorEnabled: false });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { twoFactorEnabled: false, twoFactorSecret: null, twoFactorLastStep: null },
    });
    expect(prisma.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 7 } });
    expect(auth.disconnectUser).toHaveBeenCalledWith(7);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ actorId: 1, action: 'USER_2FA_RESET', entityId: 7 }));
  });
});
