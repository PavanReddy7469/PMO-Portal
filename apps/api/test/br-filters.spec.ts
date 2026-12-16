import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AppRole } from '@prisma/client';
import { TasksService } from '../src/tasks/tasks.service';
import { ProjectRole } from '@superbee/shared';

describe('Multi-field AND / Within-field OR Filters (BR-44)', () => {
  let prisma: any;
  let service: TasksService;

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
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const projectsService: any = {
      assertProjectAccess: vi.fn().mockResolvedValue(ProjectRole.PROJECT_MANAGER),
    };
    service = new TasksService(
      prisma,
      projectsService,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  it('applies OR within status/priority/owner fields and AND across fields with date bounds', async () => {
    await service.listProjectTasks(1, pmUser, {
      view: 'all',
      statuses: 'OPEN,IN_REVIEW',
      priorities: '1,2',
      ownerIds: '5,unassigned',
      taskListIds: '3,none',
      dueFrom: '2026-12-15',
      dueTo: '2026-12-31',
    });

    expect(prisma.task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          projectId: 1,
          AND: expect.arrayContaining([
            { status: { in: ['OPEN', 'IN_REVIEW'] } },
            { OR: [{ assigneeId: { in: [5] } }, { assigneeId: null }] },
            { OR: [{ taskListId: { in: [3] } }, { taskListId: null }] },
            { priority: { in: [1, 2] } },
            {
              dueDate: {
                gte: new Date('2026-12-15T00:00:00.000Z'),
                lte: new Date('2026-12-31T00:00:00.000Z'),
              },
            },
          ]),
        },
      }),
    );
  });
});
