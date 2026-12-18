import { ForbiddenException, Injectable } from '@nestjs/common';
import { AppRole, TaskStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { AuthenticatedUser } from '../auth/roles.decorator';
import { formatUserDisplayName } from '@superbee/shared';
import { getTodayIstDateString } from '../common/date.util';

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
  ) {}

  private async getAccessibleProjectIds(
    user: AuthenticatedUser,
  ): Promise<number[] | undefined> {
    if (user.appRole === AppRole.ADMINISTRATOR) return undefined;
    const memberships = await this.prisma.projectMember.findMany({
      where: { userId: user.id },
      select: { projectId: true },
    });
    return memberships.map((m) => m.projectId);
  }

  private buildDashboardMetrics(tasks: any[], todayDate: Date) {
    const dayMs = 24 * 60 * 60 * 1000;
    const threeDaysDate = new Date(todayDate.getTime() + 3 * dayMs);

    const open = tasks.filter((t) => t.isActive);
    const closed = tasks.filter((t) => !t.isActive);
    const overdue = open.filter((t) => t.dueDate && t.dueDate < todayDate);
    const dueSoon = open.filter(
      (t) => t.dueDate && t.dueDate >= todayDate && t.dueDate <= threeDaysDate,
    );
    const unassigned = open.filter((t) => !t.assigneeId);
    const inProgress = open.filter(
      (t) => t.status === TaskStatus.WORK_IN_PROGRESS,
    );
    const inReview = open.filter((t) => t.status === TaskStatus.IN_REVIEW);

    const statusDistribution = {
      OPEN: tasks.filter((t) => t.status === TaskStatus.OPEN).length,
      WORK_IN_PROGRESS: tasks.filter(
        (t) => t.status === TaskStatus.WORK_IN_PROGRESS,
      ).length,
      IN_REVIEW: tasks.filter((t) => t.status === TaskStatus.IN_REVIEW).length,
      DONE: tasks.filter((t) => t.status === TaskStatus.DONE).length,
      total: tasks.length,
    };

    // Workload: open tasks per person (total + late)
    const workloadMap = new Map<string, { total: number; late: number }>();
    for (const t of open) {
      const label = t.assignee
        ? formatUserDisplayName(t.assignee.name, t.assignee.employeeId)
        : 'Unassigned';
      const entry = workloadMap.get(label) ?? { total: 0, late: 0 };
      entry.total += 1;
      if (t.dueDate && t.dueDate < todayDate) entry.late += 1;
      workloadMap.set(label, entry);
    }
    const workload = Array.from(workloadMap.entries())
      .map(([person, stats]) => ({ person, ...stats }))
      .sort((a, b) => b.total - a.total);

    // Last 30 days trend (open tasks & closed per day)
    const days: Array<{ date: string; openCount: number; closedCount: number }> = [];
    let peakOpen = 0;
    for (let i = 29; i >= 0; i--) {
      const d = new Date(todayDate.getTime() - i * dayMs);
      const dEnd = new Date(d.getTime() + dayMs);
      const dStr = d.toISOString().slice(0, 10);

      const openOnDay = tasks.filter(
        (t) =>
          t.createdAt < dEnd && (!t.closedAt || t.closedAt >= dEnd),
      ).length;
      const closedOnDay = tasks.filter(
        (t) => t.closedAt && t.closedAt >= d && t.closedAt < dEnd,
      ).length;

      if (openOnDay > peakOpen) peakOpen = openOnDay;
      days.push({ date: dStr, openCount: openOnDay, closedCount: closedOnDay });
    }

    // Needs attention: worst overdue first
    const attention = overdue
      .map((t) => {
        const daysOverdue = Math.max(
          1,
          Math.floor((todayDate.getTime() - t.dueDate.getTime()) / dayMs),
        );
        return {
          id: t.id,
          code: t.code,
          title: t.title,
          projectId: t.projectId,
          projectCode: t.project?.code ?? '',
          projectName: t.project?.name ?? '',
          status: t.status,
          priority: t.priority,
          dueDate: t.dueDate,
          daysOverdue,
          assignee: t.assignee
            ? formatUserDisplayName(t.assignee.name, t.assignee.employeeId)
            : 'Unassigned',
        };
      })
      .sort((a, b) => b.daysOverdue - a.daysOverdue)
      .slice(0, 10);

    return {
      kpis: {
        open: open.length,
        closed: closed.length,
        overdue: overdue.length,
        dueSoon: dueSoon.length,
        unassigned: unassigned.length,
        inProgress: inProgress.length,
        inReview: inReview.length,
      },
      statusDistribution,
      workload,
      last30Days: { peakOpen, days },
      attention,
    };
  }

  async getHomeDashboard(user: AuthenticatedUser, filterProjectId?: number) {
    const accessibleIds = await this.getAccessibleProjectIds(user);
    const todayStr = getTodayIstDateString();
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`);
    const sevenDaysDate = new Date(
      todayDate.getTime() + 7 * 24 * 60 * 60 * 1000,
    );

    const projectWhere = accessibleIds
      ? { id: { in: accessibleIds }, isActive: true }
      : { isActive: true };

    const scopedProjectIds = filterProjectId
      ? accessibleIds
        ? accessibleIds.filter((id) => id === filterProjectId)
        : [filterProjectId]
      : accessibleIds;

    const taskWhere = scopedProjectIds
      ? { projectId: { in: scopedProjectIds } }
      : {};

    const [allProjects, tasks] = await Promise.all([
      this.prisma.project.findMany({
        where: projectWhere,
        select: { id: true, code: true, name: true },
        orderBy: { code: 'asc' },
      }),
      this.prisma.task.findMany({
        where: taskWhere,
        include: {
          project: { select: { id: true, code: true, name: true } },
          assignee: { select: { id: true, name: true, employeeId: true } },
        },
        orderBy: [{ isActive: 'desc' }, { priority: 'asc' }],
      }),
    ]);

    const visibleProjects = filterProjectId
      ? allProjects.filter((p) => p.id === filterProjectId)
      : allProjects;

    const metrics = this.buildDashboardMetrics(tasks, todayDate);
    const dueThisWeek = tasks.filter(
      (t) =>
        t.isActive &&
        t.dueDate &&
        t.dueDate >= todayDate &&
        t.dueDate <= sevenDaysDate,
    ).length;

    // Projects at a glance (most at risk first)
    const projectsAtAGlance = visibleProjects
      .map((p) => {
        const pTasks = tasks.filter((t) => t.projectId === p.id);
        const openCount = pTasks.filter((t) => t.isActive).length;
        const doneCount = pTasks.filter((t) => !t.isActive).length;
        const lateCount = pTasks.filter(
          (t) => t.isActive && t.dueDate && t.dueDate < todayDate,
        ).length;
        const total = pTasks.length;
        const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;
        return {
          id: p.id,
          code: p.code,
          name: p.name,
          openCount,
          lateCount,
          doneCount,
          total,
          pct,
        };
      })
      .sort((a, b) => b.lateCount - a.lateCount || b.openCount - a.openCount);

    // Bottom section: per-project open task cards
    const projectCards = visibleProjects.map((p) => {
      const openPTasks = tasks
        .filter((t) => t.projectId === p.id && t.isActive)
        .slice(0, 12)
        .map((t) => ({
          id: t.id,
          code: t.code,
          title: t.title,
          status: t.status,
          priority: t.priority,
          dueDate: t.dueDate,
          isOverdue: Boolean(t.dueDate && t.dueDate < todayDate),
          assigneeName: t.assignee
            ? formatUserDisplayName(t.assignee.name, t.assignee.employeeId)
            : 'Unassigned',
          assigneeInitial: t.assignee
            ? t.assignee.name.charAt(0).toUpperCase()
            : '?',
        }));
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        totalOpen: tasks.filter((t) => t.projectId === p.id && t.isActive).length,
        tasks: openPTasks,
      };
    });

    return {
      kpis: {
        activeProjects: visibleProjects.length,
        ...metrics.kpis,
        dueThisWeek,
      },
      allProjects,
      projectsAtAGlance,
      statusDistribution: metrics.statusDistribution,
      last30Days: metrics.last30Days,
      workload: metrics.workload,
      attention: metrics.attention,
      projectCards,
    };
  }

  async getProjectDashboard(projectId: number, user: AuthenticatedUser) {
    await this.projectsService.assertProjectAccess(projectId, user);
    const todayStr = getTodayIstDateString();
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`);

    const [tasks, history] = await Promise.all([
      this.prisma.task.findMany({
        where: { projectId },
        include: {
          project: { select: { id: true, code: true, name: true } },
          assignee: { select: { id: true, name: true, employeeId: true } },
        },
      }),
      this.prisma.taskHistory.findMany({
        where: { projectId },
        orderBy: { createdAt: 'desc' },
        take: 15,
        include: {
          user: { select: { id: true, name: true, employeeId: true } },
          task: { select: { id: true, code: true, title: true } },
        },
      }),
    ]);

    const metrics = this.buildDashboardMetrics(tasks, todayDate);

    return {
      ...metrics,
      recentActivity: history,
    };
  }

  /**
   * BR-09: Task Tree hierarchy (Milestone -> TaskList -> Task -> Subtask),
   * with an Unassigned group so tasks without milestone/list are never hidden.
   */
  async getTaskTree(projectId: number, user: AuthenticatedUser) {
    await this.projectsService.assertProjectAccess(projectId, user);

    const [milestones, taskLists, tasks] = await Promise.all([
      this.prisma.milestone.findMany({
        where: { projectId },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.taskList.findMany({
        where: { projectId },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.task.findMany({
        where: { projectId },
        orderBy: [{ isActive: 'desc' }, { priority: 'asc' }, { id: 'asc' }],
        include: {
          assignee: { select: { id: true, name: true, employeeId: true } },
          subtasks: { orderBy: [{ position: 'asc' }, { id: 'asc' }] },
        },
      }),
    ]);

    const milestoneNodes = milestones.map((m) => {
      const lists = taskLists
        .filter((l) => l.milestoneId === m.id)
        .map((l) => ({
          ...l,
          tasks: tasks.filter((t) => t.taskListId === l.id),
        }));
      const directTasks = tasks.filter(
        (t) => t.milestoneId === m.id && !t.taskListId,
      );
      return {
        ...m,
        taskLists: lists,
        directTasks,
      };
    });

    const orphanLists = taskLists
      .filter((l) => !l.milestoneId)
      .map((l) => ({
        ...l,
        tasks: tasks.filter((t) => t.taskListId === l.id),
      }));

    const unassignedTasks = tasks.filter(
      (t) => !t.milestoneId && !t.taskListId,
    );

    return {
      milestones: milestoneNodes,
      orphanLists,
      unassignedTasks,
    };
  }

  /**
   * BR-44: Search across projects the user belongs to, with optional date bounds.
   */
  async searchTasks(
    user: AuthenticatedUser,
    query: { q?: string; startDate?: string; endDate?: string },
  ) {
    const projectIds = await this.getAccessibleProjectIds(user);
    const where: any = {};

    if (projectIds) {
      where.projectId = { in: projectIds };
    }

    if (query.q && query.q.trim()) {
      const text = query.q.trim();
      where.OR = [
        { title: { contains: text, mode: 'insensitive' } },
        { code: { contains: text, mode: 'insensitive' } },
        { description: { contains: text, mode: 'insensitive' } },
      ];
    }

    if (query.startDate || query.endDate) {
      where.dueDate = {};
      if (query.startDate) {
        where.dueDate.gte = new Date(`${query.startDate.slice(0, 10)}T00:00:00.000Z`);
      }
      if (query.endDate) {
        where.dueDate.lte = new Date(`${query.endDate.slice(0, 10)}T00:00:00.000Z`);
      }
    }

    return this.prisma.task.findMany({
      where,
      take: 100,
      orderBy: [{ isActive: 'desc' }, { priority: 'asc' }],
      include: {
        project: { select: { id: true, code: true, name: true } },
        assignee: { select: { id: true, name: true, employeeId: true } },
      },
    });
  }

  async getCalendarTasks(user: AuthenticatedUser, projectId?: number) {
    if (projectId) {
      await this.projectsService.assertProjectAccess(projectId, user);
    }
    const projectIds = projectId
      ? [projectId]
      : await this.getAccessibleProjectIds(user);

    return this.prisma.task.findMany({
      where: {
        ...(projectIds ? { projectId: { in: projectIds } } : {}),
        OR: [{ startDate: { not: null } }, { dueDate: { not: null } }],
      },
      select: {
        id: true,
        code: true,
        title: true,
        status: true,
        priority: true,
        startDate: true,
        dueDate: true,
        projectId: true,
        project: { select: { code: true, name: true } },
      },
      orderBy: { dueDate: 'asc' },
    });
  }

  async listAuditLogs(
    user: AuthenticatedUser,
    options?: { action?: string; actorId?: number; take?: number; skip?: number },
  ) {
    if (user.appRole !== AppRole.ADMINISTRATOR) {
      throw new ForbiddenException('Only administrators can view audit logs.');
    }
    const take = Math.min(Math.max(options?.take ?? 100, 1), 500);
    const skip = Math.max(options?.skip ?? 0, 0);
    return this.prisma.auditLog.findMany({
      where: {
        ...(options?.action ? { action: options.action } : {}),
        ...(options?.actorId ? { actorId: options.actorId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
      skip,
      include: {
        actor: { select: { id: true, name: true, employeeId: true } },
      },
    });
  }
}
