import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { AircraftType, AppRole } from '@prisma/client';
import { ProjectsService } from '../src/projects/projects.service';
import { ProjectRole } from '@superbee/shared';

describe('BR-01..04 & BR-30..31: Projects, Codes, and Members', () => {
  let prisma: any;
  let audit: any;
  let service: ProjectsService;

  const adminUser = {
    id: 1,
    username: 'sudheep',
    email: 'sudheep@superbee.test',
    name: 'Sudheep',
    employeeId: 'SB001',
    appRole: AppRole.ADMINISTRATOR,
    mustChangePassword: false,
    twoFactorEnabled: false,
    isLdap: false,
    authMethod: 'session' as const,
  };

  const pmUser = {
    ...adminUser,
    id: 2,
    username: 'pm_user',
    appRole: AppRole.MANAGER,
  };

  const engineerUser = {
    ...adminUser,
    id: 3,
    username: 'eng_user',
    appRole: AppRole.USER,
  };

  beforeEach(() => {
    prisma = {
      project: {
        findUnique: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockImplementation(async ({ data }) => ({
          id: 10,
          ...data,
        })),
      },
      projectMember: {
        findUnique: vi.fn(),
        create: vi.fn().mockImplementation(async ({ data }) => data),
        update: vi.fn().mockImplementation(async ({ data }) => data),
        delete: vi.fn(),
      },
      user: {
        findUnique: vi.fn(),
      },
    };
    audit = { log: vi.fn() };
    service = new ProjectsService(prisma, audit);
  });

  it('BR-01: refuses creating a project without a valid aircraft type', async () => {
    await expect(
      service.createProject(adminUser, {
        name: 'Test Project',
        projectType: 'INVALID' as any,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('BR-02: validates code format, strips spaces, uppercases, and auto-increments', async () => {
    prisma.project.findUnique.mockResolvedValue(null);
    const code = await service.resolveProjectCode(AircraftType.MC, ' mc 05 ');
    expect(code).toBe('MC05');

    await expect(
      service.resolveProjectCode(AircraftType.FW, 'MC01'),
    ).rejects.toThrow(BadRequestException);

    prisma.project.findMany.mockResolvedValue([{ code: 'HI01' }, { code: 'HI02' }]);
    const autoCode = await service.resolveProjectCode(AircraftType.HI);
    expect(autoCode).toBe('HI03');
  });

  it('BR-04: assigns chosen owner as Project Manager and seeds 4 columns + P5 default', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 5, isActive: true });
    const created: any = await service.createProject(adminUser, {
      name: 'FixedWing X',
      projectType: AircraftType.FW,
      ownerId: 5,
    });
    expect(created.priorityDefault).toBe(5);
    expect(created.columns.create).toHaveLength(4);
    expect(created.members.create).toEqual(
      expect.arrayContaining([
        { userId: 5, role: ProjectRole.PROJECT_MANAGER },
      ]),
    );
  });

  it('BR-30 & BR-31: enforces manager-only membership, active user, no self-remove, no self-role-change unless Admin', async () => {
    prisma.project.findUnique.mockResolvedValue({ id: 10, code: 'MC01' });

    // Engineer cannot add members
    prisma.projectMember.findUnique.mockResolvedValue({
      role: ProjectRole.ENGINEER,
    });
    await expect(
      service.addMember(10, engineerUser, 4, ProjectRole.ENGINEER),
    ).rejects.toThrow(ForbiddenException);

    // PM cannot remove self
    prisma.projectMember.findUnique.mockResolvedValue({
      role: ProjectRole.PROJECT_MANAGER,
    });
    await expect(
      service.removeMember(10, pmUser, pmUser.id),
    ).rejects.toThrow(ForbiddenException);

    // PM cannot change own role (only Admin can)
    await expect(
      service.updateMemberRole(10, pmUser, pmUser.id, ProjectRole.VIEWER),
    ).rejects.toThrow(ForbiddenException);

    // PM cannot add inactive user
    prisma.user.findUnique.mockResolvedValue({ id: 99, isActive: false });
    await expect(
      service.addMember(10, pmUser, 99, ProjectRole.ENGINEER),
    ).rejects.toThrow(BadRequestException);

    // PM cannot add duplicate user
    prisma.user.findUnique.mockResolvedValue({ id: 4, isActive: true });
    prisma.projectMember.findUnique
      .mockResolvedValueOnce({ role: ProjectRole.PROJECT_MANAGER }) // actor check
      .mockResolvedValueOnce({ userId: 4, role: ProjectRole.ENGINEER }); // existing member
    await expect(
      service.addMember(10, pmUser, 4, ProjectRole.ENGINEER),
    ).rejects.toThrow(ConflictException);
  });
});
