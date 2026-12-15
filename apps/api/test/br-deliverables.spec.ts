import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AppRole, DeliverableStatus, TaskStatus } from '@prisma/client';
import {
  DeliverablesService,
  normalizeReportLink,
} from '../src/deliverables/deliverables.service';
import { ProjectRole } from '@superbee/shared';

describe('BR-18 to BR-23: Completion Reports & Approval Workflow', () => {
  let prisma: any;
  let projectsService: any;
  let tasksService: any;
  let audit: any;
  let service: DeliverablesService;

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

  beforeEach(() => {
    prisma = {
      task: {
        findUnique: vi.fn().mockResolvedValue({
          id: 10,
          projectId: 1,
          assigneeId: 2,
          status: TaskStatus.WORK_IN_PROGRESS,
        }),
      },
      attachment: {
        findFirst: vi.fn(),
      },
      completionReport: {
        create: vi.fn().mockImplementation(async ({ data }) => ({ id: 50, ...data })),
        findUnique: vi.fn(),
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn().mockImplementation(async ({ data }) => ({ id: 50, ...data })),
      },
    };
    projectsService = {
      assertProjectAccess: vi.fn().mockImplementation(async (_pid, user) =>
        user.id === 1 ? ProjectRole.PROJECT_MANAGER : ProjectRole.ENGINEER,
      ),
    };
    tasksService = { changeStatus: vi.fn() };
    audit = { log: vi.fn() };
    service = new DeliverablesService(
      prisma,
      projectsService,
      tasksService,
      { createInAppNotification: vi.fn().mockResolvedValue({}) } as any,
      audit,
    );
  });

  it('BR-19: normalizes links without scheme and rejects non-http(s)', () => {
    expect(normalizeReportLink('docs.superbee.test/report')).toBe(
      'https://docs.superbee.test/report',
    );
    expect(normalizeReportLink('https://example.com/a')).toBe(
      'https://example.com/a',
    );
    expect(normalizeReportLink('javascript:alert(1)')).toBeNull();
  });

  it('BR-18: refuses a title on its own', async () => {
    await expect(
      service.submitReport(10, engUser, { title: 'My Report' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('BR-20 & BR-21: submitting moves task to IN_REVIEW', async () => {
    const report = await service.submitReport(10, engUser, {
      title: 'Flight Test Report',
      link: 'drive.google.com/file/123',
    });
    expect(report.link).toBe('https://drive.google.com/file/123');
    expect(tasksService.changeStatus).toHaveBeenCalledWith(
      10,
      engUser,
      TaskStatus.IN_REVIEW,
    );
  });

  it('BR-22 & BR-23: only manager can approve/reject; approve closes task, reject moves to WIP', async () => {
    prisma.completionReport.findUnique.mockResolvedValue({
      id: 50,
      taskId: 10,
      projectId: 1,
      status: DeliverableStatus.PENDING,
    });

    await expect(service.approveReport(50, engUser)).rejects.toThrow(
      ForbiddenException,
    );

    await service.approveReport(50, pmUser);
    expect(tasksService.changeStatus).toHaveBeenCalledWith(
      10,
      pmUser,
      TaskStatus.DONE,
      { bypassCloseGate: true },
    );

    await service.rejectReport(50, pmUser, 'Missing telemetry plot');
    expect(tasksService.changeStatus).toHaveBeenCalledWith(
      10,
      pmUser,
      TaskStatus.WORK_IN_PROGRESS,
    );
  });
});
