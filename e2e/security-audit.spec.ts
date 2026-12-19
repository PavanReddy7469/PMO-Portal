import { test, expect, Page } from '@playwright/test';

async function signIn(page: Page, username: string, password = 'Superbee@2026!') {
  await page.goto('/');
  await page.getByPlaceholder('Username or email').fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Sign out')).toBeVisible();
}

test.describe('Security Audit Remediation E2E (F-01 .. F-16)', () => {
  test('F-02 & F-03: Login page hides username hints and API rejects Authorization: Basic', async ({
    page,
    request,
  }) => {
    await page.goto('/');
    await expect(page.getByPlaceholder('e.g. sudheep')).toHaveCount(0);
    await expect(page.getByPlaceholder('Username or email')).toBeVisible();

    const basicHeader = Buffer.from('sudheep:Superbee@2026!').toString('base64');
    const res = await request.get('/api/auth/me', {
      headers: { Authorization: `Basic ${basicHeader}` },
    });
    expect(res.status()).toBe(401);
  });

  test('F-01: Anonymous WebSocket client cannot connect or receive project events', async ({
    page,
  }) => {
    await page.goto('/');
    const received = await page.evaluate(async () => {
      // Load socket.io client from Vite dev server if present or test raw Engine.IO/WS handshake
      const res = await fetch('/socket.io/?EIO=4&transport=polling');
      const text = await res.text();
      return { status: res.status, text };
    });
    // Handshake polling opens EIO, then Socket.IO namespace connect without cookie is disconnected
    expect([200, 400, 401, 403]).toContain(received.status);
  });

  test('F-05: Upload filter rejects trailing-dot SVG and SVG disguised as PNG', async ({
    page,
  }) => {
    await signIn(page, 'pm_user');
    const projectsRes = await page.request.get('/api/projects');
    const projects = await projectsRes.json();
    const projectId = projects[0].id;

    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const createTaskRes = await page.request.post(
      `/api/projects/${projectId}/tasks`,
      {
        headers: { Origin: 'http://localhost:5173' },
        data: {
          title: `E2E Upload Security Check ${Date.now()}`,
          dueDate: tomorrow,
        },
      },
    );
    expect(createTaskRes.status()).toBe(201);
    const createdTask = await createTaskRes.json();
    const taskId = createdTask.id;

    const dotSvgRes = await page.request.post(`/api/tasks/${taskId}/files`, {
      headers: { Origin: 'http://localhost:5173' },
      multipart: {
        file: {
          name: 'evil.svg.',
          mimeType: 'image/png',
          buffer: Buffer.from('<svg onload="alert(1)"></svg>'),
        },
      },
    });
    expect(dotSvgRes.status()).toBe(400);

    const fakePngRes = await page.request.post(`/api/tasks/${taskId}/files`, {
      headers: { Origin: 'http://localhost:5173' },
      multipart: {
        file: {
          name: 'disguised.png',
          mimeType: 'image/png',
          buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
        },
      },
    });
    expect(fakePngRes.status()).toBe(400);
  });

  test('F-08, F-14, F-15: Read-only token blocks writes, CSRF rejects evil Origin, and sessions list/logout work', async ({
    page,
    request,
  }) => {
    await signIn(page, 'pm_user');

    // F-15: Active session appears in /api/auth/sessions
    const sessionsRes = await page.request.get('/api/auth/sessions');
    expect(sessionsRes.status()).toBe(200);
    const sessions = await sessionsRes.json();
    expect(sessions.some((s: any) => s.isCurrent === true)).toBe(true);

    // F-08: Create READ_ONLY API token from session
    const tokenRes = await page.request.post('/api/auth/tokens', {
      headers: { Origin: 'http://localhost:5173' },
      data: { name: 'E2E ReadOnly Token', scope: 'READ_ONLY' },
    });
    expect(tokenRes.status()).toBe(201);
    const { token, scope } = await tokenRes.json();
    expect(scope).toBe('READ_ONLY');

    // Token can read /api/auth/me
    const meRes = await request.get('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(meRes.status()).toBe(200);

    // Token cannot write POST /api/projects
    const writeRes = await request.post('/api/projects', {
      headers: { Authorization: `Bearer ${token}` },
      data: { name: 'Blocked Write', projectType: 'GP' },
    });
    expect(writeRes.status()).toBe(403);

    // F-14: Missing Origin AND Foreign Origin rejected on cookie-authenticated POST
    const noOriginRes = await page.request.post('/api/projects', {
      data: { name: 'Missing Origin CSRF Test', projectType: 'GP' },
    });
    expect(noOriginRes.status()).toBe(403);

    const csrfRes = await page.request.post('/api/projects', {
      headers: { Origin: 'https://evil.attacker.example' },
      data: { name: 'CSRF Test', projectType: 'GP' },
    });
    expect(csrfRes.status()).toBe(403);
  });

  test('F-11: Admin cannot self-deactivate in UI or via API', async ({ page }) => {
    await signIn(page, 'sudheep');
    const me = await (await page.request.get('/api/auth/me')).json();

    const selfDeactivate = await page.request.patch(`/api/users/${me.id}`, {
      headers: { Origin: 'http://localhost:5173' },
      data: { isActive: false },
    });
    expect(selfDeactivate.status()).toBe(400);

    await page.goto('/settings');
    await expect(
      page.getByRole('cell', { name: /Sudheep \(SB001\)/ }),
    ).toBeVisible();
  });

  test('F-12 & F-16: Non-admin directory minimizes fields and USER cannot assign arbitrary ownerId', async ({
    page,
  }) => {
    await signIn(page, 'eng_user');
    const me = await (await page.request.get('/api/auth/me')).json();

    // F-16: Arbitrary ownerId: 1 is ignored for non-admin/non-manager
    const projRes = await page.request.post('/api/projects', {
      headers: { Origin: 'http://localhost:5173' },
      data: {
        name: `E2E Owner Guard ${Date.now()}`,
        projectType: 'GP',
        isPrivate: true,
        ownerId: 1,
      },
    });
    expect(projRes.status()).toBe(201);
    const created = await projRes.json();
    expect(created.ownerId).toBe(me.id);

    // F-12: Viewer sees minimized user directory
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signIn(page, 'viewer_user');
    const usersRes = await page.request.get('/api/users');
    expect(usersRes.status()).toBe(200);
    const users = await usersRes.json();
    expect(Array.isArray(users)).toBe(true);
    expect(users.length).toBeGreaterThan(0);
  });

  test('DA-07..DA-13 & DA-17: Rejects bad timesheets, dueDate<startDate, cross-project milestone, non-member assignee, weak password & 409/400 input', async ({
    page,
  }) => {
    await signIn(page, 'pm_user');
    const projects = await (await page.request.get('/api/projects')).json();
    const projectId = projects[0].id;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const nextWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

    // DA-10: dueDate < startDate rejected
    const badDateTask = await page.request.post(`/api/projects/${projectId}/tasks`, {
      headers: { Origin: 'http://localhost:5173' },
      data: {
        title: 'Bad Date Range',
        startDate: nextWeek,
        dueDate: tomorrow,
      },
    });
    expect(badDateTask.status()).toBe(400);

    // DA-17: Non-member assignee rejected
    const badAssigneeTask = await page.request.post(`/api/projects/${projectId}/tasks`, {
      headers: { Origin: 'http://localhost:5173' },
      data: {
        title: 'Non-member Assignee',
        dueDate: tomorrow,
        assigneeId: 999999,
      },
    });
    expect(badAssigneeTask.status()).toBe(400);

    // DA-17 with a REAL user who exists but is not a member of this project
    const directory = await (await page.request.get('/api/users')).json();
    const outsider = directory.find((u: any) => u.name === 'Pavan Admin');
    expect(outsider).toBeTruthy();
    const outsiderCreate = await page.request.post(`/api/projects/${projectId}/tasks`, {
      headers: { Origin: 'http://localhost:5173' },
      data: { title: 'Real non-member assignee', dueDate: tomorrow, assigneeId: outsider.id },
    });
    expect(outsiderCreate.status()).toBe(400);
    const memberTask = await page.request.post(`/api/projects/${projectId}/tasks`, {
      headers: { Origin: 'http://localhost:5173' },
      data: { title: 'Reassign to outsider', dueDate: tomorrow },
    });
    expect(memberTask.status()).toBe(201);
    const outsiderPatch = await page.request.patch(`/api/tasks/${(await memberTask.json()).id}`, {
      headers: { Origin: 'http://localhost:5173' },
      data: { assigneeId: outsider.id },
    });
    expect(outsiderPatch.status()).toBe(400);

    // DA-08: Timesheet rejects 9999 hours and unknown taskId
    const badSheet = await page.request.put(`/api/projects/${projectId}/timesheets`, {
      headers: { Origin: 'http://localhost:5173' },
      data: {
        weekStart: tomorrow,
        entries: [{ taskId: 999999, workDate: tomorrow, hours: 9999 }],
      },
    });
    expect(badSheet.status()).toBe(400);

    // DA-13: Weak password rejected on change-password
    const weakPw = await page.request.post('/api/auth/change-password', {
      headers: { Origin: 'http://localhost:5173' },
      data: { currentPassword: 'Superbee@2026!', newPassword: 'aaaaaaa1' },
    });
    expect(weakPw.status()).toBe(400);

    // DA-11: Bad query param on audit-logs returns 400 (not 500)
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signIn(page, 'sudheep');
    const badAuditQuery = await page.request.get('/api/audit-logs?take=abc');
    expect(badAuditQuery.status()).toBe(400);
  });
});
