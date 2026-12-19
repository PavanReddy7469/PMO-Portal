import { describe, it, expect, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { AppRole } from '@prisma/client';
import * as argon2 from 'argon2';
import {
  AuthService,
  MAX_IP_FAILURES,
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
