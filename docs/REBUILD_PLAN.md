# SUPERBEE PROJECTS & TASKS v2 — Rebuild Plan

Dec 15, 2026 @Superbee Aeronautics

## Summary

We will rebuild SUPERBEE PROJECTS & TASKS as our own application. It keeps the same workflow and business rules as today's customised Kanboard, but is written from scratch on a modern stack, with AI-assisted development. The specification is the existing SRS: every screen, rule (BR-01 to BR-44) and role in it is the target behaviour.

Kanboard, [Plane](https://plane.so/open-source) and [Kaneo](https://github.com/usekaneo/kaneo) are references for ideas and UI only. Kanboard and Kaneo are MIT-licensed, so their code may be reused with their copyright notice kept. Plane is AGPL-3.0, so none of its code is copied.

**The 3–4 day build is realistic for a working first version, if scope is held firm.** AI tools write code quickly. What it cannot shorten is checking that the code behaves exactly like the SRS. So the plan builds rules and their automated tests together, every day. Building is 4 days. Moving real data and switching users over is a separate go-live track afterwards, about one week of a pilot team using v2 alongside the old system.

## Old vs new

The workflow stays the same; what changes is that every rule is built into the application instead of added on top of someone else's.

| Area | Old (today) | New (v2) |
| --- | --- | --- |
| Base | Kanboard 1.2.50 fork, upstream in maintenance mode | Own codebase, built for our workflow |
| Where our rules live | TaskManager plugin replacing 23 Kanboard models, plus one edit in Kanboard's own files | Core of the app: one service per rule, shared by screens, API and jobs |
| Language | PHP 8.4 back end, server-rendered pages with jQuery | TypeScript front end and back end |
| Front end | Kanboard templates, some copied and edited | React app, components designed for our screens |
| Back end | Kanboard routing and controllers | NestJS API with role guards on every route |
| Database | MySQL 8 (`superbee_ims`), 53 Kanboard tables plus 8 plugin tables | PostgreSQL, schema designed around projects, tasks, reports and timesheets |
| Roles | Kanboard roles plus custom Team Lead and Engineer; role checks spread across files | Admin, Project Manager, Team Lead, Engineer, Member, Viewer in one permission table |
| Scheduled email | Server cron in UTC calling CLI commands; IST times converted by hand | Job queue with times set in Asia/Kolkata; no conversion |
| Email | Postfix relay to Gmail | SMTP from the app, provider set in config |
| Files | `data/` folder protected by `.htaccess` | Private storage served only through permission-checked links |
| Security rules | Depend on Apache `.htaccess` files | Enforced in the app; same on any web server |
| Automated tests | 117 checks covering the security fixes only | A test for each business rule, run before every deploy |
| Upgrades | Each Kanboard release must be merged into the fork | None from upstream; only our own releases |
| Deploy | Manual GitHub Action, `git fetch` on the server | Docker images; the same build runs on staging and production |
| UI | Superbee theme over Kanboard screens | Same brand (navy `#1d153d`, amber `#ffbf01`, Plus Jakarta Sans), designed screens, works on phones |

## What the rebuild resolves

Each cause of past bugs, and each issue still open on the old system, has a direct answer in v2.

| Problem today | Why it happened | How v2 resolves it |
| --- | --- | --- |
| Rules worked on one screen but not another path (board drag, API, automatic actions) | Kanboard has many ways to change a task; each rule had to be added to each one | Every change to a task goes through one service, so each rule is written once and holds everywhere |
| Fixes broke other features | No automated tests for everyday features | A test for each business rule from day 1; deploy blocked if any fails |
| Role-specific bugs found late | Mostly tested as admin | Seeded test users for every role; tests run each rule as each role |
| Layout glitches (e.g. subtask dialog) | Copied and edited Kanboard screens drifted from Kanboard's styles and scripts | One component library; every screen built from it |
| Digest and reminder times off by 5½ hours | Server cron runs in UTC; cron time zone not honoured on the server | Jobs scheduled in Asia/Kolkata inside the app |
| Exposed `.git`, `data/` and dumps if `.htaccess` is ignored | Protection depends on Apache config | App serves only its own routes; files only through checked links |
| Kanboard upgrades needed by hand (1.2.53 still waiting) | Fork of upstream code | No upstream to merge |
| Only one admin account | Installer admin renamed, no second admin made | Setup requires two admins; admin actions logged |
| No backups scheduled | Never set up on the old server | Daily database and file backup job, with a restore test before go-live |
| Deploy can leave wrong file ownership | Server `git fetch` writes as the deploy user | Docker image: nothing is written into the code folder |
| Healthcheck not monitored | Endpoint exists, nothing watches it | Uptime check on `/health` that alerts by email |
| Shared passwords in use | Accounts set up with one password | Forced change on first login (kept), plus minimum password rules and login rate limits |
| Behaviour was not written down | Rules were decided while building | The SRS is the spec; each rule has a test named after its BR number |

## Scope

Version 1 carries over every feature in use today. A few are improved, and anything not used today waits for a later release.

### Carried over (must work on go-live day)

| Module | What it covers | Key rules |
| --- | --- | --- |
| Sign-in and accounts | Login, forced password change on first login, employee ID, activate or deactivate users | Admin resetting a password forces a change; self-change does not |
| Roles | Admin, Manager and User at app level; Project Manager, Team Lead, Engineer, Member, Viewer per project | Engineers cannot create, delete or reassign tasks; Viewers change nothing; unknown roles get no access |
| Projects | Types MC, FW, HI; codes such as MC01 assigned automatically; owner becomes Project Manager | Code is type plus two digits, up to 99 per type |
| Members | Add, remove and change project roles | Project Manager and Team Lead only |
| Tasks | Title, description, owner, dates, priority P1–P10 (default P5), colour | No past dates; clearing a date is allowed |
| Comments and task history | Comments on tasks; a history of every change to a task (who, what, when) | Visible to everyone who can see the task; history cannot be edited |
| Milestones and task lists | Group tasks; removing one unfiles its tasks and deletes nothing | A task list wins over a milestone; both must be in the same project |
| Subtasks | Title, description, start and due dates, status, assignee | Same date rule as tasks |
| Dependencies | FS, SS, FF, SF with lag (negative allowed) | No self links, duplicates, cross-project links or cycles |
| Board | Columns Open, Work in Progress, In Review, Done; drag and drop | Only the assignee or a manager may move a task; Viewers never |
| Completion reports | Link, file or note; pending, approved or rejected | Submitting moves the task to In Review; approving closes it; rejecting sends it back to Work in Progress |
| Close gate (BR-17) | Closing a task | Refused until a completion report is approved; reopening is never blocked |
| Priority shift | After a close | The closed task drops to P0; open tasks ranked below it move up by one |
| Timesheets | Weekly hours per task; draft, submitted, approved, rejected | Submitted and approved weeks are locked; managers approve |
| Reminders | Start, due in 3 days, due today, project end | Sent once each; active tasks and users only |
| Digests | Email summary at 09:15 and 16:15 IST, Monday to Saturday | Per-user setting: every email or digest only |
| Automatic actions | Priority escalation; flag overdue tasks after N days with a colour | Priority never moves past the top |
| Views | All Open, All Closed, All Tasks, Overdue, My Tasks; list, Gantt and board modes; group by status, owner, priority or task list | Same permissions as the task itself |
| Task Tree, Calendar, Search | Hierarchy of milestones, lists, tasks and subtasks; calendar of due dates; global search | Results limited to projects the user belongs to |
| Dashboards and reports | Home workspace, project dashboard, reports and analytics | Counts match the views |
| File uploads | Attachments and report files | Allowlist of file types; SVG and scripts refused |
| Administration | People & Roles, Settings | Admins only |
| API | Token-based API for scripts | Same rules and roles as the screens |

### Improved in v2

- Board updates live for everyone viewing it, without refreshing.
- Works on phones and tablets.
- Audit log of who approved, rejected, closed or changed roles.
- Backups, uptime alerts and two admin accounts from day one.

### Not in version 1

Chat, wiki pages, AI features, mobile apps, SSO sign-in and integrations with GitHub or Slack. Kanboard features nobody uses today are also left out; the list is confirmed on day 0.

## Tech stack

One language end to end, and only widely used, well-documented tools. That matters twice here: the team can maintain it, and AI tools write far more reliable code for mainstream libraries than for niche ones.

| Layer | Choice | Why |
| --- | --- | --- |
| Language | TypeScript, front end and back end | One language; types catch mistakes before they run |
| Front end | React + Vite, React Router, TanStack Query | Standard, fast, huge ecosystem |
| UI components | Tailwind CSS + shadcn/ui, themed with the Superbee brand | One component library, so screens cannot drift apart |
| Board drag and drop | dnd-kit | Accessible, works on touch screens |
| Gantt and calendar | Frappe Gantt (MIT), FullCalendar standard (MIT) | Open licences, cover today's views |
| Back end | NestJS | Modules, role guards and validation built in; a structure that AI tools follow consistently |
| Database | PostgreSQL 16 with Prisma | Versioned migrations; schema in one readable file |
| Scheduled jobs | BullMQ on Redis, times in Asia/Kolkata | Reminders and digests run at IST times with no conversion |
| Email | Nodemailer over SMTP | Any provider, set in config |
| Sign-in | Session cookies, argon2 password hashing, login rate limit; API tokens for scripts | Same rules for screens and API |
| Files | Private storage volume (S3-compatible later if needed), served through permission-checked links | No folder is ever exposed by the web server |
| Live board | Socket.IO through NestJS | Board updates for everyone without refresh |
| Tests | Vitest for rules, Supertest for the API, Playwright for key screens | One test per business rule, run on every change |
| Hosting | Docker Compose: app, PostgreSQL, Redis, Caddy (automatic HTTPS) | The same build runs on staging and production |
| CI | GitHub Actions: tests, then image build; deploy only if all tests pass | A failing rule blocks the release |

## Timeline

Four build days, preceded by half a day of preparation and followed by a go-live track. Each day ends with its tests green and the work merged; a day is not done until its "done when" check passes.

### Build (days 0–4)

| Day | Build | Output | Done when |
| --- | --- | --- | --- |
| Day 0 (half day) | Confirm the scope list; create the repo; put the SRS and BR list in `docs/`; write the coding rules for the AI tool; set up CI | Empty app that builds and runs its (empty) tests in CI | CI is green on the first commit |
| Day 1 | Database schema; sign-in, forced password change, users and employee ID; roles and the one permission table; projects with types and codes; members; seed one test user per role | Log in as any role; create projects; manage members | Role and project-code tests pass for all six roles |
| Day 2 | Tasks, subtasks, milestones, task lists, dependencies; no-backdating rule; the single task service every change goes through; board with drag and drop | Full task editing and a working board | Date, grouping, dependency and board-move tests pass, run as each role |
| Day 3 | Completion reports, close gate, approve and reject; priority shift; automatic actions; timesheets; file uploads; reminders and digests jobs; email | The whole workflow from Open to Closed | BR-17 and priority tests pass through the screens and the API; a digest arrives at the set IST time on a test clock |
| Day 4 | Views and grids, Gantt, calendar, Task Tree, search, dashboards and reports; administration; API tokens; audit log; Docker deploy to staging | Feature-complete v2 on staging | Every BR test green; walkthrough done as each role on staging |

### Go-live (about one week after the build)

| When | Step | Done when |
| --- | --- | --- |
| Days 5–6 | Write and dry-run the data migration from `superbee_ims` into staging | Row counts match for every table; ten tasks spot-checked by hand |
| Days 7–11 | Pilot team uses v2 alongside the old system; fix what they find | No open must-fix issues |
| Day 12 | Cutover: old system set read-only, final migration, switch the address | Acceptance checklist passed on production |
| +30 days | Keep the old server, read-only, as a fallback | Then archive and shut it down |

## How to build with AI tools safely

AI tools make the four days possible; these habits keep the speed from turning into the same bugs as last time.

1. **Give it the spec, not a summary.** Keep the SRS and the BR list in `docs/` and reference them in the workspace rules, so every task starts from the same rules.
2. **One module per task, named by BR numbers.** For example: "Build completion reports. Rules BR-17 to BR-21. Write a test for each rule in the same change." A task without its tests is not finished.
3. **Read the plan before it codes.** Check the AI tool's plan against the SRS; correct it there, where a fix is cheap.
4. **Run the tests yourself.** Do not accept "done" from the AI tool; CI must be green, and the day's "done when" check must pass.
5. **Test as every role.** Ask it to run each rule as Admin, Project Manager, Team Lead, Engineer, Member and Viewer, using the seeded users.
6. **Commit small.** One branch per day, a pull request per module, merged only on green CI. Anything can be rolled back.
7. **Keep secrets and real data away from it.** No production database, passwords or keys in prompts; settings live in a `.env` file that is never committed. Build against seeded test data only.
8. **Watch for silent shortcuts.** AI tools sometimes weaken a test to make it pass, or mark work done that is half built. Review the diff of every test file.

## Data migration and go-live

A one-way script reads the old MySQL database (`superbee_ims`) and the `data/` files, and writes into v2. It is run many times on staging before it is run once for real.

| Old data | Moves to | Note |
| --- | --- | --- |
| Users | Users | Keep usernames, emails and employee IDs. Kanboard's bcrypt password hashes can be carried over and checked as they are, with the forced change on first login kept |
| Projects and members | Projects and memberships | Codes (MC01, FW02…) and types kept; custom roles map one to one |
| Tasks and board columns | Tasks with a status | Open, Work in Progress, In Review and Done become statuses; priority, dates, colour, milestone and task list kept |
| Subtasks, dependencies | Subtasks, dependencies | Lags and types kept |
| Completion reports | Completion reports | Status, reviewer and file links kept |
| Attachments | Private storage | Files copied from `data/files`, linked to the same tasks |
| Timesheets | Timesheets | Locked weeks stay locked |
| Comments | Comments | Kept as written, with author and time; task history carried over as read-only records |
| Reminders already sent | Reminder log | So nobody gets a repeat on day one |

**Cutover steps**

1. Dry run on staging; compare row counts per table and check ten tasks by hand.
2. Announce a short freeze; set the old system read-only.
3. Take a backup of the old database and files.
4. Run the final migration; repeat the count check.
5. Point the address at v2; run the acceptance checklist on production.
6. Keep the old server read-only for 30 days as a fallback, then archive it.

## Acceptance checklist

v2 replaces the old system only when every item is ticked on production.

- [ ] Every business-rule test (BR-01 to BR-44) passes in CI.
- [ ] Walkthrough done signed in as each role: Admin, Project Manager, Team Lead, Engineer, Member, Viewer.
- [ ] Closing a task with no approved report is refused, on screen and through the API.
- [ ] Approving a report closes the task and moves the open tasks below it up one priority.
- [ ] A past date is refused on tasks and subtasks; clearing a date works.
- [ ] An Engineer cannot create, delete or reassign tasks; a Viewer cannot change anything.
- [ ] A PNG upload works; an SVG upload is refused.
- [ ] A digest arrives at 09:15 and 16:15 IST; each reminder is sent once.
- [ ] Migration row counts match the old system; ten tasks checked by hand.
- [ ] A backup has been restored successfully on a spare machine.
- [ ] The uptime alert has fired once in a test.
- [ ] Two admin accounts exist; every user has set their own password.
- [ ] The old system is read-only and kept for 30 days.

## Risks and decisions needed

| Risk | What could happen | How the plan handles it |
| --- | --- | --- |
| Speed over checking | Code is written fast but behaves slightly differently from today | Tests per business rule written with each module; nothing merges on red |
| Scope creep | New ideas push the build past 4 days | Scope frozen on day 0; new ideas go to a v2.1 list |
| A feature is missed | Something used today is not in the scope list (for example Gantt or analytics) | Day 0 walk through every screen of the old app with the PMO team |
| Migration surprises | Old data breaks a new rule (past dates, tasks closed without a report) | Old records are imported as they are; the rules apply only to new changes |
| One person knows the code | Hard to maintain later | The SRS, the BR tests and this plan travel with the code; Ram and the technical team review every pull request |
| Old system left behind | The current server still needs its security updates during the build | Deploy Kanboard 1.2.53 now; it stays in service until cutover |

**Decisions made**

| Decision | Answer |
| --- | --- |
| Who builds | Pavan, with AI-assisted development |
| Server and who manages it | Ram or another member of the technical team |
| Code review | Pavan, Ram and technical team members; every pull request reviewed before it merges |
| Email provider | Same as today (Gmail SMTP) |
| Comments and task history | In version 1 |
| Pilot team | Pavan and the testing team (technical team) |

**Still open:** the exact server, the go-live date, and whether Gantt and analytics are needed in version 1 (confirmed on day 0).
