import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { TimesheetState } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { AuditService } from '../common/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthenticatedUser } from '../auth/roles.decorator';
import { canPerformAction, formatUserDisplayName } from '@superbee/shared';

/**
 * BR-34: Parse hours string/number: comma works as decimal point,
 * rounds to 2 decimal places, returns 0 if <= 0 or invalid.
 */
export function parseTimesheetHours(raw: string | number): number {
  const str = String(raw).trim().replace(',', '.');
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100) / 100;
}

/**
 * Normalize a YYYY-MM-DD date to Monday of that week (UTC midnight).
 */
export function getWeekMonday(dateStr: string): Date {
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) {
    throw new BadRequestException(`Invalid weekStart date: ${dateStr}`);
  }
  const day = d.getUTCDay(); // 0 = Sun, 1 = Mon...
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d;
}

@Injectable()
export class TimesheetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly audit: AuditService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  async getOrCreateWeekSheet(
    projectId: number,
    user: AuthenticatedUser,
    weekStartStr: string,
  ) {
    const role = await this.projectsService.assertProjectAccess(projectId, user);
    if (
      !canPerformAction('timesheet:fill_submit', {
        appRole: user.appRole,
        projectRole: role,
        isSheetOwner: true,
      })
    ) {
      throw new ForbiddenException('Viewers cannot fill in timesheets.');
    }

    const weekStart = getWeekMonday(weekStartStr);
    let sheet = await this.prisma.timesheet.findUnique({
      where: {
        userId_projectId_weekStart: {
          userId: user.id,
          projectId,
          weekStart,
        },
      },
      include: {
        entries: {
          include: {
            task: { select: { id: true, code: true, title: true } },
          },
        },
      },
    });

    if (!sheet) {
      sheet = await this.prisma.timesheet.create({
        data: {
          userId: user.id,
          projectId,
          weekStart,
          state: TimesheetState.DRAFT,
        },
        include: {
          entries: {
            include: {
              task: { select: { id: true, code: true, title: true } },
            },
          },
        },
      });
    }

    return sheet;
  }

  /**
   * BR-34: Save entries for a week. Refuses if SUBMITTED or APPROVED.
   */
  async saveEntries(
    projectId: number,
    user: AuthenticatedUser,
    weekStartStr: string,
    entries: Array<{
      taskId: number;
      workDate: string;
      hours: string | number;
      billable?: boolean;
      note?: string;
    }>,
  ) {
    const sheet = await this.getOrCreateWeekSheet(projectId, user, weekStartStr);

    if (
      sheet.state === TimesheetState.SUBMITTED ||
      sheet.state === TimesheetState.APPROVED
    ) {
      throw new ForbiddenException(
        `This timesheet week is ${sheet.state.toLowerCase()} and locked (BR-34).`,
      );
    }

    const weekStartMs = sheet.weekStart.getTime();
    const weekEndMs = weekStartMs + 6 * 24 * 60 * 60 * 1000;

    // Validate tasks belong to this project
    const projectTasks = await this.prisma.task.findMany({
      where: { projectId },
      select: { id: true },
    });
    const validTaskIds = new Set(projectTasks.map((t) => t.id));

    const validEntries: Array<{
      timesheetId: number;
      userId: number;
      projectId: number;
      taskId: number;
      workDate: Date;
      hours: number;
      billable: boolean;
      note: string | null;
    }> = [];

    const dailyTotals = new Map<string, number>();

    for (const item of entries) {
      if (!validTaskIds.has(item.taskId)) {
        throw new BadRequestException(
          `Task ${item.taskId} does not belong to this project.`,
        );
      }
      const dateStr = String(item.workDate || '').slice(0, 10);
      const workDate = new Date(`${dateStr}T00:00:00.000Z`);
      const ms = workDate.getTime();
      if (Number.isNaN(ms) || ms < weekStartMs || ms > weekEndMs) {
        throw new BadRequestException(
          `Work date ${item.workDate} is outside the selected timesheet week.`,
        );
      }

      const rawStr = String(item.hours).trim().replace(',', '.');
      const rawNum = Number(rawStr);
      if (!Number.isFinite(rawNum) || rawNum <= 0 || rawNum > 24) {
        throw new BadRequestException(
          'Timesheet hours must be greater than 0 and at most 24 per entry.',
        );
      }
      const hours = Math.round(rawNum * 100) / 100;
      const dayTotal = (dailyTotals.get(dateStr) ?? 0) + hours;
      if (dayTotal > 24) {
        throw new BadRequestException(
          `Total logged hours for ${dateStr} cannot exceed 24 hours.`,
        );
      }
      dailyTotals.set(dateStr, dayTotal);

      validEntries.push({
        timesheetId: sheet.id,
        userId: user.id,
        projectId,
        taskId: item.taskId,
        workDate,
        hours,
        billable: item.billable ?? true,
        note: item.note?.trim().slice(0, 500) || null,
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.timeEntry.deleteMany({ where: { timesheetId: sheet.id } });
      if (validEntries.length > 0) {
        await tx.timeEntry.createMany({ data: validEntries });
      }
      if (sheet.state === TimesheetState.REJECTED) {
        await tx.timesheet.update({
          where: { id: sheet.id },
          data: { state: TimesheetState.DRAFT },
        });
      }
    });

    return this.getOrCreateWeekSheet(projectId, user, weekStartStr);
  }

  async submitSheet(
    timesheetId: number,
    user: AuthenticatedUser,
  ) {
    const sheet = await this.prisma.timesheet.findUnique({
      where: { id: timesheetId },
    });
    if (!sheet) throw new NotFoundException('Timesheet not found.');
    if (sheet.userId !== user.id) {
      throw new ForbiddenException(
        'People can submit only their own timesheet (BR-34).',
      );
    }
    if (
      sheet.state !== TimesheetState.DRAFT &&
      sheet.state !== TimesheetState.REJECTED
    ) {
      throw new BadRequestException('Timesheet is already submitted or approved.');
    }

    const submitted = await this.prisma.timesheet.update({
      where: { id: timesheetId },
      data: { state: TimesheetState.SUBMITTED },
    });

    const pms =
      (await this.prisma.projectMember?.findMany?.({
        where: {
          projectId: sheet.projectId,
          role: 'PROJECT_MANAGER',
          userId: { not: user.id },
        },
        select: { userId: true },
      })) ?? [];
    for (const pm of pms) {
      await this.notifications?.createInAppNotification?.(
        pm.userId,
        'Timesheet submitted',
        `${user.name} submitted a weekly timesheet for approval.`,
        `/projects/${sheet.projectId}`,
      );
    }

    return submitted;
  }

  async listPendingApprovals(projectId: number, user: AuthenticatedUser) {
    const role = await this.projectsService.assertProjectAccess(projectId, user);
    if (
      !canPerformAction('timesheet:review', {
        appRole: user.appRole,
        projectRole: role,
      })
    ) {
      throw new ForbiddenException(
        'Only managers can view pending timesheet approvals.',
      );
    }

    const sheets = await this.prisma.timesheet.findMany({
      where: { projectId, state: TimesheetState.SUBMITTED },
      orderBy: { weekStart: 'desc' },
      include: {
        user: { select: { id: true, name: true, employeeId: true } },
        entries: true,
      },
    });

    return sheets.map((s) => ({
      ...s,
      userDisplay: formatUserDisplayName(s.user.name, s.user.employeeId),
      totalHours: s.entries.reduce((sum, e) => sum + Number(e.hours), 0),
    }));
  }

  async reviewSheet(
    timesheetId: number,
    user: AuthenticatedUser,
    decision: 'APPROVED' | 'REJECTED',
    note?: string,
  ) {
    const sheet = await this.prisma.timesheet.findUnique({
      where: { id: timesheetId },
    });
    if (!sheet) throw new NotFoundException('Timesheet not found.');

    const role = await this.projectsService.assertProjectAccess(
      sheet.projectId,
      user,
    );
    if (
      !canPerformAction('timesheet:review', {
        appRole: user.appRole,
        projectRole: role,
      })
    ) {
      throw new ForbiddenException(
        'Only managers can approve or reject timesheets (BR-34).',
      );
    }

    if (decision === 'REJECTED' && (!note || !note.trim())) {
      throw new BadRequestException(
        'A note is required when rejecting a timesheet.',
      );
    }

    const updated = await this.prisma.timesheet.update({
      where: { id: timesheetId },
      data: {
        state:
          decision === 'APPROVED'
            ? TimesheetState.APPROVED
            : TimesheetState.REJECTED,
        approverId: user.id,
        decisionAt: new Date(),
        note: note?.trim() || null,
      },
    });

    await this.audit.log({
      actorId: user.id,
      action: `TIMESHEET_${decision}`,
      entityType: 'Timesheet',
      entityId: timesheetId,
      metadata: { projectId: sheet.projectId, targetUserId: sheet.userId },
    });

    if (sheet.userId !== user.id) {
      await this.notifications?.createInAppNotification?.(
        sheet.userId,
        `Timesheet ${decision === 'APPROVED' ? 'approved' : 'rejected'}`,
        decision === 'APPROVED'
          ? `${user.name} approved your weekly timesheet.`
          : `${user.name} rejected your weekly timesheet${note ? `: ${note.trim()}` : '.'}`,
        `/projects/${sheet.projectId}`,
      );
    }

    return updated;
  }

  async exportProjectCsv(projectId: number, user: AuthenticatedUser): Promise<string> {
    await this.projectsService.assertProjectAccess(projectId, user);
    const entries = await this.prisma.timeEntry.findMany({
      where: { projectId },
      orderBy: [{ workDate: 'asc' }, { id: 'asc' }],
      include: {
        user: { select: { name: true, employeeId: true } },
        task: { select: { code: true, title: true } },
        timesheet: { select: { state: true } },
      },
    });

    const escapeCsv = (val: string) => {
      // Neutralize spreadsheet formulas (=, +, -, @)
      const safe = /^[=+\-@]/.test(val) ? `'${val}` : val;
      return `"${safe.replace(/"/g, '""')}"`;
    };

    const lines = [
      'Date,Person,Task Code,Task Title,Hours,Billable,Sheet State',
      ...entries.map((e) =>
        [
          e.workDate.toISOString().slice(0, 10),
          escapeCsv(formatUserDisplayName(e.user.name, e.user.employeeId)),
          escapeCsv(e.task.code),
          escapeCsv(e.task.title),
          Number(e.hours).toFixed(2),
          e.billable ? 'Yes' : 'No',
          e.timesheet.state,
        ].join(','),
      ),
    ];

    return lines.join('\n');
  }
}
