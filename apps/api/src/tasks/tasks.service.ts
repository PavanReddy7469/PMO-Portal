import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AppRole,
  DeliverableStatus,
  SubtaskStatus,
  TaskStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { DependenciesService } from '../dependencies/dependencies.service';
import { BoardGateway } from '../realtime/board.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../common/audit.service';
import { assertNotBackdated } from '../common/date.util';
import { AuthenticatedUser } from '../auth/roles.decorator';
import { canPerformAction, formatUserDisplayName } from '@superbee/shared';

export interface CreateTaskInput {
  title: string;
  description?: string;
  assigneeId?: number | null;
  milestoneId?: number | null;
  taskListId?: number | null;
  priority?: number;
  startDate?: string | null;
  dueDate?: string | null;
  color?: string;
  category?: string;
  tags?: string[];
}

export interface TaskFilterQuery {
  view?: 'open' | 'closed' | 'all' | 'overdue' | 'my';
  search?: string;
  taskName?: string;
  statuses?: string; // comma-separated TaskStatus
  taskStates?: string; // comma-separated 'active' | 'closed'
  ownerIds?: string; // comma-separated userIds or 'unassigned'
  taskListIds?: string; // comma-separated taskListIds or 'none'
  priorities?: string; // comma-separated numbers 0..10
  startFrom?: string;
  startTo?: string;
  dueFrom?: string;
  dueTo?: string;
}

