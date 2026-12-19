import { test, expect, Page } from '@playwright/test';

async function signIn(page: Page, username: string, password = 'Superbee@2026!') {
  await page.goto('/');
  await page.getByPlaceholder('Username or email').fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Sign out')).toBeVisible();
}

test.describe('SUPERBEE PMO v2 — Acceptance Checklist E2E', () => {
  test('Walkthrough: all 6 seeded roles can sign in', async ({ page }) => {
    const roles = [
      'sudheep',
      'pm_user',
      'tl_user',
      'eng_user',
      'member_user',
      'viewer_user',
    ];

    for (const username of roles) {
      await signIn(page, username);
      await expect(page.getByRole('link', { name: 'Projects', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    }
  });

  test('BR-17, BR-21, BR-22, BR-05, BR-40: Task creation, close gate, report approval, past date refusal, and SVG vs PNG upload', async ({
    page,
  }) => {
    await signIn(page, 'pm_user');
    await page.getByRole('link', { name: 'Projects', exact: true }).click();
    await page.getByRole('link', { name: 'MultiCopter Alpha' }).click();

    // Create a new task
    await page.getByRole('button', { name: 'New Task' }).click();
    const taskTitle = `E2E Acceptance Task ${Date.now()}`;
    await page.locator('form input[required]').first().fill(taskTitle);

    // BR-05: Attempt past date
    await page.locator('form input[type="date"]').nth(1).fill('2020-01-01');
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByText(/Backdating is not allowed/i)).toBeVisible();

    // Clear past date and submit
    await page.locator('form input[type="date"]').nth(1).fill('');
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByText(taskTitle)).toBeVisible();

    // Open Task Drawer
    await page.getByText(taskTitle).click();

    // BR-17: Closing without approved report is refused
    await page.getByRole('button', { name: 'DONE' }).click();
    await expect(
      page.getByText(/This task needs an approved deliverable before it can be closed/i),
    ).toBeVisible();

    // BR-40: Upload SVG (refused) and PNG (accepted)
    await page.getByRole('button', { name: /Documents/ }).click();
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'bad.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg></svg>'),
    });
    await expect(page.getByText(/refused for security reasons/i)).toBeVisible();

    await fileInput.setInputFiles({
      name: 'good.png',
      mimeType: 'image/png',
      buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    });
    await expect(page.getByText('good.png')).toBeVisible();

    // BR-21 & BR-22: Submit completion report as pm_user, then approve as a different reviewer (sudheep, DA-07)
    await page.getByRole('button', { name: /Reports \(/ }).click();
    await page.getByPlaceholder('Report title *').fill('E2E Verification Report');
    await page.getByPlaceholder('Written summary (optional if link/file provided)').fill('Verified in E2E');
    await page.getByRole('button', { name: 'Submit for Review' }).click();
    await expect(page.getByText('PENDING')).toBeVisible();

    const projectPath = new URL(page.url()).pathname;
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signIn(page, 'sudheep');
    await page.goto(projectPath);
    await page.getByText(taskTitle).first().click();
    await page.getByRole('button', { name: /Reports \(/ }).click();
    await expect(page.getByRole('button', { name: 'Approve & Close Task' })).toBeVisible();
    await page.getByRole('button', { name: 'Approve & Close Task' }).click();
    await expect(page.getByText('APPROVED')).toBeVisible();
  });

  test('Engineer cannot create tasks and Viewer cannot change status via API', async ({
    page,
  }) => {
    await signIn(page, 'eng_user');
    const createRes = await page.request.post('http://localhost:5173/api/projects/1/tasks', {
      data: { title: 'Should Fail' },
    });
    expect(createRes.status()).toBe(403);
    await page.getByRole('button', { name: 'Sign out' }).click();

    await signIn(page, 'viewer_user');
    const moveRes = await page.request.post('http://localhost:5173/api/tasks/1/status', {
      data: { status: 'WORK_IN_PROGRESS' },
    });
    expect(moveRes.status()).toBe(403);
  });

  test('Zoho-style Filter Drawer opens, filters by Status, and resets', async ({
    page,
  }) => {
    await signIn(page, 'pm_user');
    await page.getByRole('link', { name: 'Projects', exact: true }).click();
    await page.getByRole('link', { name: 'MultiCopter Alpha' }).click();

    await page.getByRole('button', { name: /^Filter/ }).click();
    await expect(page.getByPlaceholder('Filter Search')).toBeVisible();
    await page.getByRole('button', { name: 'Status' }).click();
    await page.locator('label', { hasText: 'Done' }).locator('input[type="checkbox"]').check();
    await page.getByRole('button', { name: 'Find' }).click();
    await expect(page.getByRole('button', { name: 'Filter (1)' })).toBeVisible();

    await page.getByRole('button', { name: 'Filter (1)' }).click();
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeVisible();
  });

  test('Calendar, Gantt, Reports, People & Roles, and Viewer UI gating work cleanly', async ({
    page,
  }) => {
    await signIn(page, 'pm_user');

    // Calendar
    await page.getByRole('link', { name: 'Calendar', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Today' })).toBeVisible();

    // People & Roles
    await page.getByRole('link', { name: 'People & Roles', exact: true }).click();
    await expect(page.getByText('Project Manager').first()).toBeVisible();
    await expect(page.getByText('Team Lead').first()).toBeVisible();

    // Gantt & Reports inside MultiCopter Alpha
    await page.getByRole('link', { name: 'Projects', exact: true }).click();
    await page.getByRole('link', { name: 'MultiCopter Alpha' }).click();
    await page.getByRole('button', { name: 'Gantt', exact: true }).click();
    await expect(page.getByText('SCALE:')).toBeVisible();

    await page.getByRole('button', { name: 'Reports', exact: true }).click();
    await expect(page.getByText(/Completion Reports/)).toBeVisible();

    // Viewer cannot see + New Task or Settings tab
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signIn(page, 'viewer_user');
    await page.getByRole('link', { name: 'Projects', exact: true }).click();
    await page.getByRole('link', { name: 'MultiCopter Alpha' }).click();
    await expect(page.getByRole('button', { name: /New Task/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(0);
  });

  test('Command Palette (Ctrl+K), @mention dropdown positioning, and Subtask edit fields work cleanly', async ({
    page,
  }) => {
    await signIn(page, 'pm_user');

    // Command Palette (Ctrl+K)
    await page.keyboard.press('Control+k');
    await expect(
      page.getByPlaceholder('Type a task code, title, project, or page...'),
    ).toBeVisible();
    await page.keyboard.press('Escape');

    // Create a fresh open task in the first project -> Subtasks edit & Comments @mention dropdown
    const projects = await (await page.request.get('/api/projects')).json();
    const projectId = projects[0].id;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const createdTask = await (
      await page.request.post(`/api/projects/${projectId}/tasks`, {
        headers: { Origin: 'http://localhost:5173' },
        data: {
          title: `E2E Subtask & Mention ${Date.now()}`,
          dueDate: tomorrow,
        },
      })
    ).json();
    await page.goto(`/projects/${projectId}?task=${createdTask.id}`);
    await page.getByRole('button', { name: /^Subtasks/ }).click();
    if ((await page.getByTitle('Edit subtask').count()) === 0) {
      await page.getByPlaceholder('Add a subtask...').fill('E2E Subtask');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
    }
    await page.getByTitle('Edit subtask').first().click();
    await expect(page.getByRole('button', { name: 'Save Subtask' })).toBeVisible();

    await page.getByRole('button', { name: /^Comments/ }).click();
    const commentInput = page.getByPlaceholder(/Write a comment/);
    await commentInput.fill('@');
    const suggestionBtn = page.getByRole('button', { name: /@Sudheep|@Priya/ }).first();
    await expect(suggestionBtn).toBeVisible();
    const inputBox = await commentInput.boundingBox();
    const dropdownBox = await suggestionBtn.boundingBox();
    expect(inputBox && dropdownBox && dropdownBox.y > inputBox.y).toBeTruthy();
  });
});
