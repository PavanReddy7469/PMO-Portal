import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { Queue, Worker } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { BoardGateway } from '../realtime/board.gateway';
import { getTodayIstDateString } from '../common/date.util';

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private transporter: nodemailer.Transporter;
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly gateway?: BoardGateway,
  ) {
    this.transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT) || 587,
      secure: false,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined,
    });
  }

  async onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.DISABLE_BULLMQ === 'true') {
      return;
    }

    const redisUrl = process.env.REDIS_URL;
    let connection: Record<string, unknown>;
    if (redisUrl) {
      const parsed = new URL(redisUrl);
      connection = {
        host: parsed.hostname || 'localhost',
        port: Number(parsed.port) || 6379,
        ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
        maxRetriesPerRequest: 1,
        connectTimeout: 2000,
        enableOfflineQueue: false,
      };
    } else {
      connection = {
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT) || 6379,
        maxRetriesPerRequest: 1,
        connectTimeout: 2000,
        enableOfflineQueue: false,
      };
    }

    const initQueue = async () => {
      this.queue = new Queue('superbee-jobs', { connection });
      this.queue.on('error', () => {
        // Handled via timeout/catch so API boots cleanly without Redis
      });

      // BR-38: 09:15 and 16:15 IST Monday to Saturday
      await this.queue.upsertJobScheduler(
        'digest-morning-ist',
        { pattern: '15 9 * * 1-6', tz: 'Asia/Kolkata' },
        { name: 'send-digests' },
      );
      await this.queue.upsertJobScheduler(
        'digest-afternoon-ist',
        { pattern: '15 16 * * 1-6', tz: 'Asia/Kolkata' },
        { name: 'send-digests' },
      );
      // BR-39 & BR-15: Daily at 08:30 IST
      await this.queue.upsertJobScheduler(
        'daily-reminders-ist',
        { pattern: '30 8 * * *', tz: 'Asia/Kolkata' },
        { name: 'daily-reminders' },
      );

      this.worker = new Worker(
        'superbee-jobs',
        async (job) => {
          if (job.name === 'send-digests') {
            await this.runDigestJob();
          } else if (job.name === 'daily-reminders') {
            await this.runDailyRemindersJob();
            await this.runOverdueFlaggingJob();
          }
        },
        { connection },
      );
      this.worker.on('error', () => {
        // Avoid unhandled error events when Redis disconnects
      });
    };

    try {
      await Promise.race([
        initQueue(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Redis connection timed out')), 2500),
        ),
      ]);
    } catch (err) {
      this.logger.warn(
        `BullMQ scheduler disabled (Redis unavailable): ${(err as Error).message}`,
      );
      await this.worker?.close().catch(() => undefined);
      await this.queue?.close().catch(() => undefined);
      this.worker = null;
      this.queue = null;
    }
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
  }

  async sendEmail(to: string, subject: string, html: string): Promise<void> {
    if (!process.env.SMTP_USER) {
      this.logger.log(`[DEV EMAIL] To: ${to} | Subject: ${subject}`);
      return;
    }
    await this.transporter.sendMail({
      from: process.env.SMTP_FROM || 'info@superbeeaeronautics.com',
      to,
      subject,
      html,
    });
  }

  private wrapSuperbeeFrame(title: string, bodyHtml: string): string {
    return `
      <div style="font-family:'Plus Jakarta Sans',Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
        <div style="background:#1d153d;color:#ffffff;padding:16px 24px;border-bottom:4px solid #ffbf01;">
          <strong style="font-size:15px;letter-spacing:0.5px;">SUPERBEE PROJECTS & TASKS</strong>
        </div>
        <div style="padding:24px;color:#1e293b;font-size:14px;line-height:1.6;">
          <h2 style="margin-top:0;color:#1d153d;font-size:18px;">${title}</h2>
          ${bodyHtml}
        </div>
      </div>
    `;
  }

  /**
   * BR-38: Send waiting digests.
   * Items are marked sent only once email succeeds; disabled/no-email users' items are dropped.
   */
  async runDigestJob(): Promise<{ sentUsers: number; droppedItems: number }> {
    const pending = await this.prisma.notificationQueue.findMany({
      where: { sentAt: null },
      include: {
        user: { select: { id: true, email: true, name: true, isActive: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    if (pending.length === 0) {
      return { sentUsers: 0, droppedItems: 0 };
    }

    const byUser = new Map<number, typeof pending>();
    const dropIds: number[] = [];

    for (const item of pending) {
      if (!item.user.isActive || !item.user.email) {
        dropIds.push(item.id);
        continue;
      }
      const list = byUser.get(item.userId) ?? [];
      list.push(item);
      byUser.set(item.userId, list);
    }

    if (dropIds.length > 0) {
      await this.prisma.notificationQueue.deleteMany({
        where: { id: { in: dropIds } },
      });
    }

    let sentUsers = 0;
    for (const [, items] of byUser) {
      const recipient = items[0].user;
      const listHtml = items
        .map(
          (i) =>
            `<li><strong>${escapeHtml(i.eventName)}</strong> — ${escapeHtml(JSON.stringify(i.eventData))}</li>`,
        )
        .join('');

      await this.sendEmail(
        recipient.email,
        `SUPERBEE Digest (${items.length} updates)`,
        this.wrapSuperbeeFrame(
          'Your Scheduled Digest',
          `<p>Hello ${escapeHtml(recipient.name)}, here are your updates:</p><ul>${listHtml}</ul>`,
        ),
      );

      await this.prisma.notificationQueue.updateMany({
        where: { id: { in: items.map((i) => i.id) } },
        data: { sentAt: new Date() },
      });
      sentUsers += 1;
    }

    return { sentUsers, droppedItems: dropIds.length };
  }

  /**
   * BR-39: Daily reminders to assignee only (start today, due in 3 days, due today).
   * Sent once per task per kind per day.
   */
  async runDailyRemindersJob(now: Date = new Date()): Promise<number> {
    const todayStr = getTodayIstDateString(now);
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`);
    const threeDaysDate = new Date(todayDate.getTime() + 3 * 24 * 60 * 60 * 1000);
    const threeDaysStr = threeDaysDate.toISOString().slice(0, 10);

    const openTasks = await this.prisma.task.findMany({
      where: {
        isActive: true,
        project: { isActive: true },
        assignee: { isActive: true },
      },
      include: {
        project: { select: { code: true, name: true } },
        assignee: { select: { id: true, email: true, name: true } },
      },
    });

    let sentCount = 0;

    for (const task of openTasks) {
      if (!task.assignee || !task.assignee.email) continue;

      const startStr = task.startDate?.toISOString().slice(0, 10);
      const dueStr = task.dueDate?.toISOString().slice(0, 10);

      const kinds: string[] = [];
      if (startStr === todayStr) kinds.push('TASK_START_TODAY');
      if (dueStr === threeDaysStr) kinds.push('TASK_DUE_3_DAYS');
      if (dueStr === todayStr) kinds.push('TASK_DUE_TODAY');

      for (const kind of kinds) {
        const alreadySent = await this.prisma.reminderSent.findUnique({
          where: {
            taskId_userId_kind_sentDate: {
              taskId: task.id,
              userId: task.assignee.id,
              kind,
              sentDate: todayDate,
            },
          },
        });
        if (alreadySent) continue;

        await this.sendEmail(
          task.assignee.email,
          `[${task.code}] Reminder: ${kind.replace(/_/g, ' ')}`,
          this.wrapSuperbeeFrame(
            `Task Reminder: ${escapeHtml(task.code)}`,
            `<p><strong>${escapeHtml(task.title)}</strong> (${escapeHtml(task.project.name)})</p><p>Status: ${escapeHtml(kind.replace(/_/g, ' '))}</p>`,
          ),
        );

        await this.prisma.reminderSent.create({
          data: {
            taskId: task.id,
            userId: task.assignee.id,
            kind,
            sentDate: todayDate,
          },
        });
        sentCount += 1;
      }
    }

    return sentCount;
  }

  /**
   * BR-15: Flag overdue tasks > N days with chosen colour and move one step up priority queue (never past P1).
   */
  async runOverdueFlaggingJob(now: Date = new Date()): Promise<number> {
    const todayStr = getTodayIstDateString(now);
    const todayMs = new Date(`${todayStr}T00:00:00.000Z`).getTime();

    const projects = await this.prisma.project.findMany({
      where: { isActive: true, overdueFlagDays: { not: null } },
    });

    let flagged = 0;

    for (const proj of projects) {
      const days = proj.overdueFlagDays!;
      const cutoff = new Date(todayMs - days * 24 * 60 * 60 * 1000);

      const overdueTasks = await this.prisma.task.findMany({
        where: {
          projectId: proj.id,
          isActive: true,
          dueDate: { lt: cutoff },
        },
        orderBy: { priority: 'asc' },
      });

      for (const t of overdueTasks) {
        const nextPriority = t.priority > 1 ? t.priority - 1 : 1;
        await this.prisma.task.update({
          where: { id: t.id },
          data: {
            color: proj.overdueFlagColor || '#ef4444',
            priority: nextPriority,
          },
        });
        flagged += 1;
      }
    }

    return flagged;
  }

  // --- In-App Notifications ---

  async createInAppNotification(
    userId: number,
    title: string,
    body: string,
    link?: string,
  ) {
    const created = await this.prisma.inAppNotification.create({
      data: { userId, title, body, link: link ?? null },
    });
    this.gateway?.emitUserNotification(userId, created);
    return created;
  }

  async listInAppNotifications(userId: number) {
    const [items, unreadCount] = await Promise.all([
      this.prisma.inAppNotification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
      this.prisma.inAppNotification.count({
        where: { userId, isRead: false },
      }),
    ]);
    return { items, unreadCount };
  }

  async markInAppRead(userId: number, id: number) {
    await this.prisma.inAppNotification.updateMany({
      where: { id, userId },
      data: { isRead: true },
    });
    return { ok: true };
  }

  async markAllInAppRead(userId: number) {
    await this.prisma.inAppNotification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
    return { ok: true };
  }
}