export interface UpdateTaskInput {
  title?: string;
  description?: string | null;
  assigneeId?: number | null;
  milestoneId?: number | null;
  taskListId?: number | null;
  priority?: number;
  startDate?: string | null;
  dueDate?: string | null;
  color?: string;
  category?: string | null;
  tags?: string[];
}

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly dependenciesService: DependenciesService,
    private readonly boardGateway: BoardGateway,
    private readonly notificationsService: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Keep an assignee's open priority queue gap-free and duplicate-free (P1..PN)
   * without affecting any other person's priorities.
   */
  private async repackAssigneeQueue(
    tx: any,
    projectId: number,
    assigneeId: number | null,
  ) {
    const rows =
      (await tx.task.findMany?.({
        where: { projectId, isActive: true, assigneeId },
        orderBy: [{ priority: 'asc' }, { id: 'asc' }],
        select: { id: true, priority: true },
      })) ?? [];
    for (let i = 0; i < rows.length; i++) {
      const desired = i + 1;
      if (rows[i].priority !== desired) {
        await tx.task.update({
          where: { id: rows[i].id },
          data: { priority: desired },
        });
      }
    }
  }

  /**
   * BR-06: Generate next task code for project (e.g. MC01-001).
   */
  async generateNextTaskCode(projectId: number, projectCode: string): Promise<string> {
    const existing = await this.prisma.task.findMany({
      where: { projectId, code: { startsWith: `${projectCode}-` } },
      select: { code: true },
    });

    let maxNum = 0;
    const prefixLen = projectCode.length + 1;
    for (const row of existing) {
      const suffix = row.code.slice(prefixLen);
      const parsed = parseInt(suffix, 10);
      if (!Number.isNaN(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }

    return `${projectCode}-${String(maxNum + 1).padStart(3, '0')}`;
  }

  /**
   * BR-08: If a task list is chosen, its milestone is used regardless of what milestone was sent.
   * A milestone or list from another project is ignored.
   */
  private async resolveGrouping(
    projectId: number,
    milestoneId?: number | null,
    taskListId?: number | null,
  ): Promise<{ milestoneId: number | null; taskListId: number | null }> {
    if (taskListId) {
      const list = await this.prisma.taskList.findFirst({
        where: { id: taskListId, projectId },
      });
      if (!list) {
        throw new BadRequestException(
          'Task list does not belong to this project.',
        );
      }
      return {
        taskListId: list.id,
        milestoneId: list.milestoneId ?? null,
      };
    }

    if (milestoneId) {
      const milestone = await this.prisma.milestone.findFirst({
        where: { id: milestoneId, projectId },
      });
      if (!milestone) {
        throw new BadRequestException(
          'Milestone does not belong to this project.',
        );
      }
      return { milestoneId: milestone.id, taskListId: null };
    }

    return { milestoneId: null, taskListId: null };
  }

  private async assertProjectMember(projectId: number, userId: number) {
    if (!this.prisma.projectMember?.findUnique) return;
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
    });
    if (!member) {
      throw new BadRequestException(
        'Assignee must be a member of this project.',
      );
    }
  }

  async createTask(
    projectId: number,
    user: AuthenticatedUser,
    input: CreateTaskInput,
  ) {
    const role = await this.projectsService.assertProjectAccess(projectId, user);
    if (
      !canPerformAction('task:create', {
        appRole: user.appRole,
        projectRole: role,
      })
    ) {
      throw new ForbiddenException('You do not have permission to create tasks.');
    }

    if (!input.title || !input.title.trim()) {
      throw new BadRequestException('Task title is required.');
    }

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: { columns: { orderBy: { position: 'asc' } } },
    });
    if (!project) throw new NotFoundException('Project not found.');

    // BR-05: No backdating & DA-10: dueDate >= startDate
    const startDate = assertNotBackdated(input.startDate, null, 'startDate');
    const dueDate = assertNotBackdated(input.dueDate, null, 'dueDate');
    if (startDate && dueDate && dueDate.getTime() < startDate.getTime()) {
      throw new BadRequestException(
        'Due date cannot be earlier than start date.',
      );
    }

    if (input.assigneeId) {
      await this.assertProjectMember(projectId, input.assigneeId);
    }

    // BR-08: Milestone & task list resolution
    const grouping = await this.resolveGrouping(
      projectId,
      input.milestoneId,
      input.taskListId,
    );

    const code = await this.generateNextTaskCode(projectId, project.code);
    const openColumn =
      project.columns.find((c) => c.status === TaskStatus.OPEN) ??
      project.columns[0];

    const task = await this.prisma.$transaction(async (tx) => {
      // BR-11 & BR-12: Per-assignee priority queue placement (independent per user)
      const targetAssigneeId = input.assigneeId ?? null;
      let targetPriority = input.priority;
      if (!targetPriority || targetPriority < 1) {
        const agg = await tx.task.aggregate({
          where: { projectId, isActive: true, assigneeId: targetAssigneeId },
          _max: { priority: true },
        });
        targetPriority = (agg._max.priority ?? 0) + 1;
      } else {
        await tx.task.updateMany({
          where: {
            projectId,
            isActive: true,
            assigneeId: targetAssigneeId,
            priority: { gte: targetPriority },
          },
          data: { priority: { increment: 1 } },
        });
      }

      const created = await tx.task.create({
        data: {
          projectId,
          code,
          title: input.title.trim(),
          description: input.description ?? null,
          status: TaskStatus.OPEN,
          columnId: openColumn?.id ?? null,
          priority: targetPriority,
          color: input.color ?? '#3b82f6',
          category: input.category ?? null,
          tags: input.tags ?? [],
          assigneeId: targetAssigneeId,
          creatorId: user.id,
          milestoneId: grouping.milestoneId,
          taskListId: grouping.taskListId,
          startDate: startDate ?? null,
          dueDate: dueDate ?? null,
          isActive: true,
        },
        include: {
          assignee: { select: { id: true, name: true, employeeId: true } },
        },
      });

      await this.repackAssigneeQueue(tx, projectId, targetAssigneeId);

      await tx.taskHistory.create({
        data: {
          taskId: created.id,
          projectId,
          userId: user.id,
          event: 'TASK_CREATED',
          newValue: `${created.code}: ${created.title}`,
        },
      });

      return created;
    });

    this.boardGateway.emitProjectEvent(projectId, 'task:created', task);
    if (task.assigneeId && task.assigneeId !== user.id) {
      await this.notificationsService
        .createInAppNotification(
          task.assigneeId,
          `Assigned: ${task.code}`,
          `${user.name} assigned "${task.title}" to you.`,
          `/projects/${projectId}?task=${task.id}`,
        )
        .catch(() => {});
    }
    return task;
  }

  private buildTaskFilterWhere(query?: TaskFilterQuery): any {
    const andClauses: any[] = [];

    // BR-44: Typing in search searches all tasks instead of combining with selected view
    if (query?.search && query.search.trim()) {
      const q = query.search.trim();
      andClauses.push({
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { code: { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
        ],
      });
    } else if (query?.view) {
      switch (query.view) {
        case 'closed':
          andClauses.push({ isActive: false });
          break;
        case 'all':
          break;
        case 'overdue':
          andClauses.push({ isActive: true, dueDate: { lt: new Date() } });
          break;
        case 'open':
          andClauses.push({ isActive: true });
          break;
      }
    }

    if (query?.taskName && query.taskName.trim()) {
      const nameQ = query.taskName.trim();
      andClauses.push({
        OR: [
          { title: { contains: nameQ, mode: 'insensitive' } },
          { code: { contains: nameQ, mode: 'insensitive' } },
        ],
      });
    }

    if (query?.statuses && query.statuses.trim()) {
      const list = query.statuses
        .split(',')
        .map((s) => s.trim())
        .filter((s) => Object.values(TaskStatus).includes(s as TaskStatus));
      if (list.length > 0) {
        andClauses.push({ status: { in: list } });
      }
    }

    if (query?.taskStates && query.taskStates.trim()) {
      const states = query.taskStates.split(',').map((s) => s.trim().toLowerCase());
      const hasActive = states.includes('active');
      const hasClosed = states.includes('closed');
      if (hasActive && !hasClosed) andClauses.push({ isActive: true });
      if (!hasActive && hasClosed) andClauses.push({ isActive: false });
    }

    if (query?.ownerIds && query.ownerIds.trim()) {
      const tokens = query.ownerIds.split(',').map((s) => s.trim());
      const includeUnassigned = tokens.includes('unassigned');
      const numericIds = tokens
        .filter((t) => t !== 'unassigned')
        .map((t) => Number(t))
        .filter((n) => !Number.isNaN(n));

      const ownerOr: any[] = [];
      if (numericIds.length > 0) ownerOr.push({ assigneeId: { in: numericIds } });
      if (includeUnassigned) ownerOr.push({ assigneeId: null });
      if (ownerOr.length > 0) andClauses.push({ OR: ownerOr });
    }

    if (query?.taskListIds && query.taskListIds.trim()) {
      const tokens = query.taskListIds.split(',').map((s) => s.trim());
      const includeNone = tokens.includes('none');
      const numericIds = tokens
        .filter((t) => t !== 'none')
        .map((t) => Number(t))
        .filter((n) => !Number.isNaN(n));

      const listOr: any[] = [];
      if (numericIds.length > 0) listOr.push({ taskListId: { in: numericIds } });
      if (includeNone) listOr.push({ taskListId: null });
      if (listOr.length > 0) andClauses.push({ OR: listOr });
    }

    if (query?.priorities && query.priorities.trim()) {
      const nums = query.priorities
        .split(',')
        .map((p) => Number(p.trim()))
        .filter((n) => !Number.isNaN(n));
      if (nums.length > 0) {
        andClauses.push({ priority: { in: nums } });
      }
    }

    if (query?.startFrom || query?.startTo) {
      const range: any = {};
      if (query.startFrom) range.gte = new Date(`${query.startFrom.slice(0, 10)}T00:00:00.000Z`);
      if (query.startTo) range.lte = new Date(`${query.startTo.slice(0, 10)}T00:00:00.000Z`);
      andClauses.push({ startDate: range });
    }

    if (query?.dueFrom || query?.dueTo) {
      const range: any = {};
      if (query.dueFrom) range.gte = new Date(`${query.dueFrom.slice(0, 10)}T00:00:00.000Z`);
      if (query.dueTo) range.lte = new Date(`${query.dueTo.slice(0, 10)}T00:00:00.000Z`);
      andClauses.push({ dueDate: range });
    }

    return andClauses;
  }

  async listProjectTasks(
    projectId: number,
    user: AuthenticatedUser,
    query?: TaskFilterQuery,
  ) {
    await this.projectsService.assertProjectAccess(projectId, user);

    const andClauses = this.buildTaskFilterWhere({
      ...query,
      view: query?.view ?? 'open',
    });

    if (!query?.search?.trim() && query?.view === 'my') {
      andClauses.push({ isActive: true, assigneeId: user.id });
    }

    const where: any = {
      projectId,
      ...(andClauses.length > 0 ? { AND: andClauses } : {}),
    };

    const tasks = await this.prisma.task.findMany({
      where,
      orderBy: [{ isActive: 'desc' }, { priority: 'asc' }, { id: 'asc' }],
      include: {
        assignee: { select: { id: true, name: true, employeeId: true } },
        milestone: { select: { id: true, title: true } },
        taskList: { select: { id: true, title: true } },
        dependencies: {
          select: { id: true, dependsOnTaskId: true, type: true, lagDays: true },
        },
        subtasks: {
          select: { id: true, title: true, status: true },
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
        },
        _count: { select: { subtasks: true, comments: true, deliverables: true } },
      },
    });

    return tasks.map((t) => ({
      ...t,
      assignee: t.assignee
        ? {
            ...t.assignee,
            displayName: formatUserDisplayName(
              t.assignee.name,
              t.assignee.employeeId,
            ),
          }
        : null,
    }));
  }

  async listAllTasks(
    user: AuthenticatedUser,
    query?: TaskFilterQuery & { projectId?: string },
  ) {
    const andClauses = this.buildTaskFilterWhere({
      ...query,
      view: query?.view ?? 'all',
    });

    if (!query?.search?.trim() && query?.view === 'my') {
      andClauses.push({ isActive: true, assigneeId: user.id });
    }

    const projectIdNum = query?.projectId ? Number(query.projectId) : null;

    const tasks = await this.prisma.task.findMany({
      where: {
        ...(projectIdNum && !Number.isNaN(projectIdNum)
          ? { projectId: projectIdNum }
          : {}),
        project:
          user.appRole === AppRole.ADMINISTRATOR
            ? undefined
            : { members: { some: { userId: user.id } } },
        ...(andClauses.length > 0 ? { AND: andClauses } : {}),
      },
      orderBy: [{ isActive: 'desc' }, { priority: 'asc' }, { dueDate: 'asc' }, { id: 'asc' }],
      include: {
        project: { select: { id: true, code: true, name: true } },
        assignee: { select: { id: true, name: true, employeeId: true } },
        taskList: { select: { id: true, title: true } },
      },
    });

    return tasks.map((t) => ({
      ...t,
      assignee: t.assignee
        ? {
            ...t.assignee,
            displayName: formatUserDisplayName(
              t.assignee.name,
              t.assignee.employeeId,
            ),
          }
        : null,
    }));
  }

  async listMyTasks(user: AuthenticatedUser, query?: TaskFilterQuery) {
    const andClauses = this.buildTaskFilterWhere(query);
    const tasks = await this.prisma.task.findMany({
      where: {
        assigneeId: user.id,
        ...(query?.taskStates ? {} : { isActive: true }),
        project:
          user.appRole === AppRole.ADMINISTRATOR
            ? undefined
            : { members: { some: { userId: user.id } } },
        ...(andClauses.length > 0 ? { AND: andClauses } : {}),
      },
      orderBy: [{ dueDate: 'asc' }, { priority: 'asc' }],
      include: {
        project: { select: { id: true, code: true, name: true } },
      },
    });
    return tasks;
  }

  async getTaskDetail(taskId: number, user: AuthenticatedUser) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: {
        project: {
          select: { id: true, code: true, name: true, autoReschedule: true },
        },
        assignee: { select: { id: true, name: true, employeeId: true } },
        creator: { select: { id: true, name: true, employeeId: true } },
        milestone: { select: { id: true, title: true } },
        taskList: { select: { id: true, title: true } },
        subtasks: {
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
          include: {
            assignee: { select: { id: true, name: true, employeeId: true } },
          },
        },
        comments: {
          orderBy: { createdAt: 'asc' },
          include: {
            user: { select: { id: true, name: true, employeeId: true } },
          },
        },
        history: {
          orderBy: { createdAt: 'desc' },
          include: {
            user: { select: { id: true, name: true, employeeId: true } },
          },
        },
        deliverables: {
          orderBy: { submittedAt: 'desc' },
          include: {
            submitter: { select: { id: true, name: true, employeeId: true } },
            reviewer: { select: { id: true, name: true, employeeId: true } },
          },
        },
      },
    });
    if (!task) throw new NotFoundException('Task not found.');

    const myRole = await this.projectsService.assertProjectAccess(
      task.projectId,
      user,
    );

    return {
      ...task,
      myRole,
      assignee: task.assignee
        ? {
            ...task.assignee,
            displayName: formatUserDisplayName(
              task.assignee.name,
              task.assignee.employeeId,
            ),
          }
        : null,
    };
  }

  async updateTask(
    taskId: number,
    user: AuthenticatedUser,
    input: UpdateTaskInput,
  ) {
    const existing = await this.prisma.task.findUnique({
      where: { id: taskId },
    });
    if (!existing) throw new NotFoundException('Task not found.');

    const role = await this.projectsService.assertProjectAccess(
      existing.projectId,
      user,
    );
    const isTaskAssignee = existing.assigneeId === user.id;

    if (
      !canPerformAction('task:edit', {
        appRole: user.appRole,
        projectRole: role,
        isTaskAssignee,
      })
    ) {
      throw new ForbiddenException('You cannot edit this task.');
    }

    if (
      input.assigneeId !== undefined &&
      input.assigneeId !== existing.assigneeId &&
      !canPerformAction('task:reassign', {
        appRole: user.appRole,
        projectRole: role,
        isTaskAssignee,
      })
    ) {
      throw new ForbiddenException(
        'You do not have permission to reassign tasks.',
      );
    }

    if (
      input.priority !== undefined &&
      input.priority !== existing.priority &&
      !canPerformAction('task:set_priority', {
        appRole: user.appRole,
        projectRole: role,
        isTaskAssignee,
      })
    ) {
      throw new ForbiddenException(
        'You do not have permission to change task priority.',
      );
    }

    if (
      (input.milestoneId !== undefined || input.taskListId !== undefined) &&
      !canPerformAction('task:move_list', {
        appRole: user.appRole,
        projectRole: role,
        isTaskAssignee,
      })
    ) {
      throw new ForbiddenException(
        'Only managers can move tasks between milestones or task lists.',
      );
    }

    // BR-05: No backdating & DA-10: dueDate >= startDate
    const startDate = assertNotBackdated(
      input.startDate,
      existing.startDate,
      'startDate',
    );
    const dueDate = assertNotBackdated(
      input.dueDate,
      existing.dueDate,
      'dueDate',
    );
    const effectiveStart =
      startDate !== undefined ? startDate : existing.startDate;
    const effectiveDue = dueDate !== undefined ? dueDate : existing.dueDate;
    if (
      effectiveStart &&
      effectiveDue &&
      effectiveDue.getTime() < effectiveStart.getTime()
    ) {
      throw new BadRequestException(
        'Due date cannot be earlier than start date.',
      );
    }

    if (input.assigneeId) {
      await this.assertProjectMember(existing.projectId, input.assigneeId);
    }

    const grouping =
      input.milestoneId !== undefined || input.taskListId !== undefined
        ? await this.resolveGrouping(
            existing.projectId,
            input.milestoneId ?? existing.milestoneId,
            input.taskListId,
          )
        : null;

    const updated = await this.prisma.$transaction(async (tx) => {
      const oldAssigneeId = existing.assigneeId ?? null;
      const newAssigneeId =
        input.assigneeId !== undefined ? (input.assigneeId ?? null) : oldAssigneeId;
      const assigneeChanged = newAssigneeId !== oldAssigneeId;
      let resolvedPriority = input.priority;

      if (existing.isActive) {
        if (assigneeChanged && resolvedPriority === undefined) {
          const agg = await tx.task.aggregate({
            where: {
              projectId: existing.projectId,
              isActive: true,
              assigneeId: newAssigneeId,
            },
            _max: { priority: true },
          });
          resolvedPriority = (agg._max.priority ?? 0) + 1;
        } else if (
          resolvedPriority !== undefined &&
          resolvedPriority >= 1 &&
          (resolvedPriority !== existing.priority || assigneeChanged)
        ) {
          await tx.task.updateMany({
            where: {
              projectId: existing.projectId,
              isActive: true,
              assigneeId: newAssigneeId,
              id: { not: taskId },
              priority: { gte: resolvedPriority },
            },
            data: { priority: { increment: 1 } },
          });
        }
      }

      const row = await tx.task.update({
        where: { id: taskId },
        data: {
          ...(input.title !== undefined ? { title: input.title.trim() } : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.assigneeId !== undefined
            ? { assigneeId: input.assigneeId }
            : {}),
          ...(resolvedPriority !== undefined ? { priority: resolvedPriority } : {}),
          ...(startDate !== undefined ? { startDate } : {}),
          ...(dueDate !== undefined ? { dueDate } : {}),
          ...(input.color !== undefined ? { color: input.color } : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.tags !== undefined ? { tags: input.tags } : {}),
          ...(grouping
            ? {
                milestoneId: grouping.milestoneId,
                taskListId: grouping.taskListId,
              }
            : {}),
        },
      });

      if (existing.isActive && (resolvedPriority !== undefined || assigneeChanged)) {
        await this.repackAssigneeQueue(tx, existing.projectId, newAssigneeId);
        if (assigneeChanged) {
          await this.repackAssigneeQueue(tx, existing.projectId, oldAssigneeId);
        }
      }

      await tx.taskHistory.create({
        data: {
          taskId,
          projectId: existing.projectId,
          userId: user.id,
          event: 'TASK_UPDATED',
          newValue: JSON.stringify(input),
        },
      });

      return row;
    });

    if (startDate !== undefined || dueDate !== undefined) {
      await this.dependenciesService.rescheduleDependentsIfEnabled(
        existing.projectId,
        taskId,
      );
    }

    if (
      input.assigneeId &&
      input.assigneeId !== existing.assigneeId &&
      input.assigneeId !== user.id
    ) {
      await this.notificationsService?.createInAppNotification?.(
        input.assigneeId,
        `Assigned: ${updated.code}`,
        `${user.name} assigned "${updated.title}" to you.`,
        `/projects/${existing.projectId}?task=${taskId}`,
      );
    }

    this.boardGateway.emitProjectEvent(existing.projectId, 'task:updated', updated);
    return updated;
  }

  /**
   * BR-16: Change task status / board column.
   * BR-17: Closing (DONE) without an approved completion report is refused unless bypassCloseGate is true.
   * BR-13: Closing drops priority to P0 and shifts open tasks below it up by 1.
   */
  async changeStatus(
    taskId: number,
    user: AuthenticatedUser,
    status: TaskStatus,
    options?: { bypassCloseGate?: boolean },
  ) {
    const existing = await this.prisma.task.findUnique({
      where: { id: taskId },
    });
    if (!existing) throw new NotFoundException('Task not found.');

    const role = await this.projectsService.assertProjectAccess(
      existing.projectId,
      user,
    );

    if (
      !canPerformAction('task:change_status', {
        appRole: user.appRole,
        projectRole: role,
        isTaskAssignee: existing.assigneeId === user.id,
      })
    ) {
      throw new ForbiddenException(
        'Only a manager or the task assignee may change task status (BR-16).',
      );
    }

    const isClosing = status === TaskStatus.DONE;
    const isReopening = !existing.isActive && !isClosing;

    if (isClosing && !options?.bypassCloseGate) {
      // BR-17: Check for at least one APPROVED completion report
      const approvedReport = await this.prisma.completionReport.findFirst({
        where: { taskId, status: DeliverableStatus.APPROVED },
      });
      if (!approvedReport) {
        throw new ForbiddenException(
          'This task needs an approved deliverable before it can be closed (BR-17).',
        );
      }
    }

    const column = await this.prisma.projectColumn.findFirst({
      where: { projectId: existing.projectId, status },
    });

    const updated = await this.prisma.$transaction(async (tx) => {
      let nextPriority = existing.priority;

      const assigneeScope = existing.assigneeId ?? null;

      if (isClosing && existing.isActive) {
        // BR-13: Drop to P0 and move open tasks below it up by 1 (for this assignee only)
        const oldPriority = existing.priority;
        nextPriority = 0;
        if (oldPriority > 0) {
          await tx.task.updateMany({
            where: {
              projectId: existing.projectId,
              isActive: true,
              assigneeId: assigneeScope,
              id: { not: taskId },
              priority: { gt: oldPriority },
            },
            data: { priority: { decrement: 1 } },
          });
        }
      } else if (isReopening) {
        // Reopening joins end of this assignee's open priority queue
        const agg = await tx.task.aggregate({
          where: {
            projectId: existing.projectId,
            isActive: true,
            assigneeId: assigneeScope,
          },
          _max: { priority: true },
        });
        nextPriority = (agg._max.priority ?? 0) + 1;
      }

      const row = await tx.task.update({
        where: { id: taskId },
        data: {
          status,
          columnId: column?.id ?? existing.columnId,
          isActive: !isClosing,
          closedAt: isClosing ? new Date() : null,
          priority: nextPriority,
        },
      });

      if (isClosing || isReopening) {
        await this.repackAssigneeQueue(tx, existing.projectId, assigneeScope);
      }

      await tx.taskHistory.create({
        data: {
          taskId,
          projectId: existing.projectId,
          userId: user.id,
          event: isClosing
            ? 'TASK_CLOSED'
            : isReopening
              ? 'TASK_REOPENED'
              : 'STATUS_CHANGED',
          field: 'status',
          oldValue: existing.status,
          newValue: status,
        },
      });

      return row;
    });

    if (
      updated.assigneeId &&
      updated.assigneeId !== user.id &&
      existing.status !== status
    ) {
      await this.notificationsService?.createInAppNotification?.(
        updated.assigneeId,
        `Status updated: ${updated.code}`,
        `${user.name} moved "${updated.title}" to ${status.replace(/_/g, ' ')}.`,
        `/projects/${existing.projectId}?task=${taskId}`,
      );
    }

    this.boardGateway.emitProjectEvent(existing.projectId, 'task:moved', updated);
    return updated;
  }

  /**
   * BR-06: Duplicating a task assigns a brand new task code.
   */
  async duplicateTask(taskId: number, user: AuthenticatedUser) {
    const existing = await this.prisma.task.findUnique({
      where: { id: taskId },
    });
    if (!existing) throw new NotFoundException('Task not found.');

    return this.createTask(existing.projectId, user, {
      title: `${existing.title} (Copy)`,
      description: existing.description ?? undefined,
      assigneeId: existing.assigneeId,
      milestoneId: existing.milestoneId,
      taskListId: existing.taskListId,
      color: existing.color ?? undefined,
      category: existing.category ?? undefined,
      tags: existing.tags,
    });
  }

  // --- Subtasks (BR-05, BR-24, BR-25) ---

  async createSubtask(
    taskId: number,
    user: AuthenticatedUser,
    input: {
      title: string;
      description?: string;
      assigneeId?: number | null;
      startDate?: string | null;
      dueDate?: string | null;
    },
  ) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');

    const role = await this.projectsService.assertProjectAccess(
      task.projectId,
      user,
    );
    const isTaskAssignee = task.assigneeId === user.id;

    if (
      !canPerformAction('subtask:edit_or_status', {
        appRole: user.appRole,
        projectRole: role,
        isSubtaskAssignee: isTaskAssignee,
      })
    ) {
      throw new ForbiddenException('You cannot add subtasks to this task.');
    }

    if (
      input.assigneeId &&
      !canPerformAction('subtask:assign', {
        appRole: user.appRole,
        projectRole: role,
      })
    ) {
      throw new ForbiddenException(
        'Only managers can assign subtasks (BR-25).',
      );
    }

    const startDate = assertNotBackdated(input.startDate, null, 'startDate');
    const dueDate = assertNotBackdated(input.dueDate, null, 'dueDate');
    // DA-10 (subtasks): dueDate >= startDate
    if (startDate && dueDate && dueDate.getTime() < startDate.getTime()) {
      throw new BadRequestException(
        'Due date cannot be earlier than start date.',
      );
    }
    // DA-17 (subtasks): assignee must be a member of the project
    if (input.assigneeId) {
      await this.assertProjectMember(task.projectId, input.assigneeId);
    }

    const created = await this.prisma.subtask.create({
      data: {
        taskId,
        title: input.title.trim(),
        description: input.description ?? null,
        assigneeId: input.assigneeId ?? null,
        startDate: startDate ?? null,
        dueDate: dueDate ?? null,
      },
    });

    if (input.assigneeId && input.assigneeId !== user.id) {
      await this.notificationsService?.createInAppNotification?.(
        input.assigneeId,
        `Subtask assigned: ${task.code}`,
        `${user.name} assigned subtask "${created.title}" to you.`,
        `/projects/${task.projectId}?task=${taskId}`,
      );
    }

    return created;
  }

  async updateSubtask(
    subtaskId: number,
    user: AuthenticatedUser,
    input: {
      title?: string;
      description?: string | null;
      status?: SubtaskStatus;
      assigneeId?: number | null;
      startDate?: string | null;
      dueDate?: string | null;
    },
  ) {
    const subtask = await this.prisma.subtask.findUnique({
      where: { id: subtaskId },
      include: { task: true },
    });
    if (!subtask) throw new NotFoundException('Subtask not found.');

    const role = await this.projectsService.assertProjectAccess(
      subtask.task.projectId,
      user,
    );

    // BR-24: subtask assignee, or task assignee when subtask has none
    const effectiveAssigneeId =
      subtask.assigneeId ?? subtask.task.assigneeId;

    if (
      !canPerformAction('subtask:edit_or_status', {
        appRole: user.appRole,
        projectRole: role,
        isSubtaskAssignee: effectiveAssigneeId === user.id,
      })
    ) {
      throw new ForbiddenException(
        'You do not have permission to edit this subtask (BR-24).',
      );
    }

    if (
      input.assigneeId !== undefined &&
      input.assigneeId !== subtask.assigneeId &&
      !canPerformAction('subtask:assign', {
        appRole: user.appRole,
        projectRole: role,
      })
    ) {
      throw new ForbiddenException(
        'Only managers can assign subtasks (BR-25).',
      );
    }

    const startDate = assertNotBackdated(
      input.startDate,
      subtask.startDate,
      'startDate',
    );
    const dueDate = assertNotBackdated(
      input.dueDate,
      subtask.dueDate,
      'dueDate',
    );
    // DA-10 (subtasks): compare against stored value when only one side is sent
    const effectiveStart =
      startDate !== undefined ? startDate : subtask.startDate;
    const effectiveDue = dueDate !== undefined ? dueDate : subtask.dueDate;
    if (
      effectiveStart &&
      effectiveDue &&
      effectiveDue.getTime() < effectiveStart.getTime()
    ) {
      throw new BadRequestException(
        'Due date cannot be earlier than start date.',
      );
    }
    // DA-17 (subtasks): assignee must be a member of the project
    if (input.assigneeId) {
      await this.assertProjectMember(subtask.task.projectId, input.assigneeId);
    }

    const updated = await this.prisma.subtask.update({
      where: { id: subtaskId },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.assigneeId !== undefined
          ? { assigneeId: input.assigneeId }
          : {}),
        ...(startDate !== undefined ? { startDate } : {}),
        ...(dueDate !== undefined ? { dueDate } : {}),
      },
    });

    if (
      input.assigneeId &&
      input.assigneeId !== subtask.assigneeId &&
      input.assigneeId !== user.id
    ) {
      await this.notificationsService?.createInAppNotification?.(
        input.assigneeId,
        `Subtask assigned: ${subtask.task.code}`,
        `${user.name} assigned subtask "${updated.title}" to you.`,
        `/projects/${subtask.task.projectId}?task=${subtask.taskId}`,
      );
    }

    return updated;
  }

  /**
   * BR-25: Only a manager may delete a subtask.
   */
  async deleteSubtask(subtaskId: number, user: AuthenticatedUser) {
    const subtask = await this.prisma.subtask.findUnique({
      where: { id: subtaskId },
      include: { task: true },
    });
    if (!subtask) throw new NotFoundException('Subtask not found.');

    const role = await this.projectsService.assertProjectAccess(
      subtask.task.projectId,
      user,
    );
    if (
      !canPerformAction('subtask:delete', {
        appRole: user.appRole,
        projectRole: role,
      })
    ) {
      throw new ForbiddenException(
        'Only managers can delete subtasks (BR-25).',
      );
    }

    await this.prisma.subtask.delete({ where: { id: subtaskId } });
    return { ok: true };
  }

  // --- Comments ---

  async addComment(taskId: number, user: AuthenticatedUser, content: string) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');
    const role = await this.projectsService.assertProjectAccess(
      task.projectId,
      user,
    );
    if (role === 'VIEWER') {
      throw new ForbiddenException('Viewers cannot post comments.');
    }
    if (!content.trim()) {
      throw new BadRequestException('Comment cannot be empty.');
    }

    const comment = await this.prisma.comment.create({
      data: { taskId, userId: user.id, content: content.trim() },
      include: {
        user: { select: { id: true, name: true, employeeId: true } },
      },
    });

    await this.prisma.taskHistory.create({
      data: {
        taskId,
        projectId: task.projectId,
        userId: user.id,
        event: 'COMMENT_ADDED',
      },
    });

    const notifiedIds = new Set<number>();
    const lowerContent = content.toLowerCase();
    if (lowerContent.includes('@')) {
      const members =
        (await this.prisma.projectMember?.findMany?.({
          where: { projectId: task.projectId },
          include: {
            user: { select: { id: true, name: true, username: true } },
          },
        })) ?? [];
      for (const m of members) {
        if (m.user.id === user.id) continue;
        const uname = m.user.username.toLowerCase();
        const firstName = m.user.name.split(' ')[0].toLowerCase();
        const fullName = m.user.name.toLowerCase();
        if (
          lowerContent.includes(`@${uname}`) ||
          lowerContent.includes(`@${fullName}`) ||
          (firstName.length >= 2 && lowerContent.includes(`@${firstName}`))
        ) {
          notifiedIds.add(m.user.id);
          await this.notificationsService?.createInAppNotification?.(
            m.user.id,
            `Mentioned in ${task.code}`,
            `${user.name} mentioned you: ${content.trim().slice(0, 100)}`,
            `/projects/${task.projectId}?task=${taskId}`,
          );
        }
      }
    }

    if (task.assigneeId && task.assigneeId !== user.id && !notifiedIds.has(task.assigneeId)) {
      await this.notificationsService?.createInAppNotification?.(
        task.assigneeId,
        `New comment on ${task.code}`,
        `${user.name}: ${content.trim().slice(0, 100)}`,
        `/projects/${task.projectId}?task=${taskId}`,
      );
    }

    return comment;
  }
}
