import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DeliverableStatus, TaskStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { TasksService } from '../tasks/tasks.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../common/audit.service';
import { AuthenticatedUser } from '../auth/roles.decorator';
import { canPerformAction, formatUserDisplayName } from '@superbee/shared';

/**
 * BR-19: A link typed without https:// gets it added.
 * Anything other than http or https, or with no host, counts as no link.
 */
export function normalizeReportLink(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      !parsed.hostname
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

@Injectable()
export class DeliverablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly tasksService: TasksService,
    private readonly notificationsService: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async listProjectReports(projectId: number, user: AuthenticatedUser) {
    await this.projectsService.assertProjectAccess(projectId, user);

    const [reports, awaitingTasks] = await Promise.all([
      this.prisma.completionReport.findMany({
        where: { projectId },
        orderBy: { submittedAt: 'desc' },
        include: {
          task: { select: { id: true, code: true, title: true, status: true } },
          submitter: { select: { id: true, name: true, employeeId: true } },
          reviewer: { select: { id: true, name: true, employeeId: true } },
          file: { select: { id: true, originalName: true } },
        },
      }),
      this.prisma.task.findMany({
        where: {
          projectId,
          isActive: true,
          deliverables: { none: { status: DeliverableStatus.APPROVED } },
        },
        orderBy: { priority: 'asc' },
        select: {
          id: true,
          code: true,
          title: true,
          status: true,
          priority: true,
          assignee: { select: { id: true, name: true, employeeId: true } },
        },
      }),
    ]);

    return {
      reports: reports.map((r) => ({
        ...r,
        submitterDisplay: formatUserDisplayName(
          r.submitter.name,
          r.submitter.employeeId,
        ),
        reviewerDisplay: r.reviewer
          ? formatUserDisplayName(r.reviewer.name, r.reviewer.employeeId)
          : null,
      })),
      awaitingTasks,
    };
  }

  /**
   * BR-18, BR-19, BR-20, BR-21: Submit a completion report.
   */
  async submitReport(
    taskId: number,
    user: AuthenticatedUser,
    input: {
      title: string;
      link?: string | null;
      fileId?: number | null;
      summary?: string | null;
    },
  ) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');

    const role = await this.projectsService.assertProjectAccess(
      task.projectId,
      user,
    );

    // BR-20
    if (
      !canPerformAction('report:submit', {
        appRole: user.appRole,
        projectRole: role,
        isTaskAssignee: task.assigneeId === user.id,
      })
    ) {
      throw new ForbiddenException(
        'Only a manager or the task assignee may submit a completion report (BR-20).',
      );
    }

    if (!input.title || !input.title.trim()) {
      throw new BadRequestException('Report title is required.');
    }

    const normalizedLink = normalizeReportLink(input.link);
    const trimmedSummary = input.summary?.trim() || null;

    let validFileId: number | null = null;
    if (input.fileId) {
      const att = await this.prisma.attachment.findFirst({
        where: { id: input.fileId, taskId },
      });
      if (!att) {
        throw new BadRequestException(
          'Uploaded evidence file does not belong to this task.',
        );
      }
      validFileId = att.id;
    }

    // BR-18: Title on its own is refused
    if (!normalizedLink && !validFileId && !trimmedSummary) {
      throw new BadRequestException(
        'A title on its own is not a report. Attach the document, paste a link to it, or write the summary (BR-18).',
      );
    }

    const report = await this.prisma.completionReport.create({
      data: {
        taskId,
        projectId: task.projectId,
        submitterId: user.id,
        title: input.title.trim(),
        link: normalizedLink,
        fileId: validFileId,
        summary: trimmedSummary,
        status: DeliverableStatus.PENDING,
      },
    });

    // BR-21: Submitting moves the task to In Review
    if (task.status !== TaskStatus.IN_REVIEW) {
      await this.tasksService.changeStatus(taskId, user, TaskStatus.IN_REVIEW);
    }

    await this.audit.log({
      actorId: user.id,
      action: 'REPORT_SUBMITTED',
      entityType: 'CompletionReport',
      entityId: report.id,
      metadata: { taskId, projectId: task.projectId },
    });

    const reviewers =
      (await this.prisma.projectMember?.findMany?.({
        where: {
          projectId: task.projectId,
          role: { in: ['PROJECT_MANAGER', 'TEAM_LEAD'] },
          userId: { not: user.id },
        },
        select: { userId: true },
      })) ?? [];
    for (const r of reviewers) {
      await this.notificationsService?.createInAppNotification?.(
        r.userId,
        `Report pending review: ${task.code}`,
        `${user.name} submitted "${report.title}" for review.`,
        `/projects/${task.projectId}?task=${taskId}`,
      );
    }

    return report;
  }

  /**
   * BR-22: Only a manager may approve. Moves task to Done and closes it.
   */
  async approveReport(reportId: number, user: AuthenticatedUser) {
    const report = await this.prisma.completionReport.findUnique({
      where: { id: reportId },
    });
    if (!report) throw new NotFoundException('Completion report not found.');

    const role = await this.projectsService.assertProjectAccess(
      report.projectId,
      user,
    );
    if (
      !canPerformAction('report:review', {
        appRole: user.appRole,
        projectRole: role,
      })
    ) {
      throw new ForbiddenException(
        'Only a manager may approve a completion report (BR-22).',
      );
    }

    if (report.submitterId === user.id) {
      throw new ForbiddenException(
        'You cannot approve your own completion report.',
      );
    }
    if (report.status !== DeliverableStatus.PENDING) {
      throw new BadRequestException(
        `Completion report is already ${report.status.toLowerCase()}.`,
      );
    }

    const hasUpdateMany =
      typeof (this.prisma.completionReport as any).updateMany === 'function';
    if (hasUpdateMany) {
      const res = await this.prisma.completionReport.updateMany({
        where: { id: reportId, status: DeliverableStatus.PENDING },
        data: {
          status: DeliverableStatus.APPROVED,
          reviewerId: user.id,
          reviewedAt: new Date(),
        },
      });
      if (res.count === 0) {
        throw new BadRequestException('Completion report was already reviewed.');
      }
    }

    const updated = hasUpdateMany
      ? await this.prisma.completionReport.findUnique({ where: { id: reportId } })
      : await this.prisma.completionReport.update({
          where: { id: reportId },
          data: {
            status: DeliverableStatus.APPROVED,
            reviewerId: user.id,
            reviewedAt: new Date(),
          },
        });

    // Close the task (triggers BR-13 priority shift)
    await this.tasksService.changeStatus(
      report.taskId,
      user,
      TaskStatus.DONE,
      { bypassCloseGate: true },
    );

    await this.audit.log({
      actorId: user.id,
      action: 'REPORT_APPROVED',
      entityType: 'CompletionReport',
      entityId: reportId,
      metadata: { taskId: report.taskId, projectId: report.projectId },
    });

    if (report.submitterId !== user.id) {
      await this.notificationsService
        .createInAppNotification(
          report.submitterId,
          `Report Approved: ${report.title}`,
          `${user.name} approved your completion report.`,
          `/projects/${report.projectId}?task=${report.taskId}`,
        )
        .catch(() => {});
    }

    return updated;
  }

  /**
   * BR-23: Only a manager may reject, with a note.
   * If no other approved report remains and the task is closed, reopen and move to WIP.
   */
  async rejectReport(
    reportId: number,
    user: AuthenticatedUser,
    reviewNote: string,
  ) {
    const report = await this.prisma.completionReport.findUnique({
      where: { id: reportId },
      include: { task: true },
    });
    if (!report) throw new NotFoundException('Completion report not found.');

    const role = await this.projectsService.assertProjectAccess(
      report.projectId,
      user,
    );
    if (
      !canPerformAction('report:review', {
        appRole: user.appRole,
        projectRole: role,
      })
    ) {
      throw new ForbiddenException(
        'Only a manager may reject a completion report (BR-23).',
      );
    }

    if (!reviewNote || !reviewNote.trim()) {
      throw new BadRequestException(
        'A rejection note is required when rejecting a completion report (BR-23).',
      );
    }

    if (report.submitterId === user.id) {
      throw new ForbiddenException(
        'You cannot reject your own completion report.',
      );
    }
    if (report.status !== DeliverableStatus.PENDING) {
      throw new BadRequestException(
        `Completion report is already ${report.status.toLowerCase()}.`,
      );
    }

    const hasUpdateMany =
      typeof (this.prisma.completionReport as any).updateMany === 'function';
    if (hasUpdateMany) {
      const res = await this.prisma.completionReport.updateMany({
        where: { id: reportId, status: DeliverableStatus.PENDING },
        data: {
          status: DeliverableStatus.REJECTED,
          reviewerId: user.id,
          reviewNote: reviewNote.trim(),
          reviewedAt: new Date(),
        },
      });
      if (res.count === 0) {
        throw new BadRequestException('Completion report was already reviewed.');
      }
    }

    const updated = hasUpdateMany
      ? await this.prisma.completionReport.findUnique({ where: { id: reportId } })
      : await this.prisma.completionReport.update({
          where: { id: reportId },
          data: {
            status: DeliverableStatus.REJECTED,
            reviewerId: user.id,
            reviewNote: reviewNote.trim(),
            reviewedAt: new Date(),
          },
        });

    const otherApproved = await this.prisma.completionReport.findFirst({
      where: {
        taskId: report.taskId,
        id: { not: reportId },
        status: DeliverableStatus.APPROVED,
      },
    });

    if (!otherApproved) {
      await this.tasksService.changeStatus(
        report.taskId,
        user,
        TaskStatus.WORK_IN_PROGRESS,
      );
    }

    await this.audit.log({
      actorId: user.id,
      action: 'REPORT_REJECTED',
      entityType: 'CompletionReport',
      entityId: reportId,
      metadata: {
        taskId: report.taskId,
        projectId: report.projectId,
        reviewNote: reviewNote.trim(),
      },
    });

    if (report.submitterId !== user.id) {
      await this.notificationsService
        .createInAppNotification(
          report.submitterId,
          `Report Rejected: ${report.title}`,
          `${user.name} rejected your report: ${reviewNote.trim()}`,
          `/projects/${report.projectId}?task=${report.taskId}`,
        )
        .catch(() => {});
    }

    return updated;
  }
}
