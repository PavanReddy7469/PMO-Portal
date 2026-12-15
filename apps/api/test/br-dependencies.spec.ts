import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { AppRole, DependencyType } from '@prisma/client';
import { DependenciesService } from '../src/dependencies/dependencies.service';
import { ProjectRole } from '@superbee/shared';

describe('BR-27, BR-28, BR-29: Dependencies and Auto-Rescheduling', () => {
  let prisma: any;
  let projectsService: any;
  let service: DependenciesService;

  const pmUser = {
    id: 1,
    username: 'pm',
    email: 'pm@sb.test',
    name: 'PM',
    employeeId: 'SB003',
    appRole: AppRole.MANAGER,
    mustChangePassword: false,
    twoFactorEnabled: false,
    isLdap: false,
    authMethod: 'session' as const,
  };

  beforeEach(() => {
    prisma = {
      task: {
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      taskDependency: {
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockImplementation(async ({ data }) => ({ id: 1, ...data })),
      },
      project: {
        findUnique: vi.fn(),
      },
    };
    projectsService = {
      assertProjectAccess: vi.fn().mockResolvedValue(ProjectRole.PROJECT_MANAGER),
    };
    service = new DependenciesService(prisma, projectsService);
  });

  it('BR-28: refuses self-dependency and cross-project dependency', async () => {
    await expect(
      service.addDependency(1, pmUser, { dependsOnTaskId: 1 }),
    ).rejects.toThrow(BadRequestException);

    prisma.task.findUnique
      .mockResolvedValueOnce({ id: 1, projectId: 10 })
      .mockResolvedValueOnce({ id: 2, projectId: 20 });

    await expect(
      service.addDependency(1, pmUser, { dependsOnTaskId: 2 }),
    ).rejects.toThrow(BadRequestException);
  });

  it('BR-28: refuses duplicate dependency and cycles', async () => {
    prisma.task.findUnique
      .mockResolvedValueOnce({ id: 1, projectId: 10 })
      .mockResolvedValueOnce({ id: 2, projectId: 10 });
    prisma.taskDependency.findUnique.mockResolvedValueOnce({ id: 99 });

    await expect(
      service.addDependency(1, pmUser, { dependsOnTaskId: 2 }),
    ).rejects.toThrow(ConflictException);

    // Cycle: 2 -> 3 -> 1 already exists, trying to add 1 -> 2
    prisma.task.findUnique
      .mockResolvedValueOnce({ id: 1, projectId: 10 })
      .mockResolvedValueOnce({ id: 2, projectId: 10 });
    prisma.taskDependency.findUnique.mockResolvedValueOnce(null);
    prisma.taskDependency.findMany.mockResolvedValueOnce([
      { taskId: 2, dependsOnTaskId: 3 },
      { taskId: 3, dependsOnTaskId: 1 },
    ]);

    await expect(
      service.addDependency(1, pmUser, {
        dependsOnTaskId: 2,
        type: DependencyType.FS,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('BR-29: auto-reschedule shifts dependent tasks preserving duration', async () => {
    prisma.project.findUnique.mockResolvedValue({ autoReschedule: true });
    prisma.task.findUnique
      .mockResolvedValueOnce({
        id: 1,
        startDate: new Date('2026-12-20T00:00:00.000Z'),
        dueDate: new Date('2026-12-22T00:00:00.000Z'),
      })
      .mockResolvedValueOnce({
        id: 2,
        startDate: new Date('2026-12-23T00:00:00.000Z'),
        dueDate: new Date('2026-12-25T00:00:00.000Z'),
      });

    prisma.taskDependency.findMany
      .mockResolvedValueOnce([
        {
          type: DependencyType.FS,
          lagDays: 0,
          task: {
            id: 2,
            startDate: new Date('2026-12-21T00:00:00.000Z'), // breaks FS (must be >= Dec 23)
            dueDate: new Date('2026-12-23T00:00:00.000Z'), // 2-day duration
          },
        },
      ])
      .mockResolvedValueOnce([]);

    const changes = await service.rescheduleDependentsIfEnabled(10, 1);
    expect(changes).toBe(1);
    expect(prisma.task.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: {
        startDate: new Date('2026-12-23T00:00:00.000Z'),
        dueDate: new Date('2026-12-25T00:00:00.000Z'),
      },
    });
  });
});
