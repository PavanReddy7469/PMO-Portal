import { test, expect, request as pwRequest, APIRequestContext } from '@playwright/test';
import { io, Socket } from 'socket.io-client';

// Regression coverage for the pre-deployment fixes:
// DA-02 (sockets end with the session), the user:leave bypass, removed project
// members losing the live feed, and subtask/comment validation (DA-10/16/17).

const BASE = 'http://localhost:5173';
const ORIGIN = { Origin: BASE };
const PASSWORD = 'Superbee@2026!';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const due = () => new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);

async function signIn(username: string, password = PASSWORD) {
  const ctx = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: ORIGIN });
  const res = await ctx.post('/api/auth/login', { data: { username, password } });
  expect(res.status(), `login ${username}`).toBe(200);
  const cookie = (await ctx.storageState()).cookies.find((c) => c.name === 'sb_session')!.value;
  return { ctx, cookie };
}

function openSocket(cookie: string) {
  const s: Socket & { events?: string[] } = io(BASE, {
    transports: ['websocket'],
    extraHeaders: { Cookie: `sb_session=${cookie}`, Origin: BASE },
    reconnection: false,
    forceNew: true,
  });
  s.events = [];
  s.onAny((ev) => s.events!.push(ev));
  return s;
}

async function connected(s: Socket) {
  await expect.poll(() => s.connected, { timeout: 5000 }).toBe(true);
}

async function mc01(ctx: APIRequestContext) {
  const projects = await (await ctx.get('/api/projects')).json();
  return projects.find((p: any) => p.code === 'MC01').id as number;
}

async function createTask(pm: APIRequestContext, projectId: number, title: string) {
  const r = await pm.post(`/api/projects/${projectId}/tasks`, { data: { title, dueDate: due() } });
  expect(r.status()).toBe(201);
  return r.json();
}

async function newProjectMember(admin: APIRequestContext, pm: APIRequestContext, projectId: number) {
  const username = `e2e_rt_${Date.now().toString(36)}`;
  const created = await admin.post('/api/users', {
    data: { username, email: `${username}@sb.test`, name: `E2E ${username}`, password: 'E2e-Initial-Pass-1' },
  });
  expect(created.status()).toBe(201);
  const { ctx } = await signIn(username, 'E2e-Initial-Pass-1');
  const changed = await ctx.post('/api/auth/change-password', {
    data: { currentPassword: 'E2e-Initial-Pass-1', newPassword: 'E2e-Changed-Pass-2' },
  });
  expect(changed.status()).toBeLessThan(300);
  const cookie = (await ctx.storageState()).cookies.find((c) => c.name === 'sb_session')!.value;
  const added = await pm.post(`/api/projects/${projectId}/members`, {
    data: { userId: (await created.json()).id, role: 'ENGINEER' },
  });
  expect(added.status()).toBeLessThan(300);
  return { id: (await created.json()).id as number, ctx, cookie };
}

