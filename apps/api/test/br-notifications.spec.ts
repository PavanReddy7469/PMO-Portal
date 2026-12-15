import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotificationsService } from '../src/notifications/notifications.service';

describe('BR-15, BR-38, BR-39: Digests, Reminders & Overdue Flagging', () => {
  let prisma: any;
  let service: NotificationsService;

  beforeEach(() => {
    prisma = {
      notificationQueue: {
        findMany: vi.fn(),
        deleteMany: vi.fn(),
        updateMany: vi.fn(),
      },
      task: {
        findMany: vi.fn(),
        update: vi.fn(),
      },
      reminderSent: {
        findUnique: vi.fn(),
        create: vi.fn(),
      },
      project: {
        findMany: vi.fn(),
      },
      inAppNotification: {
        create: vi.fn().mockImplementation(async ({ data }) => ({ id: 1, ...data })),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(2),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    service = new NotificationsService(prisma);
  });

  it('BR-38: sends nothing when queue empty; drops disabled users and marks sent after email', async () => {
    prisma.notificationQueue.findMany.mockResolvedValueOnce([]);
    const emptyRes = await service.runDigestJob();
    expect(emptyRes).toEqual({ sentUsers: 0, droppedItems: 0 });

    const sendSpy = vi.spyOn(service, 'sendEmail').mockResolvedValue();
    prisma.notificationQueue.findMany.mockResolvedValueOnce([
      {
        id: 1,
        userId: 10,
        eventName: 'TASK_UPDATED',
        eventData: { code: 'MC01-001' },
        user: { id: 10, email: 'active@sb.test', name: 'Active', isActive: true },
      },
      {
        id: 2,
        userId: 11,
        eventName: 'TASK_UPDATED',
        eventData: { code: 'MC01-002' },
        user: { id: 11, email: 'disabled@sb.test', name: 'Disabled', isActive: false },
      },
    ]);

    const res = await service.runDigestJob();
    expect(res).toEqual({ sentUsers: 1, droppedItems: 1 });
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(prisma.notificationQueue.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: [2] } },
    });
    expect(prisma.notificationQueue.updateMany).toHaveBeenCalledTimes(1);
  });

  it('BR-39: sends daily reminder once per task per kind per day', async () => {
    const sendSpy = vi.spyOn(service, 'sendEmail').mockResolvedValue();
    const now = new Date('2026-12-15T03:00:00.000Z'); // 08:30 IST Dec 15

    prisma.task.findMany.mockResolvedValue([
      {
        id: 100,
        code: 'MC01-001',
        title: 'Motor Test',
        startDate: new Date('2026-12-15T00:00:00.000Z'),
        dueDate: new Date('2026-12-18T00:00:00.000Z'), // 3 days away
        project: { code: 'MC01', name: 'MC Alpha' },
        assignee: { id: 5, email: 'eng@sb.test', name: 'Eng' },
      },
    ]);

    // First one not sent yet, second already sent
    prisma.reminderSent.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 99 });

    const count = await service.runDailyRemindersJob(now);
    expect(count).toBe(1);
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it('BR-15: flags overdue tasks and escalates priority by 1 (never past P1)', async () => {
    prisma.project.findMany.mockResolvedValue([
      { id: 1, overdueFlagDays: 2, overdueFlagColor: '#dc2626' },
    ]);
    prisma.task.findMany.mockResolvedValue([
      { id: 1, priority: 1 },
      { id: 2, priority: 4 },
    ]);

    const flagged = await service.runOverdueFlaggingJob(
      new Date('2026-12-15T03:00:00.000Z'),
    );
    expect(flagged).toBe(2);
    expect(prisma.task.update).toHaveBeenNthCalledWith(1, {
      where: { id: 1 },
      data: { color: '#dc2626', priority: 1 },
    });
    expect(prisma.task.update).toHaveBeenNthCalledWith(2, {
      where: { id: 2 },
      data: { color: '#dc2626', priority: 3 },
    });
  });

  it('creates, lists, and marks in-app notifications as read', async () => {
    const created = await service.createInAppNotification(
      5,
      'Assigned: MC01-001',
      'Task assigned',
      '/projects/1?task=10',
    );
    expect(created.title).toBe('Assigned: MC01-001');

    const list = await service.listInAppNotifications(5);
    expect(list.unreadCount).toBe(2);

    await service.markInAppRead(5, 1);
    expect(prisma.inAppNotification.updateMany).toHaveBeenCalledWith({
      where: { id: 1, userId: 5 },
      data: { isRead: true },
    });
  });
});
