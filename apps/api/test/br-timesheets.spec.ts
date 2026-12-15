import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { AppRole, TimesheetState } from '@prisma/client';
import {
  getWeekMonday,
  parseTimesheetHours,
  TimesheetsService,
} from '../src/timesheets/timesheets.service';
import { ProjectRole } from '@superbee/shared';

describe('BR-34: Weekly Timesheets, Parsing, Lock & Approval', () => {
  let prisma: any;
  let projectsService: any;
  let audit: any;
  let service: TimesheetsService;

  const engUser = {
    id: 2,
    username: 'eng',
    email: 'eng@sb.test',
    name: 'Engineer',
    employeeId: 'SB005',
    appRole: AppRole.USER,
    mustChangePassword: false,
    twoFactorEnabled: false,
    isLdap: false,
    authMethod: 'session' as const,
  };

  beforeEach(() => {
    prisma = {
      timesheet: {
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      task: {
        findMany: vi.fn().mockResolvedValue([{ id: 10 }]),
      },
    };
    projectsService = {
      assertProjectAccess: vi.fn().mockResolvedValue(ProjectRole.ENGINEER),
    };
    audit = { log: vi.fn() };
    service = new TimesheetsService(prisma, projectsService, audit);
  });

  it('parses comma decimals, rounds to 2 places, and ignores <= 0', () => {
    expect(parseTimesheetHours('2,5')).toBe(2.5);
    expect(parseTimesheetHours('1.236')).toBe(1.24);
    expect(parseTimesheetHours('0')).toBe(0);
    expect(parseTimesheetHours(-3)).toBe(0);
  });

  it('normalizes weekStart to Monday', () => {
    // 2026-12-16 is Wednesday -> Monday is 2026-12-14
    const mon = getWeekMonday('2026-12-16');
    expect(mon.toISOString().slice(0, 10)).toBe('2026-12-14');
  });

  it('refuses editing a SUBMITTED or APPROVED timesheet', async () => {
    prisma.timesheet.findUnique.mockResolvedValue({
      id: 1,
      userId: 2,
      projectId: 1,
      weekStart: new Date('2026-12-14T00:00:00.000Z'),
      state: TimesheetState.SUBMITTED,
      entries: [],
    });

    await expect(
      service.saveEntries(1, engUser, '2026-12-14', []),
    ).rejects.toThrow(ForbiddenException);
  });

  it('refuses Engineer approving their own timesheet', async () => {
    prisma.timesheet.findUnique.mockResolvedValue({
      id: 1,
      userId: 2,
      projectId: 1,
      state: TimesheetState.SUBMITTED,
    });

    await expect(
      service.reviewSheet(1, engUser, 'APPROVED'),
    ).rejects.toThrow(ForbiddenException);
  });
});