test.describe('Pre-deployment fixes E2E', () => {
  test('F-01: an anonymous socket is disconnected and receives no project events', async () => {
    const pm = await signIn('pm_user');
    const pid = await mc01(pm.ctx);
    const s: Socket & { events?: string[] } = io(BASE, {
      transports: ['websocket'],
      extraHeaders: { Origin: BASE },
      reconnection: false,
      forceNew: true,
    });
    s.events = [];
    s.onAny((ev) => s.events!.push(ev));
    s.emit('project:join', { projectId: pid });
    await sleep(800);
    await createTask(pm.ctx, pid, `E2E anon ${Date.now()}`);
    await sleep(800);
    expect(s.connected).toBe(false);
    expect(s.events).toEqual([]);
    s.close();
  });

  test('DA-03 + DA-02: member gets live task events, and the socket closes on logout', async () => {
    const pm = await signIn('pm_user');
    const eng = await signIn('eng_user');
    const pid = await mc01(pm.ctx);
    const s = openSocket(eng.cookie);
    s.emit('project:join', { projectId: pid }); // sent immediately, like the web app
    await connected(s);
    await sleep(300);

    await createTask(pm.ctx, pid, `E2E live ${Date.now()}`);
    await expect.poll(() => s.events!.filter((e) => e === 'task:created').length).toBe(1);

    expect((await eng.ctx.post('/api/auth/logout')).status()).toBe(200);
    await expect.poll(() => s.connected, { timeout: 5000 }).toBe(false);
    await createTask(pm.ctx, pid, `E2E after logout ${Date.now()}`);
    await sleep(800);
    expect(s.events!.filter((e) => e === 'task:created').length).toBe(1);
    s.close();
  });

  test('DA-02: emitting user:leave does not keep a socket alive after logout', async () => {
    const pm = await signIn('pm_user');
    const tl = await signIn('tl_user');
    const pid = await mc01(pm.ctx);
    const s = openSocket(tl.cookie);
    await connected(s);
    s.emit('project:join', { projectId: pid });
    s.emit('user:leave');
    await sleep(400);
    expect((await tl.ctx.post('/api/auth/logout')).status()).toBe(200);
    await expect.poll(() => s.connected, { timeout: 5000 }).toBe(false);
    s.close();
  });

  test('DA-02: admin deactivation ends the user socket', async () => {
    const admin = await signIn('sudheep');
    const pm = await signIn('pm_user');
    const pid = await mc01(pm.ctx);
    const member = await newProjectMember(admin.ctx, pm.ctx, pid);
    const s = openSocket(member.cookie);
    await connected(s);
    const r = await admin.ctx.patch(`/api/users/${member.id}`, { data: { isActive: false } });
    expect(r.status()).toBe(200);
    await expect.poll(() => s.connected, { timeout: 5000 }).toBe(false);
    s.close();
  });

  test('Removed project member stops receiving that project\'s live events', async () => {
    const admin = await signIn('sudheep');
    const pm = await signIn('pm_user');
    const pid = await mc01(pm.ctx);
    const member = await newProjectMember(admin.ctx, pm.ctx, pid);
    const s = openSocket(member.cookie);
    await connected(s);
    s.emit('project:join', { projectId: pid });
    await sleep(400);

    await createTask(pm.ctx, pid, `E2E before removal ${Date.now()}`);
    await expect.poll(() => s.events!.filter((e) => e === 'task:created').length).toBe(1);

    const removed = await pm.ctx.delete(`/api/projects/${pid}/members/${member.id}`);
    expect(removed.status()).toBe(200);
    await createTask(pm.ctx, pid, `E2E after removal ${Date.now()}`);
    await sleep(800);
    expect(s.events!.filter((e) => e === 'task:created').length).toBe(1);
    s.close();
  });

  test('DA-10/16/17 on subtasks and comments: bad dates, non-member assignee and oversized text are rejected', async () => {
    const admin = await signIn('sudheep');
    const pm = await signIn('pm_user');
    const pid = await mc01(pm.ctx);
    const task = await createTask(pm.ctx, pid, `E2E subtask rules ${Date.now()}`);
    const users = await (await admin.ctx.get('/api/users')).json();
    const nonMember = users.find((u: any) => u.username === 'admin2').id;
    const later = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);

    const badDates = await pm.ctx.post(`/api/tasks/${task.id}/subtasks`, {
      data: { title: 'bad dates', startDate: later, dueDate: due() },
    });
    expect(badDates.status()).toBe(400);
    const badAssignee = await pm.ctx.post(`/api/tasks/${task.id}/subtasks`, {
      data: { title: 'outsider', assigneeId: nonMember },
    });
    expect(badAssignee.status()).toBe(400);
    const hugeTitle = await pm.ctx.post(`/api/tasks/${task.id}/subtasks`, {
      data: { title: 'y'.repeat(600) },
    });
    expect(hugeTitle.status()).toBe(400);
    const hugeComment = await pm.ctx.post(`/api/tasks/${task.id}/comments`, {
      data: { content: 'z'.repeat(20_001) },
    });
    expect(hugeComment.status()).toBe(400);

    const ok = await pm.ctx.post(`/api/tasks/${task.id}/subtasks`, {
      data: { title: 'valid subtask', startDate: due(), dueDate: later },
    });
    expect(ok.status()).toBe(201);
  });
});
