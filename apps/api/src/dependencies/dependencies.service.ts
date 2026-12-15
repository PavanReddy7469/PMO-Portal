import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DependencyType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { AuthenticatedUser } from '../auth/roles.decorator';
import { canPerformAction } from '@superbee/shared';
import { getTodayIstDateString } from '../common/date.util';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RESCHEDULE_DEPTH = 25;
const MAX_RESCHEDULE_CHANGES = 250;

@Injectable()
export class DependenciesService {
  private readonly logger = new Logger(DependenciesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
  ) {}

  async listTaskDependencies(taskId: number, user: AuthenticatedUser) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');
    await this.projectsService.assertProjectAccess(task.projectId, user);

    const [predecessors, successors] = await Promise.all([
      this.prisma.taskDependency.findMany({
        where: { taskId },
        include: {
          dependsOnTask: {
            select: {
              id: true,
              code: true,
              title: true,
              status: true,
              startDate: true,
              dueDate: true,
            },
          },
        },
      }),
      this.prisma.taskDependency.findMany({
        where: { dependsOnTaskId: taskId },
        include: {
          task: {
            select: {
              id: true,
              code: true,
              title: true,
              status: true,
              startDate: true,
              dueDate: true,
            },
          },
        },
      }),
    ]);

    return { predecessors, successors };
  }

  /**
   * BR-27 & BR-28: Add a typed dependency with cycle, duplicate, self-link, and cross-project checks.
   */
  async addDependency(
    taskId: number,
    user: AuthenticatedUser,
    input: {
      dependsOnTaskId: number;
      type?: DependencyType;
      lagDays?: number;
    },
  ) {
    if (!input.dependsOnTaskId) {
      throw new BadRequestException('A predecessor task must be chosen (BR-28).');
    }
    if (taskId === input.dependsOnTaskId) {
      throw new BadRequestException('A task cannot depend on itself (BR-28).');
    }

    const [task, predecessor] = await Promise.all([
      this.prisma.task.findUnique({ where: { id: taskId } }),
      this.prisma.task.findUnique({ where: { id: input.dependsOnTaskId } }),
    ]);

    if (!task || !predecessor) {
      throw new NotFoundException('Task or predecessor task not found (BR-28).');
    }

    if (task.projectId !== predecessor.projectId) {
      throw new BadRequestException(
        'Dependencies cannot cross projects (BR-28).',
      );
    }

    const role = await this.projectsService.assertProjectAccess(
      task.projectId,
      user,
    );
    if (
      !canPerformAction('task:edit', {
        appRole: user.appRole,
        projectRole: role,
        isTaskAssignee: task.assigneeId === user.id,
      })
    ) {
      throw new ForbiddenException('You cannot edit dependencies on this task.');
    }

    const duplicate = await this.prisma.taskDependency.findUnique({
      where: {
        taskId_dependsOnTaskId: {
          taskId,
          dependsOnTaskId: input.dependsOnTaskId,
        },
      },
    });
    if (duplicate) {
      throw new ConflictException('This dependency already exists (BR-28).');
    }

    // Cycle check: does predecessor (transitively) depend on taskId?
    const allDeps = await this.prisma.taskDependency.findMany({
      where: { projectId: task.projectId },
      select: { taskId: true, dependsOnTaskId: true },
    });
    if (this.wouldCreateCycle(allDeps, taskId, input.dependsOnTaskId)) {
      throw new BadRequestException(
        'Adding this dependency would create a cycle (BR-28).',
      );
    }

    const type = input.type ?? DependencyType.FS;
    const lagDays = input.lagDays ?? 0;

    return this.prisma.taskDependency.create({
      data: {
        projectId: task.projectId,
        taskId,
        dependsOnTaskId: input.dependsOnTaskId,
        type,
        lagDays,
      },
      include: {
        dependsOnTask: {
          select: { id: true, code: true, title: true, status: true },
        },
      },
    });
  }

  wouldCreateCycle(
    existingEdges: Array<{ taskId: number; dependsOnTaskId: number }>,
    taskId: number,
    dependsOnTaskId: number,
  ): boolean {
    // Check if following dependsOnTaskId's predecessors reaches taskId
    const predMap = new Map<number, number[]>();
    for (const edge of existingEdges) {
      const list = predMap.get(edge.taskId) ?? [];
      list.push(edge.dependsOnTaskId);
      predMap.set(edge.taskId, list);
    }

    const visited = new Set<number>();
    const queue = [dependsOnTaskId];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current === taskId) return true;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const next of predMap.get(current) ?? []) {
        if (!visited.has(next)) {
          queue.push(next);
        }
      }
    }

    return false;
  }

  async removeDependency(dependencyId: number, user: AuthenticatedUser) {
    const dep = await this.prisma.taskDependency.findUnique({
      where: { id: dependencyId },
      include: { task: true },
    });
    if (!dep) throw new NotFoundException('Dependency not found.');

    const role = await this.projectsService.assertProjectAccess(
      dep.projectId,
      user,
    );
    if (
      !canPerformAction('task:edit', {
        appRole: user.appRole,
        projectRole: role,
        isTaskAssignee: dep.task.assigneeId === user.id,
      })
    ) {
      throw new ForbiddenException('You cannot remove this dependency.');
    }

    await this.prisma.taskDependency.delete({ where: { id: dependencyId } });
    return { ok: true };
  }

  /**
   * BR-29: Automatic rescheduling when project.autoReschedule is enabled.
   * Caps at 25 levels or 250 changes per edit and logs when capped.
   */
  async rescheduleDependentsIfEnabled(
    projectId: number,
    rootTaskId: number,
  ): Promise<number> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { autoReschedule: true },
    });
    if (!project?.autoReschedule) return 0;

    const todayStr = getTodayIstDateString();
    const todayMs = new Date(`${todayStr}T00:00:00.000Z`).getTime();

    let changes = 0;
    const queue: Array<{ taskId: number; depth: number }> = [
      { taskId: rootTaskId, depth: 0 },
    ];

    while (queue.length > 0) {
      const { taskId, depth } = queue.shift()!;
      if (depth >= MAX_RESCHEDULE_DEPTH) {
        this.logger.warn(
          `BR-29 auto-reschedule stopped at max depth ${MAX_RESCHEDULE_DEPTH} for project ${projectId}`,
        );
        break;
      }

      const pred = await this.prisma.task.findUnique({
        where: { id: taskId },
        select: { id: true, startDate: true, dueDate: true },
      });
      if (!pred?.startDate || !pred?.dueDate) continue;

      const dependents = await this.prisma.taskDependency.findMany({
        where: { dependsOnTaskId: taskId },
        include: {
          task: {
            select: { id: true, startDate: true, dueDate: true },
          },
        },
      });

      for (const dep of dependents) {
        if (changes >= MAX_RESCHEDULE_CHANGES) {
          this.logger.warn(
            `BR-29 auto-reschedule stopped at max changes ${MAX_RESCHEDULE_CHANGES} for project ${projectId}`,
          );
          return changes;
        }

        const succ = dep.task;
        if (!succ.startDate || !succ.dueDate) continue;

        const durationMs = succ.dueDate.getTime() - succ.startDate.getTime();
        const lagMs = dep.lagDays * DAY_MS;

        let minStartMs: number;
        switch (dep.type) {
          case DependencyType.FS:
            minStartMs = pred.dueDate.getTime() + DAY_MS + lagMs;
            break;
          case DependencyType.SS:
            minStartMs = pred.startDate.getTime() + lagMs;
            break;
          case DependencyType.FF:
            minStartMs = pred.dueDate.getTime() + lagMs - durationMs;
            break;
          case DependencyType.SF:
            minStartMs = pred.startDate.getTime() + lagMs - durationMs;
            break;
        }

        if (succ.startDate.getTime() < minStartMs) {
          // Respect BR-05: never move into the past
          const targetStartMs = Math.max(minStartMs, todayMs);
          const newStart = new Date(targetStartMs);
          const newDue = new Date(targetStartMs + durationMs);

          await this.prisma.task.update({
            where: { id: succ.id },
            data: { startDate: newStart, dueDate: newDue },
          });
          changes += 1;
          queue.push({ taskId: succ.id, depth: depth + 1 });
        }
      }
    }

    return changes;
  }
}
