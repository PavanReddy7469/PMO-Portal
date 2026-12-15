import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { AuditService } from '../common/audit.service';
import { assertNotBackdated } from '../common/date.util';
import { AuthenticatedUser } from '../auth/roles.decorator';
import { canPerformAction } from '@superbee/shared';

@Injectable()
export class HierarchyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly audit: AuditService,
  ) {}

  private async assertCanManageHierarchy(
    projectId: number,
    user: AuthenticatedUser,
  ) {
    const role = await this.projectsService.assertProjectAccess(projectId, user);
    if (
      !canPerformAction('hierarchy:manage', {
        appRole: user.appRole,
        projectRole: role,
      })
    ) {
      throw new ForbiddenException(
        'Only managers can create, edit, or remove milestones and task lists.',
      );
    }
  }

  async listHierarchy(projectId: number, user: AuthenticatedUser) {
    await this.projectsService.assertProjectAccess(projectId, user);

    const [milestones, taskLists] = await Promise.all([
      this.prisma.milestone.findMany({
        where: { projectId },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        include: {
          owner: { select: { id: true, name: true, employeeId: true } },
        },
      }),
      this.prisma.taskList.findMany({
        where: { projectId },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      }),
    ]);

    return { milestones, taskLists };
  }

  async createMilestone(
    projectId: number,
    user: AuthenticatedUser,
    input: {
      title: string;
      description?: string;
      startDate?: string | null;
      dueDate?: string | null;
      ownerId?: number | null;
      position?: number;
    },
  ) {
    await this.assertCanManageHierarchy(projectId, user);
    const startDate = assertNotBackdated(input.startDate, null, 'startDate');
    const dueDate = assertNotBackdated(input.dueDate, null, 'dueDate');

    const milestone = await this.prisma.milestone.create({
      data: {
        projectId,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        startDate: startDate ?? null,
        dueDate: dueDate ?? null,
        ownerId: input.ownerId ?? null,
        position: input.position ?? 0,
      },
    });

    await this.audit.log({
      actorId: user.id,
      action: 'MILESTONE_CREATED',
      entityType: 'Milestone',
      entityId: milestone.id,
      metadata: { projectId, title: milestone.title },
    });

    return milestone;
  }

  async updateMilestone(
    projectId: number,
    milestoneId: number,
    user: AuthenticatedUser,
    input: {
      title?: string;
      description?: string | null;
      startDate?: string | null;
      dueDate?: string | null;
      dateReached?: string | null;
      ownerId?: number | null;
      position?: number;
      isActive?: boolean;
    },
  ) {
    await this.assertCanManageHierarchy(projectId, user);
    const existing = await this.prisma.milestone.findFirst({
      where: { id: milestoneId, projectId },
    });
    if (!existing) throw new NotFoundException('Milestone not found.');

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

    return this.prisma.milestone.update({
      where: { id: milestoneId },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.description !== undefined
          ? { description: input.description?.trim() || null }
          : {}),
        ...(startDate !== undefined ? { startDate } : {}),
        ...(dueDate !== undefined ? { dueDate } : {}),
        ...(input.dateReached !== undefined
          ? {
              dateReached: input.dateReached
                ? new Date(`${input.dateReached.slice(0, 10)}T00:00:00.000Z`)
                : null,
            }
          : {}),
        ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
  }

  /**
   * BR-10: Removing a milestone unfiles its tasks and task lists; deletes no tasks.
   */
  async deleteMilestone(
    projectId: number,
    milestoneId: number,
    user: AuthenticatedUser,
  ) {
    await this.assertCanManageHierarchy(projectId, user);
    const existing = await this.prisma.milestone.findFirst({
      where: { id: milestoneId, projectId },
    });
    if (!existing) throw new NotFoundException('Milestone not found.');

    await this.prisma.$transaction([
      this.prisma.task.updateMany({
        where: { projectId, milestoneId },
        data: { milestoneId: null },
      }),
      this.prisma.taskList.updateMany({
        where: { projectId, milestoneId },
        data: { milestoneId: null },
      }),
      this.prisma.milestone.delete({ where: { id: milestoneId } }),
    ]);

    await this.audit.log({
      actorId: user.id,
      action: 'MILESTONE_DELETED',
      entityType: 'Milestone',
      entityId: milestoneId,
      metadata: { projectId },
    });

    return { ok: true };
  }

  async createTaskList(
    projectId: number,
    user: AuthenticatedUser,
    input: { title: string; milestoneId?: number | null; position?: number },
  ) {
    await this.assertCanManageHierarchy(projectId, user);

    // BR-08: Ignore milestone from another project
    let milestoneId: number | null = null;
    if (input.milestoneId) {
      const m = await this.prisma.milestone.findFirst({
        where: { id: input.milestoneId, projectId },
      });
      if (m) milestoneId = m.id;
    }

    return this.prisma.taskList.create({
      data: {
        projectId,
        milestoneId,
        title: input.title.trim(),
        position: input.position ?? 0,
      },
    });
  }

  async updateTaskList(
    projectId: number,
    taskListId: number,
    user: AuthenticatedUser,
    input: { title?: string; milestoneId?: number | null; position?: number },
  ) {
    await this.assertCanManageHierarchy(projectId, user);
    const existing = await this.prisma.taskList.findFirst({
      where: { id: taskListId, projectId },
    });
    if (!existing) throw new NotFoundException('Task list not found.');

    let milestoneId = existing.milestoneId;
    if (input.milestoneId !== undefined) {
      if (input.milestoneId === null) {
        milestoneId = null;
      } else {
        const m = await this.prisma.milestone.findFirst({
          where: { id: input.milestoneId, projectId },
        });
        milestoneId = m ? m.id : null;
      }
    }

    return this.prisma.taskList.update({
      where: { id: taskListId },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        milestoneId,
        ...(input.position !== undefined ? { position: input.position } : {}),
      },
    });
  }

  /**
   * BR-10: Removing a task list unfiles its tasks; deletes no tasks.
   */
  async deleteTaskList(
    projectId: number,
    taskListId: number,
    user: AuthenticatedUser,
  ) {
    await this.assertCanManageHierarchy(projectId, user);
    const existing = await this.prisma.taskList.findFirst({
      where: { id: taskListId, projectId },
    });
    if (!existing) throw new NotFoundException('Task list not found.');

    await this.prisma.$transaction([
      this.prisma.task.updateMany({
        where: { projectId, taskListId },
        data: { taskListId: null },
      }),
      this.prisma.taskList.delete({ where: { id: taskListId } }),
    ]);

    return { ok: true };
  }
}
