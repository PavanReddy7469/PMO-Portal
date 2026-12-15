import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AppRole } from '@prisma/client';
import { AnalyticsService } from '../src/analytics/analytics.service';
import { ProjectRole } from '@superbee/shared';

describe('BR-09 & BR-44: Task Tree, Search Bounds & Dashboards', () => {
  let prisma: any;
  let projectsService: any;
  let service: AnalyticsService;

  const user = {
    id: 2,
    username: 'eng',
    email: 'eng@sb.test',
    name: 'Eng',
    employeeId: 'SB005',
    appRole: AppRole.USER,
    mustChangePassword: false,
    twoFactorEnabled: false,
    isLdap: false,
    authMethod: 'session' as const,
  };

  beforeEach(() => {
    prisma = {
      projectMember: {
        findMany: vi.fn().mockResolvedValue([{ projectId: 1 }]),
      },
      milestone: {
        findMany: vi.fn().mockResolvedValue([{ id: 10, title: 'M1' }]),
      },
      taskList: {
        findMany: vi.fn().mockResolvedValue([{ id: 20, milestoneId: 10, title: 'L1' }]),
      },
      task: {
        findMany: vi.fn().mockResolvedValue([
          { id: 1, milestoneId: 10, taskListId: 20, subtasks: [] },
          { id: 2, milestoneId: null, taskListId: null, subtasks: [] },
        ]),
      },
    };
    projectsService = {
      assertProjectAccess: vi.fn().mockResolvedValue(ProjectRole.ENGINEER),
    };
    service = new AnalyticsService(prisma, projectsService);
  });

  it('BR-09: Task Tree places tasks without milestone/list in unassignedTasks', async () => {
    const tree = await service.getTaskTree(1, user);
    expect(tree.milestones).toHaveLength(1);
    expect(tree.milestones[0].taskLists[0].tasks).toHaveLength(1);
    expect(tree.unassignedTasks).toHaveLength(1);
    expect(tree.unassignedTasks[0].id).toBe(2);
  });

  it('BR-44: Search scopes to user projects and applies date range bounds', async () => {
    await service.searchTasks(user, {
      q: 'rotor',
      startDate: '2026-12-15',
      endDate: '2026-12-31',
    });

    expect(prisma.task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          projectId: { in: [1] },
          dueDate: {
            gte: new Date('2026-12-15T00:00:00.000Z'),
            lte: new Date('2026-12-31T00:00:00.000Z'),
          },
        }),
      }),
    );
  });
});
