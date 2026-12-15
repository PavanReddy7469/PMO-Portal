#!/usr/bin/env tsx
/**
 * One-way, idempotent migration script from Kanboard MySQL (superbee_ims) + data/files/
 * into SUPERBEE PROJECTS & TASKS v2 PostgreSQL + storage/uploads/.
 *
 * Usage:
 *   MYSQL_URL="mysql://user:pass@host:3306/superbee_ims" \
 *   KANBOARD_DATA_DIR="/var/www/kanboard-hr/data" \
 *   npx tsx scripts/migrate-from-kanboard.ts [--dry-run]
 */
import * as fs from 'fs';
import * as path from 'path';
import mysql from 'mysql2/promise';
import {
  AircraftType,
  AppRole,
  DeliverableStatus,
  DependencyType,
  PrismaClient,
  SubtaskStatus,
  TaskStatus,
  TimesheetState,
} from '@prisma/client';
import { FORBIDDEN_UPLOAD_EXTENSIONS, ProjectRole } from '@superbee/shared';

const prisma = new PrismaClient();
const isDryRun = process.argv.includes('--dry-run');

function unixToDate(ts?: number | null): Date | null {
  if (!ts || ts <= 0) return null;
  return new Date(ts * 1000);
}

function mapAppRole(kbRole?: string): AppRole {
  if (kbRole === 'app-admin') return AppRole.ADMINISTRATOR;
  if (kbRole === 'app-manager') return AppRole.MANAGER;
  return AppRole.USER;
}

function mapProjectRole(kbRole?: string): string {
  const r = (kbRole || '').trim();
  if (r === 'project-manager') return ProjectRole.PROJECT_MANAGER;
  if (r === 'Team Lead' || r === 'TEAM_LEAD') return ProjectRole.TEAM_LEAD;
  if (r === 'Engineer' || r === 'ENGINEER') return ProjectRole.ENGINEER;
  if (r === 'project-member') return ProjectRole.PROJECT_MEMBER;
  if (r === 'project-viewer') return ProjectRole.VIEWER;
  return r; // BR-33: unknown roles grant nothing
}

function mapAircraftType(raw?: string | null): AircraftType {
  const up = (raw || '').trim().toUpperCase();
  if (up === 'FW') return AircraftType.FW;
  if (up === 'HI') return AircraftType.HI;
  return AircraftType.MC;
}

function mapColumnStatus(colTitle?: string, isActive?: number): TaskStatus {
  if (isActive === 0) return TaskStatus.DONE;
  const low = (colTitle || '').toLowerCase();
  if (low.includes('review')) return TaskStatus.IN_REVIEW;
  if (low.includes('progress') || low.includes('wip')) {
    return TaskStatus.WORK_IN_PROGRESS;
  }
  if (low.includes('done') || low.includes('closed')) return TaskStatus.DONE;
  return TaskStatus.OPEN;
}

function mapSubtaskStatus(st?: number): SubtaskStatus {
  if (st === 2) return SubtaskStatus.DONE;
  if (st === 1) return SubtaskStatus.IN_PROGRESS;
  return SubtaskStatus.TODO;
}

function mapDeliverableStatus(st?: string): DeliverableStatus {
  const low = (st || '').toLowerCase();
  if (low === 'approved') return DeliverableStatus.APPROVED;
  if (low === 'rejected') return DeliverableStatus.REJECTED;
  return DeliverableStatus.PENDING;
}

function mapTimesheetState(st?: string): TimesheetState {
  const low = (st || '').toLowerCase();
  if (low === 'submitted') return TimesheetState.SUBMITTED;
  if (low === 'approved') return TimesheetState.APPROVED;
  if (low === 'rejected') return TimesheetState.REJECTED;
  return TimesheetState.DRAFT;
}

function getExt(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx === -1 ? '' : filename.slice(idx + 1).toLowerCase();
}

