import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { AppRole, DeliverableStatus, TaskStatus } from '@prisma/client';
import { TasksService } from '../src/tasks/tasks.service';
import { HierarchyService } from '../src/hierarchy/hierarchy.service';
import { ProjectRole } from '@superbee/shared';

describe('Day 2 Task Rules (BR-06, BR-08, BR-10..13, BR-16, BR-17, BR-24, BR-25)', () => {
  let prisma: any;
  let projectsService: any;
  let depsService: any;
  let boardGateway: any;
  let audit: any;
  let tasksService: TasksService;
  let hierarchyService: HierarchyService;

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

  const engUser = {
    ...pmUser,
    id: 2,
    username: 'eng',
    appRole: AppRole.USER,
  };

  const viewerUser = {
    ...pmUser,
    id: 3,
    username: 'viewer',
    appRole: AppRole.USER,
  };

  beforeEach(() => {
    const tx = {
      task: {
        aggregate: vi.fn().mockResolvedValue({ _max: { priority: 2 } }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockImplementation(async ({ data }) => ({ id: 100, ...data })),
        update: vi.fn().mockImplementation(async ({ data }) => ({ id: 10, ...data })),
      },
      taskHistory: {
        create: vi.fn().mockResolvedValue({ id: 1 }),
      },
    };

    prisma = {
      $transaction: vi.fn().mockImplementation(async (fn: any) => {
        if (typeof fn === 'function') return fn(tx);
        return Promise.all(fn);
      }),
      project: {
        findUnique: vi.fn().mockResolvedValue({
          id: 1,
          code: 'MC01',
          columns: [{ id: 1, status: TaskStatus.OPEN, position: 1 }],
        }),
      },
      projectColumn: {
        findFirst: vi.fn().mockResolvedValue({ id: 4, status: TaskStatus.DONE }),
      },
      milestone: {
        findFirst: vi.fn(),
        delete: vi.fn(),
      },
      taskList: {
        findFirst: vi.fn(),
        updateMany: vi.fn(),
        delete: vi.fn(),
      },
      task: {
        findMany: vi.fn().mockResolvedValue([{ code: 'MC01-001' }, { code: 'MC01-002' }]),
        findUnique: vi.fn(),
        updateMany: vi.fn(),
      },
      subtask: {
        findUnique: vi.fn(),
        delete: vi.fn(),
      },
      completionReport: {
        findFirst: vi.fn(),
      },
      _tx: tx,
    };

    projectsService = {
      assertProjectAccess: vi.fn().mockImplementation(async (_pid, user) => {
        if (user.id === 1) return ProjectRole.PROJECT_MANAGER;
        if (user.id === 2) return ProjectRole.ENGINEER;
        return ProjectRole.VIEWER;
      }),
    };
    depsService = { rescheduleDependentsIfEnabled: vi.fn() };
    boardGateway = { emitProjectEvent: vi.fn() };
    audit = { log: vi.fn() };

    tasksService = new TasksService(
      prisma,
      projectsService,
      depsService,
      boardGateway,
      { createInAppNotification: vi.fn().mockResolvedValue({}) } as any,
      audit,
    );
    hierarchyService = new HierarchyService(prisma, projectsService, audit);
  });

  it('BR-06: generates sequential project-coded task IDs', async () => {
    const code = await tasksService.generateNextTaskCode(1, 'MC01');
    expect(code).toBe('MC01-003');
  });

  it('BR-08: task list milestone overrides submitted milestone', async () => {
    prisma.taskList.findFirst.mockResolvedValue({ id: 50, milestoneId: 77 });
    const created = await tasksService.createTask(1, pmUser, {
      title: 'Test Task',
      milestoneId: 12, // should be overridden by taskList.milestoneId (77)
      taskListId: 50,
    });
    expect(created.milestoneId).toBe(77);
    expect(created.taskListId).toBe(50);
  });

  it('BR-10: deleting a milestone unfiles tasks and task lists without deleting tasks', async () => {
    prisma.milestone.findFirst.mockResolvedValue({ id: 5, projectId: 1 });
    await hierarchyService.deleteMilestone(1, 5, pmUser);
    expect(prisma.task.updateMany).toHaveBeenCalledWith({
      where: { projectId: 1, milestoneId: 5 },
      data: { milestoneId: null },
    });
    expect(prisma.taskList.updateMany).toHaveBeenCalledWith({
      where: { projectId: 1, milestoneId: 5 },
      data: { milestoneId: null },
    });
  });

  it('BR-11: task created without priority joins end of queue', async () => {
    const created = await tasksService.createTask(1, pmUser, {
      title: 'Queued Task',
    });
    expect(created.priority).toBe(3); // max was 2
  });

  it('BR-16: Viewer and unassigned Engineer cannot change task status', async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: 10,
      projectId: 1,
      assigneeId: 99,
      isActive: true,
      status: TaskStatus.OPEN,
      priority: 1,
    });

    await expect(
      tasksService.changeStatus(10, viewerUser, TaskStatus.WORK_IN_PROGRESS),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      tasksService.changeStatus(10, engUser, TaskStatus.WORK_IN_PROGRESS),
    ).rejects.toThrow(ForbiddenException);
  });

  it('BR-17 & BR-13: closing without approved report is refused; closing with approved report drops to P0 and shifts queue', async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: 10,
      projectId: 1,
      assigneeId: 2,
      isActive: true,
      status: TaskStatus.IN_REVIEW,
      priority: 1,
    });
    prisma.completionReport.findFirst.mockResolvedValue(null);

    await expect(
      tasksService.changeStatus(10, pmUser, TaskStatus.DONE),
    ).rejects.toThrow('This task needs an approved deliverable before it can be closed');

    // Now with approved report:
    prisma.completionReport.findFirst.mockResolvedValue({
      id: 500,
      status: DeliverableStatus.APPROVED,
    });

    const closed = await tasksService.changeStatus(10, pmUser, TaskStatus.DONE);
    expect(closed.priority).toBe(0);
    expect(closed.isActive).toBe(false);
    expect(prisma._tx.task.updateMany).toHaveBeenCalledWith({
      where: {
        projectId: 1,
        isActive: true,
        assigneeId: 2,
        id: { not: 10 },
        priority: { gt: 1 },
      },
      data: { priority: { decrement: 1 } },
    });
  });

  it('BR-25: Engineer cannot delete a subtask', async () => {
    prisma.subtask.findUnique.mockResolvedValue({
      id: 20,
      taskId: 10,
      assigneeId: 2,
      task: { projectId: 1, assigneeId: 2 },
    });

    await expect(tasksService.deleteSubtask(20, engUser)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