async function main() {
  const mysqlUrl = process.env.MYSQL_URL;
  if (!mysqlUrl) {
    console.error('Missing MYSQL_URL environment variable.');
    process.exit(1);
  }

  const kbDataDir = path.resolve(process.env.KANBOARD_DATA_DIR || './data');
  const uploadDir = path.resolve(process.env.UPLOAD_DIR || './storage/uploads');

  console.log(`Connecting to MySQL (${isDryRun ? 'DRY RUN' : 'LIVE'})...`);
  const conn = await mysql.createConnection(mysqlUrl);

  const [kbUsers]: any[] = await conn.query('SELECT * FROM users ORDER BY id');
  const [kbProjects]: any[] = await conn.query('SELECT * FROM projects ORDER BY id');
  const [kbMembers]: any[] = await conn.query('SELECT * FROM project_has_users');
  const [kbColumns]: any[] = await conn.query('SELECT * FROM columns ORDER BY position');
  const [kbMilestones]: any[] = await conn
    .query('SELECT * FROM taskmanager_milestones ORDER BY id')
    .catch(() => [[]]);
  const [kbLists]: any[] = await conn
    .query('SELECT * FROM taskmanager_task_lists ORDER BY id')
    .catch(() => [[]]);
  const [kbTasks]: any[] = await conn.query('SELECT * FROM tasks ORDER BY id');
  const [kbSubtasks]: any[] = await conn.query('SELECT * FROM subtasks ORDER BY id');
  const [kbDeps]: any[] = await conn
    .query('SELECT * FROM taskmanager_dependencies ORDER BY id')
    .catch(() => [[]]);
  const [kbFiles]: any[] = await conn.query('SELECT * FROM task_has_files ORDER BY id');
  const [kbReports]: any[] = await conn
    .query('SELECT * FROM taskmanager_deliverables ORDER BY id')
    .catch(() => [[]]);
  const [kbComments]: any[] = await conn.query('SELECT * FROM comments ORDER BY id');
  const [kbSheets]: any[] = await conn
    .query('SELECT * FROM taskmanager_timesheets ORDER BY id')
    .catch(() => [[]]);
  const [kbEntries]: any[] = await conn
    .query('SELECT * FROM taskmanager_time_entries ORDER BY id')
    .catch(() => [[]]);
  const [kbReminders]: any[] = await conn
    .query('SELECT * FROM taskmanager_reminders_sent ORDER BY id')
    .catch(() => [[]]);

  console.log('\n--- Source Row Counts (MySQL) ---');
  console.table({
    users: kbUsers.length,
    projects: kbProjects.length,
    members: kbMembers.length,
    milestones: kbMilestones.length,
    taskLists: kbLists.length,
    tasks: kbTasks.length,
    subtasks: kbSubtasks.length,
    dependencies: kbDeps.length,
    attachments: kbFiles.length,
    completionReports: kbReports.length,
    comments: kbComments.length,
    timesheets: kbSheets.length,
    timeEntries: kbEntries.length,
    remindersSent: kbReminders.length,
  });

  if (isDryRun) {
    console.log('\nDry run complete. No changes written to PostgreSQL.');
    await conn.end();
    return;
  }

  const userIdMap = new Map<number, number>();
  for (const u of kbUsers) {
    const email = (u.email || `${u.username}@superbeeaeronautics.com`).toLowerCase();
    const record = await prisma.user.upsert({
      where: { username: u.username.toLowerCase() },
      update: {},
      create: {
        username: u.username.toLowerCase(),
        email,
        name: u.name || u.username,
        employeeId: u.employee_id || null,
        passwordHash: u.password || '',
        appRole: mapAppRole(u.role),
        isActive: Boolean(u.is_active),
        mustChangePassword: Boolean(u.must_change_password),
        isLdap: Boolean(u.is_ldap_user),
        twoFactorEnabled: Boolean(u.twofactor_activated),
      },
    });
    userIdMap.set(u.id, record.id);
  }

  const colMap = new Map<number, string>();
  for (const c of kbColumns) colMap.set(c.id, c.title);

  const projectIdMap = new Map<number, number>();
  for (const p of kbProjects) {
    const code = (p.identifier || `PRJ${String(p.id).padStart(2, '0')}`).toUpperCase();
    const record = await prisma.project.upsert({
      where: { code },
      update: {},
      create: {
        name: p.name,
        code,
        projectType: mapAircraftType(p.project_type),
        description: p.description || null,
        ownerId: p.owner_id ? userIdMap.get(p.owner_id) ?? null : null,
        isActive: Boolean(p.is_active),
        isPrivate: Boolean(p.is_private),
        startDate: unixToDate(p.start_date),
        endDate: unixToDate(p.end_date),
      },
    });
    projectIdMap.set(p.id, record.id);
  }

  for (const m of kbMembers) {
    const pid = projectIdMap.get(m.project_id);
    const uid = userIdMap.get(m.user_id);
    if (!pid || !uid) continue;
    await prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: pid, userId: uid } },
      update: { role: mapProjectRole(m.role) },
      create: { projectId: pid, userId: uid, role: mapProjectRole(m.role) },
    });
  }

  const milestoneMap = new Map<number, number>();
  for (const ms of kbMilestones) {
    const pid = projectIdMap.get(ms.project_id);
    if (!pid) continue;
    const rec = await prisma.milestone.create({
      data: {
        projectId: pid,
        title: ms.title,
        description: ms.description || null,
        startDate: unixToDate(ms.start_date),
        dueDate: unixToDate(ms.due_date),
        dateReached: unixToDate(ms.date_reached),
        ownerId: ms.owner_id ? userIdMap.get(ms.owner_id) ?? null : null,
        position: ms.position ?? 0,
        isActive: ms.is_active !== 0,
      },
    });
    milestoneMap.set(ms.id, rec.id);
  }

  const listMap = new Map<number, number>();
  for (const tl of kbLists) {
    const pid = projectIdMap.get(tl.project_id);
    if (!pid) continue;
    const rec = await prisma.taskList.create({
      data: {
        projectId: pid,
        milestoneId: tl.milestone_id ? milestoneMap.get(tl.milestone_id) ?? null : null,
        title: tl.title,
        position: tl.position ?? 0,
      },
    });
    listMap.set(tl.id, rec.id);
  }

  const taskMap = new Map<number, number>();
  for (const t of kbTasks) {
    const pid = projectIdMap.get(t.project_id);
    const creatorId = userIdMap.get(t.creator_id) ?? Array.from(userIdMap.values())[0];
    if (!pid || !creatorId) continue;
    const code = (t.reference || `TASK-${t.id}`).toUpperCase();
    const rec = await prisma.task.upsert({
      where: { code },
      update: {},
      create: {
        projectId: pid,
        code,
        title: t.title,
        description: t.description || null,
        status: mapColumnStatus(colMap.get(t.column_id), t.is_active),
        priority: t.is_active ? (t.priority ?? 5) : 0,
        color: t.color_id || '#3b82f6',
        assigneeId: t.owner_id ? userIdMap.get(t.owner_id) ?? null : null,
        creatorId,
        milestoneId: t.milestone_id ? milestoneMap.get(t.milestone_id) ?? null : null,
        taskListId: t.task_list_id ? listMap.get(t.task_list_id) ?? null : null,
        startDate: unixToDate(t.date_started),
        dueDate: unixToDate(t.date_due),
        closedAt: unixToDate(t.date_completed),
        isActive: Boolean(t.is_active),
      },
    });
    taskMap.set(t.id, rec.id);
  }

  for (const s of kbSubtasks) {
    const tid = taskMap.get(s.task_id);
    if (!tid) continue;
    await prisma.subtask.create({
      data: {
        taskId: tid,
        title: s.title,
        description: s.description || null,
        status: mapSubtaskStatus(s.status),
        assigneeId: s.user_id ? userIdMap.get(s.user_id) ?? null : null,
        startDate: unixToDate(s.date_started),
        dueDate: unixToDate(s.date_due),
        position: s.position ?? 0,
      },
    });
  }

  for (const d of kbDeps) {
    const tid = taskMap.get(d.task_id);
    const depTid = taskMap.get(d.depends_on_task_id);
    const pid = projectIdMap.get(d.project_id);
    if (!tid || !depTid || !pid) continue;
    await prisma.taskDependency
      .create({
        data: {
          projectId: pid,
          taskId: tid,
          dependsOnTaskId: depTid,
          type: (d.type as DependencyType) || DependencyType.FS,
          lagDays: d.lag_days ?? 0,
        },
      })
      .catch(() => {});
  }

  const fileMap = new Map<number, number>();
  for (const f of kbFiles) {
    const tid = taskMap.get(f.task_id);
    if (!tid) continue;
    const task = await prisma.task.findUnique({ where: { id: tid } });
    if (!task) continue;
    const srcPath = path.join(kbDataDir, 'files', f.path);
    const destDir = path.join(uploadDir, String(task.projectId));
    fs.mkdirSync(destDir, { recursive: true });
    const destPath = path.join(destDir, path.basename(f.path));
    if (fs.existsSync(srcPath)) {
      fs.copyFileSync(srcPath, destPath);
    }
    const ext = getExt(f.name || '');
    const rec = await prisma.attachment.create({
      data: {
        projectId: task.projectId,
        taskId: tid,
        uploaderId: userIdMap.get(f.user_id) ?? task.creatorId,
        filename: path.basename(f.path),
        originalName: f.name,
        mimeType: f.is_image ? 'image/png' : 'application/octet-stream',
        sizeBytes: f.size ?? 0,
        storagePath: destPath,
        isMarkupLegacy: FORBIDDEN_UPLOAD_EXTENSIONS.has(ext), // BR-41
      },
    });
    fileMap.set(f.id, rec.id);
  }

  for (const r of kbReports) {
    const tid = taskMap.get(r.task_id);
    const pid = projectIdMap.get(r.project_id);
    const sid = userIdMap.get(r.submitter_id);
    if (!tid || !pid || !sid) continue;
    await prisma.completionReport.create({
      data: {
        taskId: tid,
        projectId: pid,
        submitterId: sid,
        title: r.title,
        link: r.link || null,
        fileId: r.file_id ? fileMap.get(r.file_id) ?? null : null,
        summary: r.summary || null,
        status: mapDeliverableStatus(r.status),
        reviewerId: r.reviewer_id ? userIdMap.get(r.reviewer_id) ?? null : null,
        reviewNote: r.review_note || null,
      },
    });
  }

  for (const c of kbComments) {
    const tid = taskMap.get(c.task_id);
    const uid = userIdMap.get(c.user_id);
    if (!tid || !uid) continue;
    await prisma.comment.create({
      data: {
        taskId: tid,
        userId: uid,
        content: c.comment,
        createdAt: unixToDate(c.date_creation) ?? new Date(),
      },
    });
  }

  const sheetMap = new Map<number, number>();
  for (const sh of kbSheets) {
    const uid = userIdMap.get(sh.user_id);
    const pid = projectIdMap.get(sh.project_id);
    if (!uid || !pid) continue;
    const rec = await prisma.timesheet.upsert({
      where: {
        userId_projectId_weekStart: {
          userId: uid,
          projectId: pid,
          weekStart: new Date(`${sh.week_start}T00:00:00.000Z`),
        },
      },
      update: {},
      create: {
        userId: uid,
        projectId: pid,
        weekStart: new Date(`${sh.week_start}T00:00:00.000Z`),
        state: mapTimesheetState(sh.state),
        note: sh.note || null,
      },
    });
    sheetMap.set(sh.id, rec.id);
  }

  for (const en of kbEntries) {
    const sid = sheetMap.get(en.timesheet_id);
    const uid = userIdMap.get(en.user_id);
    const pid = projectIdMap.get(en.project_id);
    const tid = taskMap.get(en.task_id);
    if (!sid || !uid || !pid || !tid) continue;
    await prisma.timeEntry.create({
      data: {
        timesheetId: sid,
        userId: uid,
        projectId: pid,
        taskId: tid,
        workDate: new Date(`${en.day}T00:00:00.000Z`),
        hours: en.hours ?? 0,
        billable: Boolean(en.billable),
        note: en.note || null,
      },
    });
  }

  for (const rem of kbReminders) {
    const tid = taskMap.get(rem.task_id);
    const uid = userIdMap.get(rem.user_id);
    if (!tid || !uid) continue;
    await prisma.reminderSent
      .create({
        data: {
          taskId: tid,
          userId: uid,
          kind: rem.kind,
          sentDate: new Date(`${rem.date_sent}T00:00:00.000Z`),
        },
      })
      .catch(() => {});
  }

  console.log('\n--- Target Row Counts (PostgreSQL) ---');
  console.table({
    users: await prisma.user.count(),
    projects: await prisma.project.count(),
    members: await prisma.projectMember.count(),
    milestones: await prisma.milestone.count(),
    taskLists: await prisma.taskList.count(),
    tasks: await prisma.task.count(),
    subtasks: await prisma.subtask.count(),
    dependencies: await prisma.taskDependency.count(),
    attachments: await prisma.attachment.count(),
    completionReports: await prisma.completionReport.count(),
    comments: await prisma.comment.count(),
    timesheets: await prisma.timesheet.count(),
    timeEntries: await prisma.timeEntry.count(),
    remindersSent: await prisma.reminderSent.count(),
  });

  await conn.end();
  await prisma.$disconnect();
  console.log('\nMigration completed successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
