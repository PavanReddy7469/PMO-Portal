# SUPERBEE PROJECTS & TASKS — Software Requirements Specification

Dec 15, 2026 · @Superbee Aeronautics

## 1. Introduction

This document specifies SUPERBEE PROJECTS & TASKS as it is built and deployed on 15 December 2026: what it does, who may do what, every rule the code enforces, and how it is run. It was written by reading the source, not from memory or plans, so where the code and an older document disagree, this document follows the code.

**Scope.** The application at `https://inventory.superbeeaeronautics.com/kanboard/`, its five plugins, its database, its scheduled jobs and its deploy pipeline. The live code is merge commit `1961863` on `master`. The Kanboard 1.2.53 core upgrade on branch `audit/core-1.2.53` is described where it changes behaviour, and marked as not yet deployed.

**Audience.** The PMO manager approving the system, developers changing it, and whoever builds the replacement server.

**Conventions.** "Enforced" means the server refuses the action whatever the screen shows, including over the API. "Offered" means only that a screen shows the control. Rule numbers (BR-nn) refer to section 8. File paths are relative to the repository root.

### Terms

| Term | Meaning |
| --- | --- |
| Kanboard | The open-source (MIT) project management application this system is built on |
| Plugin | A folder under `plugins/` that adds to or overrides Kanboard without editing its core files |
| Application role | What a person may do across the whole system: Administrator, Manager or User |
| Project role | What a person may do inside one project: Project Manager, Team Lead, Engineer, Member or Viewer |
| Manager (in rules) | Anyone counted as management on a project: an Administrator, a Project Manager or a Team Lead |
| Milestone | Top level of the work hierarchy inside a project |
| Task list | A group of tasks, belonging to one milestone |
| Task code | A task's identifier, built from the project code, for example `MC01-003` |
| Priority | A task's position in its project's queue, shown as P1, P2 and so on |
| Completion report | Evidence an assignee submits to show a task is done: a link, a file or a written summary |
| Status | A task's board column, for example Work in Progress or In Review |
| Backdating | Setting a start, due or end date earlier than today |
| Digest | An optional email delivery method that batches notifications into two emails a day |
| Deploy key | An SSH key that lets the server read this one private repository and nothing else |

## 2. Product overview

SUPERBEE PROJECTS & TASKS is the project and task management system for SUPERBEE Aeronautics' PMO. It tracks aircraft development projects from milestone down to subtask, and holds people to one rule above all: **a task is not finished until someone has approved evidence that it is.** It is a fork of Kanboard 1.2.50 with a rebuilt, Zoho-inspired interface and about thirty features of its own, almost all of them in plugins.

**Who uses it.** Seven active accounts at the time of writing: one Administrator, and staff working in projects as Project Managers, Team Leads and Engineers.

**Where it runs.** On a single Ubuntu server on AWS EC2 in Mumbai (ap-south-1), behind Apache, at `/kanboard/` on the `inventory.superbeeaeronautics.com` domain, which it shares with two other company applications. A move to an organisation-owned server is planned.

**How it got here.** A one-week LAN pilot hosted from a laptop on SQLite; a migration to MySQL 8 (53 tables, every row reconciled); then the move to AWS with a GitHub-based deploy pipeline. A security audit on 8 December 2026 found eleven issues; nine fixes went live on 9 December and the last two are on a branch.

### What was built on top of Kanboard

- **Completion reports.** Assignees submit a link, a file or a summary; a manager approves or sends it back. A task cannot be closed until a report is approved, and the rule holds however the close is attempted.
- **A four-level hierarchy.** Project › Milestone › Task list › Task › Subtask, with a Task Tree view and an "Unassigned" group so nothing disappears.
- **Aircraft-typed projects and readable codes.** Every project is a MultiCopter (MC), FixedWing (FW) or HybridAircraft (HI) project with a code like `MC01`, and its tasks are numbered `MC01-001`, `MC01-002`.
- **A priority queue.** P1 to P10, unique per project. When P1 closes, P2 becomes P1 automatically.
- **SUPERBEE project roles.** Team Lead and Engineer, seeded onto every project, with the Engineer restricted to their own work.
- **Zoho-style grids.** All Projects and per-project Tasks grids with views, groupings, filters, inline status, owner and priority pills, drag-and-drop between task lists, and a slide-in task drawer.
- **Typed dependencies** (finish-to-start, start-to-start, finish-to-finish, start-to-finish) with lag, cycle refusal, Gantt arrows and optional automatic rescheduling.
- **Weekly timesheets** with submit, approve and CSV export.
- **A project dashboard** with KPIs, workload, status distribution, a 30-day trend and an attention list.
- **Subtasks with descriptions and start and due dates.**
- **A members panel** that adds people to a project in one step instead of four.
- **No backdating.** Nobody, administrators included, can move a date into the past.
- **Notifications that respect attention:** rewritten notification emails, daily reminders before work is due rather than after, and an optional twice-daily digest.
- **A forced password change** for anyone on a password they did not choose, applied to both the website and the API.
- **An application shell:** left navigation rail, top bar, design tokens and restyled stock pages.

## 3. Architecture

**Every way in passes through Kanboard, where the plugin rules are enforced.**

```mermaid
flowchart TB
  people["People<br/>browser, HTTPS"]
  scripts["Scripts<br/>JSON-RPC API"]
  cron["cron<br/>three runs a day"]
  github["GitHub<br/>private repo, Actions"]
  subgraph server["AWS EC2 server, Ubuntu 26.04"]
    apache["Apache 2.4<br/>.htaccess blocks .git, data/ and dumps"]
    cli["Command line<br/>reminders, digests"]
    checkout["Git checkout<br/>/var/www/kanboard-hr"]
    subgraph app["Kanboard application, PHP 8.4"]
      core["Kanboard core 1.2.50<br/>routing, sign-in, permissions, models"]
      tm["TaskManager<br/>business rules, grids, reports, jobs, digests"]
      sb["Superbee<br/>app shell, design tokens"]
      gantt["Gantt"]
      cal["Calendar"]
      ess["Essential<br/>base theme"]
    end
    mysql[("MySQL 8<br/>superbee_ims")]
    data[("data/ folder<br/>uploads and cache")]
    postfix["Postfix<br/>mail relay, loopback only"]
  end
  gmail["Gmail SMTP<br/>smtp.gmail.com:587, TLS"]
  people --> apache
  scripts --> apache
  cron --> cli
  github -- "deploy over SSH; fetch by deploy key" --> checkout
  apache --> app
  cli --> app
  checkout --> app
  app --> mysql
  app --> data
  app --> postfix
  postfix --> gmail
```

Plugins take the place of core models, so their rules hold on every path.

People and API scripts come in through Apache, scheduled jobs through Kanboard's command line, and code only through the deploy pipeline. All three reach the same models, and the plugins register their own versions of those models in Kanboard's place. That is why a rule written once in TaskManager, such as the completion gate or no backdating, holds for the website, the API, the automatic actions and the scheduled jobs alike.

## 4. Technology stack

A conventional PHP and MySQL application on one Linux server, with no build step at deploy time and no services beyond the web server, the database and the mail relay.

| Layer | Component | Version or detail |
| --- | --- | --- |
| Hosting | AWS EC2, Mumbai (ap-south-1) | One instance, 76 GB disk, no fixed public IP |
| Operating system | Ubuntu | 26.04 LTS, kernel 7.0 (AWS) |
| Web server | Apache | 2.4, `mod_rewrite`, `.htaccess` enabled, app served at `/kanboard/` |
| Language (web) | PHP | 8.4, with `pdo_mysql`, `mbstring`, `gd`, `openssl`, `zip` |
| Language (scheduled jobs) | PHP command line | A separate, newer install (8.5) that cron uses |
| Database | MySQL | 8, database `superbee_ims`, InnoDB, `utf8mb4` |
| Application core | Kanboard | 1.2.50, MIT licence. 1.2.53 prepared on a branch |
| Core PHP libraries | Bundled in `vendor/` | PicoDb (query builder), Pimple 3.6.1 (dependency container; 3.6.2 on the branch), Symfony Console (command line), JsonRPC (API server), Parsedown (Markdown) |
| Plugins | TaskManager, Superbee, Gantt, Calendar, Essential | 7.0.0, 1.0.0, 1.0.6, 1.1.1, 1.1.3 (section 10) |
| Browser code | Kanboard's `KB` JavaScript, jQuery, jQuery UI, Select2 | jQuery UI powers drag-and-drop between task lists |
| Calendar | FullCalendar, Moment.js | Shipped with the Calendar plugin |
| Typography and icons | Plus Jakarta Sans (self-hosted, OFL licence), Font Awesome | Weights 400 to 800 |
| Asset build | `build-assets.php` | Bundles each plugin's CSS and JavaScript into `bundle.css` and `bundle.js`; the bundles are committed |
| Email | Postfix on the same server, relaying to Gmail | `smtp.gmail.com:587` over TLS, listening on loopback only, sender rewritten to `info@superbeeaeronautics.com` |
| Scheduling | cron | Server clock is UTC; times are converted by hand (section 14) |
| Source control | GitHub, private repository | `PavanReddy7469/kanboard-hr`, default branch `master` |
| Deployment | GitHub Actions, "Deploy Kanboard-HR" | Started by hand; connects over SSH with `appleboy/ssh-action` 1.0.3; the server fetches with a read-only deploy key |
| Locale | Application settings | Timezone `Asia/Kolkata`, dates shown as day/month/year |
| Testing | Standalone PHP test scripts | 117 assertions that read and run the shipped source; browser behaviour was tested with Playwright during development |

## 5. Users, roles and permissions

Every person has two kinds of role. Their **application role** decides what they may do across the system. Their **project role**, set separately on each project, decides what they may do inside it. Most rules in this system are about project roles.

### Application roles

| Role | What it allows |
| --- | --- |
| Administrator | Everything: settings, all users, all projects. Counts as management on every project |
| Manager | Kanboard's application manager: creating shared projects, alongside the user rights below |
| User | Working in the projects they are added to, and creating private projects |

One account, id 1 (`sudheep`), is the only Administrator on production. It is the account Kanboard's installer creates as `admin`, renamed at setup.

### Project roles

| Role | Origin | What it is for |
| --- | --- | --- |
| Project Manager | Kanboard built-in | Runs the project, including its settings. A project's chosen owner is added as Project Manager when the project is created |
| Team Lead | SUPERBEE, seeded onto every project | Runs the work: tasks, milestones, task lists, members, approvals. No restrictions |
| Engineer | SUPERBEE, seeded onto every project | Does the work. Restricted from creating tasks, deleting tasks, editing tasks not assigned to them, and changing who a task is assigned to. The default choice when adding someone |
| Project Member | Kanboard built-in | Kanboard's ordinary member. Not counted as management here |
| Viewer | Kanboard built-in | Read only. Can never change a status |

**"Manager" in the rules below means an Administrator, a Project Manager or a Team Lead.** That one definition lives in `AuthorityHelper::isManager()` and every screen asks it, so the grids, the drawer, the members panel and the approval screens cannot disagree. A role string the project does not define grants nothing (BR-33).

### Permission matrix

"Own" means only on tasks assigned to that person; for subtasks, the subtask's assignee, or the task's assignee when the subtask has none.

| Action | Admin | Project Manager | Team Lead | Engineer | Member | Viewer |
| --- | --- | --- | --- | --- | --- | --- |
| System settings and user administration | Yes | No | No | No | No | No |
| Project settings and automatic actions | Yes | Yes | No | No | No | No |
| Add, remove or change the role of project members | Yes | Yes | Yes | No | No | No |
| Create, edit or remove milestones and task lists | Yes | Yes | Yes | No | No | No |
| Move a task to another task list | Yes | Yes | Yes | No | No | No |
| Create a task | Yes | Yes | Yes | No | Yes | No |
| Edit a task's details | Yes | Yes | Yes | Own | Yes | No |
| Change a task's status | Yes | Yes | Yes | Own | Own | No |
| Change who a task is assigned to | Yes | Yes | Yes | No | No | No |
| Set a task's priority | Yes | Yes | Yes | No | No | No |
| Change a subtask's status, or edit it | Yes | Yes | Yes | Own | Own | No |
| Assign a subtask | Yes | Yes | Yes | No | No | No |
| Delete a subtask | Yes | Yes | Yes | No | No | No |
| Submit a completion report | Yes | Yes | Yes | Own | Own | No |
| Approve or reject a completion report | Yes | Yes | Yes | No | No | No |
| Close a task (only once a completion report is approved, BR-17) | Yes | Yes | Yes | Own | Own | No |
| Fill in and submit a timesheet | Own | Own | Own | Own | Own | No |
| Approve or reject timesheets | Yes | Yes | Yes | No | No | No |

The rows that matter most are enforced on the server at the point of writing, not merely hidden: status changes (in `TaskPositionModel`, which every path uses), closing (in `TaskStatusModel`), subtask deletion (in `SubtaskModel`), member management, report approval and timesheet approval (in their controllers). Deleting a task follows Kanboard's own rules for the built-in roles and is refused to Engineers.

## 6. Functional requirements

What the system does, module by module. Each module names the code that implements it. The conditions behind each feature are catalogued once, in section 8, and referenced here by number.

### 6.1 Sign-in and accounts

- **Sign-in** with username and password, with optional two-factor codes per person and "remember me" sessions (Kanboard). Repeated failures trigger Kanboard's built-in brute-force protection.
- **Forced password change.** Anyone on a password they did not choose is held on the change-password screen until they set their own, and the API refuses them meanwhile (BR-35, BR-36). `PasswordChangeGate`, `PasswordChangeMiddleware`.
- **New accounts** receive a welcome email and start with notifications switched on. `UserModel`, `MailerModel`.
- **Employee ID** on each profile, shown as "NAME (EMP ID)" in every place a person is picked or named (BR-42). `UserHelper`.

### 6.2 People & Roles

- A list of everyone with their application role **and** the projects they work on, each with their project role as a coloured chip: gold for management, blue for Engineer, grey for others.
- Administrators see every project; other people see only projects they share with that person. `Superbee/PeopleHelper`.

### 6.3 Projects

- **All Projects grid** with views All Projects, Active Projects and Archived Projects. `ProjectGridController`, `GridModel`.
- **Creating a project** requires an aircraft type (MultiCopter, FixedWing or HybridAircraft) and produces a code such as `MC01` (BR-01 to BR-04). The new project gets the P1 to P10 priority scale, the Team Lead and Engineer roles, its owner as Project Manager, and the columns Open, Work in Progress, In Review and Done. The members panel opens straight away, because at that moment nobody else is on the project. `ProjectModel`, `ProjectValidator`, `RoleSeedModel`.
- **Inline rename**: click the name, type, press Enter. It still goes through the full model, so every rule applies. `ProjectInlineController`.
- **Archive and reactivate** from the project's status pill. `StatusChangeController::project`.
- **Members panel** in the project toolbar: add a person with a role, change a role, or remove someone, in one place without leaving the page (BR-30 to BR-32). `ProjectMembersController`.
- **Project dashboard**: task totals (open, closed, overdue, due soon, unassigned, in progress), a status distribution, workload per person, a needs-attention list, a 30-day trend and the activity feed. All figures are computed when the page loads, so they never depend on a nightly job having run. `ProjectDashboardController`, `DashboardModel`.
- **Project settings** (Kanboard): columns, swimlanes, categories, custom roles and automatic actions, plus SUPERBEE's per-project automatic-rescheduling switch. `TaskManagerConfigController`.

### 6.4 Work hierarchy

- **Milestones** with title, description, start and due dates, owner and order; progress is shown, and a milestone can be marked reached. `MilestoneController`, `MilestoneModel`.
- **Task lists** under a milestone. Tasks can be dragged from one list to another in the grid (BR-08 to BR-10). `TaskGroupController`, `grid-dnd.js`.
- **Task Tree** page: Project › Milestone › Task list › Task › Subtask, with filters and an "Unassigned" group for tasks without a milestone or list. `TaskManagerController`, `TaskTreeHelper`.

### 6.5 Task grid

- **Three display modes**: List (SUPERBEE's grid), Gantt and Kanban (Kanboard's own board, so its drag-and-drop, limits and swimlanes keep working). `TaskGridController`.
- **Five views**: All Open, All Closed, All Tasks, Overdue, My Tasks. **Grouping** by none, status, owner, priority or task list.
- **Filter panel and search**, including start-date and due-date ranges. Typing in the board's search box searches all tasks rather than narrowing the current view (BR-44). `GridModel`, `DateBoundFilter`.
- **Inline pills** to change status, owner and priority straight from a row, each offered only to people allowed to use it (section 5). `StatusChangeController`.
- **Pagination**, with progress counts per task list that update as tasks are dragged.

### 6.6 Task drawer

- Clicking a task slides a detail panel over the grid instead of leaving the page. It has tabs for details, subtasks, comments, documents, dependencies and links. `TaskPanelController`, `task-panel.js`.
- Edits open Kanboard's own forms, so there is only one way to write a task. Saving a comment, link or dependency refreshes just the drawer, and the drawer remembers which tab was open. `panel-modal.js`.

### 6.7 Creating and editing tasks

- **Fields**: title, description, assignee, milestone, task list, priority (P1 to P10), start date, due date, colour, category and tags. Dates are dates only, with no time of day. Kanboard's estimate, time-spent and complexity fields are hidden. `TaskHelper`.
- **Task codes** are assigned automatically from the project code; a duplicated task gets a new code (BR-06).
- **New tasks join the end of the priority queue** unless a priority is chosen (BR-11).
- **Descriptions** are written in Markdown. Pasting or dropping a file uploads it and inserts a link, or the picture itself for an image. `DescriptionUploadController`, `description-upload.js`.
- **Attachments**: any file except markup types such as SVG or HTML (BR-40). Images preview inline; the rest download. Attachments can be removed with an inline two-step confirmation, without leaving the task.

### 6.8 Subtasks

- Each subtask has a title, a description, an assignee, start and due dates, and a status (to do, in progress, done). The description is shown back in the drawer under the subtask. `SubtaskModel`, `SubtaskHelper`.
- Managers can delete a subtask from its row (BR-25).

### 6.9 Priority queue

- Priorities are queue positions, shown as P1, P2 and so on. They are unique within a project, close up when a task closes, and can be kept gap-free on every change (BR-11 to BR-15). `PriorityModel`, `TaskStatusModel`, `PrioritySubscriber`, `PriorityEscalation`.
- An optional daily automatic action recolours tasks that are overdue by more than a set number of days and moves them one step up the queue. `FlagOverdueTask`.

### 6.10 Dependencies and scheduling

- Typed dependencies with a lag in days, added from the task drawer and drawn as arrows on the Gantt chart (BR-27, BR-28). `DependencyController`, `DependencyModel`, `dependencies-gantt.js`.
- Optional automatic rescheduling: when a task's dates move, the tasks that depend on it move too, keeping their length (BR-29). `RescheduleSubscriber`.

### 6.11 Completion reports

- Each project has a **Reports** tab listing submitted reports by status (pending, approved, rejected) and the tasks still waiting for evidence. `DeliverableController`, `DeliverableModel`.
- An assignee or manager submits a report with a title and at least one of: a link, an uploaded file, or a written summary. Submitting moves the task to In Review.
- A manager approves it, which moves the task to Closed and closes it, or rejects it with a note, which reopens it if needed and moves it back to Work in Progress (BR-16 to BR-23).

### 6.12 Timesheets

- A weekly grid per person per project: hours per task per day, with a billable flag per task. `TimesheetController`, `TimesheetModel`, `TimeEntryModel`.
- Submitting locks the week. A manager approves or rejects it with a note, and sees a list of weeks waiting for a decision (BR-34).
- CSV export, and a one-off backfill from Kanboard's own subtask time tracking. Each task's total hours are kept in step with the entries.

### 6.13 Home, Tasks, Calendar and Search

- **Home**: the portfolio across a person's projects, with KPIs, a trend, workload, an attention list and task cards. `DashboardHelper`, `Superbee` dashboard templates.
- **Tasks**: everything assigned to the signed-in person.
- **Calendar**: a personal calendar and per-project calendars. `Calendar` plugin.
- **Search**: Kanboard's search with its filter syntax.

### 6.14 Notifications

- **Three delivery methods**, chosen per person: Email, Web (the bell icon) and Email digest. `MailNotification`, `DigestNotification`.
- **Every notification email** uses the SUPERBEE layout and shows what changed from and to, where the task now stands, who changed it, and the latest comments.
- **Daily reminders** to the assignee only: the task starts today, is due in three days, or is due today, plus a notice when a project is about to end (BR-39). `ReminderModel`, `taskmanager:reminders`.
- **The digest** batches everything except assignments and conversation into emails at 09:15 and 16:15 (BR-38). `taskmanager:digests`.

### 6.15 Gantt

- Project and task Gantt charts with zoom levels from years down to days, dependency arrows, date markers, and dragging bars to reschedule, which still obeys the no-backdating rule. `Gantt` plugin, `gantt-zoho.js`.

### 6.16 API

- Kanboard's JSON-RPC API at `/jsonrpc.php`. Every rule enforced in a model, such as the completion gate, the status rule, no backdating and the forced password change, applies to API calls exactly as it does to the website.

## 7. Workflows

**A task closes only after a manager approves its completion report.**

```mermaid
flowchart LR
  open["Open<br/>new task, priority set"] -- "1 start work" --> wip["Work in Progress"]
  wip -- "2 submit report<br/>(link, file or note)" --> review["In Review<br/>report waiting"]
  review -- "3 approve" --> closed["Closed"]
  review -- "4 reject: reopened if closed" --> wip
```

When a manager approves:

```mermaid
flowchart LR
  a1["Moves to the closed column<br/>(if the board has one)"] --> a2["Task closes<br/>(an approved report now exists)"] --> a3["Priorities move up<br/>(open tasks below: P2 becomes P1)"]
```

Refused on every path, including the API:

| Attempt | Result |
|---|---|
| Close a task with no approved report | Refused: needs an approved deliverable first |
| Submit a report with only a title | Refused: needs a link, a file or a note |

Steps 1 and 2: the assignee or a manager. Steps 3 and 4: managers only (Admin, Project Manager, Team Lead). Viewers never move tasks. Reopening a task is never blocked.

Every task follows the same path across the board. Submitting a completion report moves the task to In Review, and only a manager's decision moves it on from there. An approval closes the task and moves every open task below it up one priority. A rejection sends it back to Work in Progress, reopening it if it had been closed. Because the gate lives in the task-closing model itself (BR-17), a close from the board, the API or an automatic action is refused just the same until a report has been approved.

## 8. Business rules and conditions

Every condition the code enforces, as "if this, then that". Most of these rules sit in a model rather than a screen, which is what makes them hold for the API, automatic actions, bulk tools and Gantt drags as well as for the forms. Where a rule lives in a controller, it covers only that controller's screens.

| # | Area | Condition and outcome | Enforced in |
| --- | --- | --- | --- |
| BR-01 | Projects | Creating a project without an aircraft type is refused. The types are MultiCopter (MC), FixedWing (FW) and HybridAircraft (HI) | `ProjectValidator` |
| BR-02 | Projects | A code typed in must be the type's letters plus two digits, such as `MC01`, or creation is refused. Left empty, the next free number for that type is used, up to 99. Spaces are removed, letters upper-cased, and codes are unique | `ProjectValidator`, `ProjectModel` |
| BR-03 | Projects | The code-shape rule applies only when a project is created, so projects made before types existed keep their old codes and stay editable | `ProjectValidator` |
| BR-04 | Projects | A new project gets priorities P1 to P10 with P5 as the default, the Team Lead and Engineer roles, and, if an owner other than the creator is chosen and exists, that owner as Project Manager | `ProjectModel`, `RoleSeedModel` |
| BR-05 | All dates | Moving a start, due or end date to before today is refused, for every role including Administrator. Clearing a date is allowed. An unchanged date is never refused, so old tasks stay editable. "Today" starts at midnight India time. Applies to projects, tasks and subtasks on every path | `NoBackdatingTrait` |
| BR-06 | Tasks | A new task in a coded project is numbered from the project code, such as `MC01-003`. A duplicated task gets a new number, never the original's | `TaskCreationModel`, `TaskDuplicationModel` |
| BR-07 | Tasks | A date whose time is exactly midnight is shown without a time | `DateHelper` |
| BR-08 | Tasks | If a task list is chosen, its milestone is used, whatever milestone was sent. A milestone or list from another project is ignored | `TaskGroupingTrait` |
| BR-09 | Tasks | A task without a milestone or a list appears under "Unassigned" in the tree and is never hidden | `TaskTreeHelper` |
| BR-10 | Tasks | Removing a milestone unfiles its tasks and task lists; removing a task list unfiles its tasks. Neither deletes a task | `MilestoneModel`, `TaskListModel` |
| BR-11 | Priority | A task created without a priority goes to the end of its project's queue | `TaskCreationModel`, `PriorityModel` |
| BR-12 | Priority | Setting a task to Pn puts it at position n and moves every task from n downward one place lower. Priorities are unique. Renumbering happens when someone changes a priority, never when a page loads | `PriorityModel` |
| BR-13 | Priority | When a task closes, it drops to P0 and every open task below it in that project moves up one: P2 becomes P1. Always on | `TaskStatusModel` |
| BR-14 | Priority | If the project has the renumbering automatic action, every close, reopen, edit, column move, project move or deletion renumbers the queue onto consecutive numbers. Without it, only BR-13 applies | `PrioritySubscriber`, `PriorityEscalation`, `TaskModel` |
| BR-15 | Priority | If the overdue action is enabled, each day any open task more than N days overdue gets the chosen colour and moves one step up the queue, never past the project's top position | `FlagOverdueTask` |
| BR-16 | Status | A task's status is its board column. Only a manager or the task's assignee may change it, and never a Viewer. Checked on every path while someone is signed in; scheduled jobs are exempt | `TaskPositionModel` |
| BR-17 | Completion | Closing a task without an approved completion report is refused with "This task needs an approved deliverable before it can be closed". This covers the close button, bulk close, automatic actions and the API. Reopening is never blocked | `TaskStatusModel` |
| BR-18 | Completion | A report with no link, no file and no summary is refused; a title on its own gets its own refusal message. A failed upload is refused with its reason | `DeliverableController` |
| BR-19 | Completion | A link typed without `https://` gets it added. Anything other than http or https, or with no host, counts as no link | `DeliverableModel` |
| BR-20 | Completion | Only a manager or the task's assignee may submit a report, and only for a task in that project | `DeliverableController` |
| BR-21 | Completion | After a report is submitted, the task moves to the first column whose name contains "review", if there is one | `DeliverableController` |
| BR-22 | Completion | Only a manager may approve. Approval moves the task to a column named "Closed" if one exists, then closes it | `DeliverableController` |
| BR-23 | Completion | Only a manager may reject, with a note. If no other approved report remains and the task is closed, it is reopened; then it moves to a column named WIP, In progress or Work in Progress, if one exists | `DeliverableController` |
| BR-24 | Subtasks | A manager may change any subtask. Otherwise only the subtask's assignee may, or the task's assignee if the subtask has none. A Viewer never may | `AuthorityHelper` |
| BR-25 | Subtasks | Only a manager may assign or delete a subtask. Deletion is checked in the model and refuses if the subtask or its task cannot be found; scheduled jobs are exempt | `AuthorityHelper`, `SubtaskModel` |
| BR-26 | Files | Uploading or removing a file from a task's description needs the same permission as the Documents tab, and the file must belong to that task | `DescriptionUploadController` |
| BR-27 | Dependencies | Four types, finish-to-start, start-to-start, finish-to-finish and start-to-finish, each with a lag in days that may be negative | `DependencyModel` |
| BR-28 | Dependencies | Refused: no predecessor chosen, a task depending on itself, a missing task, tasks in different projects, a duplicate, or anything that would create a loop | `DependencyModel` |
| BR-29 | Dependencies | Automatic rescheduling is off unless switched on per project. When on, a successor that would break its constraint moves to the earliest date that satisfies it, keeping its length, and its own successors follow. Tasks without both dates are skipped. It stops at 25 levels or 250 changes per edit and logs when it does | `RescheduleSubscriber` |
| BR-30 | Members | Only a manager may open the members panel or change membership | `ProjectMembersController` |
| BR-31 | Members | Adding needs an active person who is not already on the project and a role the project defines. Removing yourself is refused. Changing your own role is refused unless you are an Administrator | `ProjectMembersController` |
| BR-32 | Members | Adding, removing and role changes must be sent as a form post carrying a single-use token. A plain link, or a token in the address, is refused | `ProjectMembersController` |
| BR-33 | Roles | A project role the project does not define grants no permissions, including a custom role deleted while someone still held it | `TaskTreeHelper` |
| BR-34 | Timesheets | One sheet per person per project per week, moving from draft to submitted to approved or rejected. Submitted and approved weeks are locked. People submit only their own sheet; only a manager approves or rejects, and only sheets in that project. Hours of zero or less are ignored, a comma works as a decimal point, values round to two places, and only days in that week and tasks in that project count | `TimesheetController`, `TimeEntryModel` |
| BR-35 | Accounts | A new account, other than an LDAP one, must set its own password. An Administrator setting someone else's password sets the requirement again. Changing your own password clears it | `UserModel` |
| BR-36 | Accounts | While the requirement is set, every web page redirects to change password except change password, logout and two-factor, and background requests get 403. The API refuses the account. The `jsonrpc` application token is unaffected. Checked against the database on every request | `PasswordChangeMiddleware`, `PasswordChangeGate` |
| BR-37 | Accounts | A person with two-factor enabled can use the API only with an API key, not their password | Kanboard `AuthenticationMiddleware` |
| BR-38 | Notifications | The digest is chosen per person. Comments, mentions and a task being assigned to that person are sent immediately; everything else waits. Digests go out at 09:15 and 16:15 Monday to Saturday. Queued items are deleted only once sent; items for disabled people or people without an email address are dropped; nothing waiting means nothing sent | `DigestNotification`, `SendDigestsCommand` |
| BR-39 | Notifications | Reminders run daily for open tasks with an active assignee in active projects: the start date is today, the due date is three days away, or the due date is today, plus projects ending soon. They go to the assignee only, once per task per kind per day | `ReminderModel`, `SendRemindersCommand` |
| BR-40 | Files | SVG, SVGZ, XML, XHTML, HTML, HTM, XHT, MHTML, XSL and XSLT files are refused when uploaded, with an explanation, on every path. The real extension is checked, so `report.svg.pdf` is accepted as a PDF | `TaskFileModel`, `FileHelper` |
| BR-41 | Files | A markup file stored before BR-40 existed is served as a download, never displayed in the browser | `FileHelper` |
| BR-42 | Display | A person with an employee ID is shown as "NAME (EMP ID)"; anyone without one, by name alone | `UserHelper` |
| BR-43 | Operations | The health check answers 404 unless a token is configured on the server and sent with the request | `healthcheck.php` |
| BR-44 | Search | Typing in the board's search box searches all tasks instead of combining with the selected view. A date range filters as two bounds, so it narrows the results | `GridModel`, `DateBoundFilter` |

## 9. User interface

The interface is a SUPERBEE shell around Kanboard, modelled on Zoho Projects: a dark navigation rail on the left, data grids instead of card walls by default, and a detail drawer instead of page changes. Stock Kanboard pages that were not rebuilt are restyled to match, so the whole application reads as one product.

### Layout

- **Navigation rail** (Superbee plugin), in two groups. *Workspace*: Home, Projects, Tasks, Calendar, Search. *Administration*: People & Roles, Settings. The current page is highlighted, and items a person may not use are hidden. `ShellHelper`.
- **Top bar** with the page title and the signed-in person's initials.
- **Project tab strip** across every project page: Dashboard, Tasks, Task Tree, Board, Reports, Analytics, Workflow Rules and More views. On the Tasks tab it also carries the display-mode picker and the Filter button. `project_header/all_views`, `GridHeaderHelper`.
- **Backdating banner** at the top of the page whenever a date was refused for being in the past, explaining why.

### Visual language

| Element | Convention |
| --- | --- |
| Typeface | Plus Jakarta Sans, self-hosted, weights 400 to 800 |
| Brand colours | Navy `#1d153d` for the rail and headers; amber `#ffbf01` for accents |
| Status colours | Open: slate on light grey. Work in Progress: blue. In Review: amber. Closed: green. The same colours everywhere a status appears |
| Priority | Badges P1 to P10 |
| Project roles | Chips: gold for management, blue for Engineer, grey for others |
| People | "NAME (EMP ID)" |
| Dates | Day/month/year; no time shown when none was chosen |
| Destructive actions | Two-step buttons: the first click turns the button into "Remove?", the second removes; clicking elsewhere or pressing Escape cancels |

The colours are defined once as design tokens in `Superbee/Assets/css/tokens.css`. `kanboard-sync.css` applies them to stock Kanboard pages, and the Essential theme supplies the base layout.

### Main screens

| Screen | What it shows |
| --- | --- |
| Home | Portfolio KPIs, trend, workload, attention list and task cards across the person's projects |
| Projects | All Projects grid with Active and Archived views, code, owner, dates and progress; inline rename and status |
| Tasks (personal) | Every task assigned to the signed-in person |
| Project › Dashboard | KPIs, status distribution, workload, needs attention, 30-day trend, activity |
| Project › Tasks | The task grid in List, Gantt or Kanban mode, with views, grouping, filters, pills and drag-and-drop |
| Project › Task Tree | Milestone › Task list › Task › Subtask, with an Unassigned group |
| Project › Board | Kanboard's Kanban board, restyled |
| Project › Reports | Completion reports by status, and tasks awaiting evidence |
| Task drawer | Details, subtasks, comments, documents, dependencies and links, sliding over the grid |
| Members panel | Who is on the project and as what; add, change role, remove |
| Timesheet | Weekly hours grid with submit, approve and export |
| Calendar | Personal and project calendars |
| People & Roles | Everyone, their application role, and their project roles as chips |
| Settings | Kanboard's administration, restyled |

### Interaction details

- Grids update in place: changing a pill, dragging a task to another list or removing an attachment does not reload the page.
- Forms open as modals. The subtask form lays its fields out in columns and includes the description.
- Saving inside the task drawer refreshes only the drawer, and the drawer reopens on the tab that was in use.
- A failed background request reloads the page rather than leaving a screen showing data that may be wrong. This matters most in the members panel, which decides who can see a project.
- **Emails** use the same frame and colours as the portal.

## 10. Plugins

Almost everything SUPERBEE-specific lives in plugins, so Kanboard's core stays close to upstream and can be upgraded. Two of the five plugins were written for SUPERBEE; three are open-source plugins, two of them extended here.

| Plugin | Version | Origin | What it provides |
| --- | --- | --- | --- |
| TaskManager | 7.0.0 | SUPERBEE | Nearly all the business features: hierarchy, priorities, completion reports, dependencies, timesheets, grids, drawer, dashboard, members panel, notifications, reminders, digest, password gate, no-backdating |
| Superbee | 1.0.0 | SUPERBEE | The application shell: navigation rail, top bar, project tab strip, design tokens, typeface, restyling of stock pages, People & Roles columns, Home and Tasks dashboards |
| Gantt | 1.0.6 | Kanboard project (Frédéric Guillot), extended | Project and task Gantt charts. TaskManager adds dependency arrows, date markers and Zoho-style scales on top |
| Calendar | 1.1.1 | Kanboard project (Frédéric Guillot) | Personal and project calendars, built on FullCalendar |
| Essential | 1.1.3 | Valentino Pesce, theme | The base page layout and theme the Superbee styling sits on |

### What TaskManager contains

| Kind | Count | Contents |
| --- | --- | --- |
| Controllers | 15 | Deliverable, Dependency, DescriptionUpload, Milestone, ProjectDashboard, ProjectGrid, ProjectInline, ProjectMembers, StatusChange, TaskGrid, TaskGroup, TaskManagerConfig, TaskManager (Task Tree), TaskPanel, Timesheet |
| Models | 23, plus two shared traits | Overrides of Kanboard's Project, User, Task, TaskCreation, TaskModification, TaskStatus, TaskPosition, TaskDuplication, TaskFile and Subtask models, and new models for milestones, task lists, dependencies, deliverables, timesheets, time entries, priorities, reminders, the digest queue, dashboards, grids, mail and role seeding |
| Helpers | 14 | Authority (who may do what), task tree, grids, dates, files, names, priorities, subtasks, dependencies, deliverables, dashboards |
| Automatic actions | 2 | Priority renumbering; overdue flagging |
| Event subscribers | 2 | Priority gap-closing; automatic rescheduling |
| Command-line jobs | 2 | `taskmanager:reminders`, `taskmanager:digests` |
| Notification methods | 2 | SUPERBEE-framed Email; Email digest |
| Middleware | 1 | Forced password change |
| Database migrations | 18 | Eight tables and nine columns (section 11), for MySQL, PostgreSQL and SQLite |
| Browser scripts | 11, bundled | Grid, drag-and-drop, task drawer, drawer modals, members panel, description uploads, status pills, Gantt overlays |

Overriding a Kanboard model is done by registering the plugin's class in its place in the dependency container, not by editing core. That is why rules such as the completion gate and no-backdating apply to every caller of that model.

### Changes to Kanboard's own files

The fork differs from upstream Kanboard 1.2.50 in 42 files under `app/`, kept small on purpose. The main ones: wiring the password-change check into the web request pipeline (`Runner.php`) and the API (`AuthenticationMiddleware.php`); the default board columns (`BoardModel.php`); project creation with aircraft types; and restyled templates for users, projects, subtasks and search.

## 11. Data model

One MySQL database, `superbee_ims`, holds Kanboard's own tables and the eight that TaskManager adds. The work hierarchy runs Project › Milestone › Task list › Task › Subtask. Tasks also link to each other through dependencies, collect completion reports, and are logged against in weekly timesheets. Schema changes are versioned migrations that run by themselves on the first request after a deploy; the TaskManager schema is at version 18.

### Tables TaskManager adds

| Table | Holds | Main columns |
| --- | --- | --- |
| `taskmanager_milestones` | Milestones | project, title, description, start and due dates, date reached, owner, position, active |
| `taskmanager_task_lists` | Task lists | project, milestone, title, position |
| `taskmanager_dependencies` | Typed links between tasks | project, task, depends-on task, type (FS, SS, FF, SF), lag in days |
| `taskmanager_deliverables` | Completion reports | task, project, submitter, title, link, file, summary, status, reviewer, review note, submitted and reviewed times |
| `taskmanager_timesheets` | One week of one person's time on one project | person, project, week start, state, approver, decision time, note |
| `taskmanager_time_entries` | Hours on a task on a day | person, task, project, timesheet, day, hours, billable, note |
| `taskmanager_reminders_sent` | Which reminders already went out | task, person, kind, date sent |
| `taskmanager_notification_queue` | Events waiting for someone's next digest | person, event name, event data (JSON), time |

### Columns TaskManager adds to Kanboard's tables

| Table | Column | Purpose |
| --- | --- | --- |
| `tasks` | `milestone_id`, `task_list_id` | Where the task sits in the hierarchy |
| `subtasks` | `date_started`, `date_due` | Subtask start and due dates |
| `subtasks` | `description` | Subtask description |
| `projects` | `project_type` | MC, FW or HI |
| `users` | `employee_id` | Shown as "NAME (EMP ID)" |
| `users` | `must_change_password` | The forced password change flag |
| `taskmanager_deliverables` | `file_id` | A report's uploaded evidence file |

### Kanboard tables this system relies on most

| Table | Holds |
| --- | --- |
| `users` | Accounts, application role, password hash, notification preference |
| `projects` | Projects, including code (`identifier`), priority scale and active flag |
| `project_has_users` | Who is on which project, and their project role: a built-in role or the name of a custom role |
| `project_has_roles`, `project_role_has_restrictions` | The Team Lead and Engineer roles and the Engineer's restrictions |
| `columns`, `swimlanes` | Each project's board columns (statuses) and swimlanes |
| `tasks`, `subtasks` | Tasks (with code, priority, owner, dates, column) and subtasks |
| `comments`, `task_has_files`, `task_has_external_links` | Comments, attachments and links |
| `actions`, `action_has_params` | Automatic actions, including renumbering and overdue flagging |
| `project_has_metadata` | Per-project settings, including automatic rescheduling |
| `settings` | Application settings, including timezone and application URL |
| `user_has_notification_types`, `user_has_unread_notifications` | Each person's delivery method, and the in-app bell |
| `remember_me`, `sessions` | Remembered logins and sessions |

**Not in version control:** the database itself, `config.php` (database and mail passwords) and `data/` (uploaded files and cache). All three must be carried across by hand in a server move.

## 12. External interfaces

| Interface | Direction | How | Authentication | Notes |
| --- | --- | --- | --- | --- |
| Web interface | People → system | HTTPS at `/kanboard/` | Username and password, optional two-factor code, session cookie | Forced password change applies (BR-36) |
| JSON-RPC API | Scripts → system | HTTPS POST to `/kanboard/jsonrpc.php` | HTTP Basic: a person's username with their password (or an API key if they use two-factor), or the user `jsonrpc` with the application API token | Every model rule applies, as for the website |
| Outgoing email | System → people | Handed to Postfix on the same server, which relays to `smtp.gmail.com:587` over TLS | Gmail credentials held by Postfix | Notifications, reminders, digests and welcome emails, sent from `info@superbeeaeronautics.com` |
| Scheduled jobs | cron → system | Kanboard's command line (`./cli`) | Runs as the `ubuntu` user, with no session | Daily cronjob and reminders; digests twice a day (section 14) |
| Health check | Monitoring → system | `GET /kanboard/healthcheck.php` | `X-Healthcheck-Token` header matching `HEALTHCHECK_TOKEN` | Answers 404 without the token. Nothing monitors it today |
| Webhooks and iCal | Both ways | Kanboard's built-in webhook endpoint and calendar feeds | Webhook token; per-feed tokens | Available in Kanboard; not known to be in use |
| Code repository | Server → GitHub | SSH to `github.com` via the host alias `github-kanboard` | Read-only deploy key `~/.ssh/kanboard_deploy` | Used only by `git fetch` during a deploy |
| Deploy pipeline | GitHub Actions → server | SSH as `ubuntu` | Repository secrets `SSH_HOST`, `SSH_USER`, `SSH_PRIVATE_KEY` | Started by hand from the Actions tab |

The system has no other inbound or outbound integrations. Two other company applications share the same server and domain, but do not exchange data with this one.

## 13. Non-functional requirements

### Security

Nine of the eleven findings from the 8 December 2026 security audit are fixed and live; the other two are fixed by the core upgrade waiting on a branch. The full account is in the Security Audit Remediation Report.

- **Server-side authorisation.** The rules that matter (status, closing, subtask deletion, dates) are enforced in models that every path goes through, not only hidden on screen.
- **Forced password change** on both the website and the API (BR-35, BR-36). Passwords are stored as bcrypt hashes; repeated failed sign-ins trigger Kanboard's brute-force protection.
- **Request forgery protection.** Membership and role changes need a form post with a single-use token. Other inline edits use Kanboard's reusable tokens, a documented trade-off for speed.
- **Security headers.** Content-Security-Policy and `X-Frame-Options: DENY` on every response.
- **Files.** Markup attachments are refused at upload, and any already stored are served as downloads.
- **Server paths.** `.git`, `app/`, `data/`, database dumps, logs and the deploy status file are blocked by both `.htaccess` (Apache) and `web.config` (IIS). The deploy also makes `.git` readable only by its owner.
- **Diagnostics.** The temporary opcache page is removed; the health check needs a token.
- **Supply chain.** The repository is private. The server reads it with a read-only deploy key. Deploys only happen when someone starts one, and refuse to deploy any commit other than the one requested.
- **Known open risk.** Kanboard 1.2.50 has about fifteen published security fixes newer than it, including an authenticated SQL injection (CVE-2026-33058). They are merged on `audit/core-1.2.53` but not yet deployed.

### Performance and capacity

- Sized for a small team: seven active accounts on one server. No load testing has been done.
- Dashboards are computed when the page loads, so they are always current, at the cost of some work per request.
- Automatic rescheduling is capped at 250 database changes per edit, so one edit cannot run away.
- Each plugin's CSS and JavaScript ship as one bundle, to cut the number of requests per page.
- PHP limits: 100 MB per upload, 110 MB per request, 256 MB memory, 300 seconds per request, 20 files per upload.

### Reliability and data integrity

- Each rule lives in one place that every path uses, so no screen, API call or scheduled job can get around it.
- Changes that touch several rows, such as renumbering priorities, removing a milestone or saving a timesheet week, run inside database transactions.
- Database migrations are versioned and run by themselves after a deploy.
- Backups: `ops/backup.php` writes a timestamped SQL dump, refuses to run over the web, and must write outside the web root, since a dump contains every password hash. No backup schedule has been confirmed.
- A failed deploy stops without applying anything, but can leave the application folder unreadable by the web server until ownership is restored (section 15).

### Usability

- Changes happen in place, without page reloads: pills, drag-and-drop, the drawer and the members panel.
- Refusals say why and what to do instead, for example "A title on its own is not a report. Attach the document, paste a link to it, or write the summary."
- Destructive actions take two clicks, and the second can be cancelled.
- People are shown with their employee IDs, and dates follow Indian conventions (day/month/year, India time).

### Maintainability

- Features live in plugins; only 42 core files differ from upstream Kanboard, which is what made a three-release core upgrade a seven-file merge.
- The code explains its own decisions in comments at the point where each rule is enforced.
- 117 automated assertions run against the shipped source. Security fixes are committed one per finding, so each can be traced.

### Compatibility

- Server: Linux, Apache 2.4, PHP 8.4, MySQL 8. A `web.config` is provided for IIS. Migrations also exist for PostgreSQL and SQLite.
- Browsers: current desktop browsers; development testing used Chrome.
- Time: the application works in India time (`Asia/Kolkata`); the server clock is UTC.

## 14. Deployment and operations

The application is a git checkout at `/var/www/kanboard-hr`, owned by the `ubuntu` user with the web server reading it through the `www-data` group. Code reaches it only through the deploy pipeline. The database, `config.php` and `data/` live only on the server.

### Deploying

Deploys run only when someone starts one: GitHub › Actions › Deploy Kanboard-HR › Run workflow, on `master`. Changes reach `master` through a pull request. The workflow then:

1. Connects to the server over SSH and records each stage in `deploy-status.txt`.
2. Checks whether passwordless `sudo` is available, and skips the ownership and restart steps if it is not.
3. Takes ownership of the application folder for the duration of the deploy.
4. Fetches `master` from GitHub using the read-only deploy key, resets the checkout to it, and removes stray files. `config.php` and `data/` are ignored by git, so they survive.
5. **Refuses to continue** unless the checked-out commit is exactly the one requested.
6. Sets the URL base in `.htaccess` to `/kanboard/`.
7. Hands the folder back: owner `ubuntu`, group `www-data`, folders 2750, files 640, `data/` 2770 so the web server can write uploads, `.git` 700.
8. Applies the PHP limits with `ops/set-php-limits.sh`, which detects how PHP is served, validates the change, and rolls itself back if a restart fails.
9. Reloads Apache and records `OK deployed <commit>`.

Database migrations then run by themselves on the first page load.

### Scheduled jobs

The server clock is UTC, so the times are written 5½ hours behind India time.

```cron
0 3   * * *   sh /var/www/kanboard-hr/ops/send-reminders.sh
45 3  * * 1-6 cd /var/www/kanboard-hr && umask 002 && /usr/bin/php cli taskmanager:digests --force 2>&1 | logger -t kb-digest
45 10 * * 1-6 cd /var/www/kanboard-hr && umask 002 && /usr/bin/php cli taskmanager:digests --force 2>&1 | logger -t kb-digest
```

| Job | India time | What it does |
| --- | --- | --- |
| `send-reminders.sh` | 08:30 daily | Kanboard's own daily job (overdue notices, project statistics, scheduled automatic actions such as overdue flagging), then SUPERBEE's reminders |
| `taskmanager:digests` | 09:15 and 16:15, Monday to Saturday | Sends waiting digests. `--force` overrides the command's own Saturday hold, because Saturday is a working day |

Digest output goes to the system log under the tag `kb-digest`. Adding `--show` to both digest lines makes each run log what it sent, which is how to tell a quiet run from a job that did not run.

### Operations scripts

| Script | Purpose |
| --- | --- |
| `ops/backup.php` | Timestamped SQL dump; refuses to run over the web; must write outside the web root |
| `ops/diagnose.php` | Checks the environment from the application's point of view: extensions, permissions, database, default accounts |
| `ops/set-php-limits.sh` | Applies the upload and memory limits to whichever PHP serves the site |
| `ops/send-reminders.sh` | The daily job above |
| `ops/renumber-task-codes.php` | One-off renumbering of task codes into the project-code format |
| `ops/EMAIL-SETUP.md` | How the mail relay, application URL and timezone are set up |

### Configuration

- **`config.php`** (not in git): database connection, mail settings, data directories, session settings, and the optional `HEALTHCHECK_TOKEN`. `config.default.php` is the tracked template.
- **Application settings** (in the database, set under Settings): application URL, which every link in every email is built from; timezone `Asia/Kolkata`; date format.
- **Per-project settings**: automatic rescheduling, and which automatic actions the project uses.

### Moving server

A move to an organisation-owned server is planned, with its own checklist ("Moving the PMO Portal to an organisation server"). In short: carry `config.php`, the database and `data/` across by hand; make the first checkout manually; create a new SSH key and a new deploy key rather than copying either; recreate the three cron lines; and confirm the application URL and timezone.

## 15. Known limitations and open items

Most important first.

| Item | Effect | What would close it |
| --- | --- | --- |
| Core still on Kanboard 1.2.50 | About fifteen published security fixes, including an authenticated SQL injection, are not live | Test `audit/core-1.2.53` on a copy of the database, then merge it as pull request #2 and deploy |
| Browser checks of the 9 December deploy not yet reported | The forced password change, members panel and attachment rules are verified by tests and the command line, not yet by a person clicking through | Run the four checks and record the result |
| One Administrator account | If that account is locked out, nobody can administer the system | Give a second, named person the Administrator role |
| No confirmed backup schedule | A backup that has never been restored is a guess | Schedule `ops/backup.php`, store dumps off the server, and test a restore |
| Deploy script can leave the site unreadable | If a deploy fails part way, the web server may be unable to read the files until ownership is restored by hand; this happened for a few minutes on 9 December | Make the script hand ownership back when it fails, not only when it finishes |
| Reusable tokens on other inline edits | Status, owner and priority pills, and some other inline actions, still use Kanboard's reusable link tokens; only membership changes were moved to single-use tokens | Move the remaining state-changing actions to form posts with single-use tokens |
| CSV exports do not neutralise spreadsheet formulas | A cell starting with `=` could run as a formula when an export is opened in a spreadsheet | Prefix such cells on export. A decision not to do this yet is recorded in commit `0c301a7` |
| `mod_alias` appears disabled | The `.htaccess` rule for `.git` does not run; file permissions protect it instead | Enable `mod_alias` on the new server so both layers work |
| No fixed public IP; restart pending | A restart may change the server's address and break the domain | Handle at the server move, with a fixed address |
| Digest only works once people choose it | Until someone picks "Email digest", they keep getting one email per change | Each person sets it in their notification settings |
| Gmail sign-in not built | People sign in with a username and password only | Needs a Google Cloud OAuth client first |
| No load testing | Behaviour beyond a small team is unknown | Test before widening use |
| New search preference not reachable | Kanboard 1.2.53's optional all-fields search has no switch in the restyled user form | Add the checkbox to the form if wanted |
| `README.md` out of date | It quotes old schema versions and an incomplete feature list | This document supersedes it; update or point to this |


---

## 16. SUPERBEE PMO v2 — Modern Full-Stack Rebuild (Updated Dec 17, 2026)

SUPERBEE PROJECTS & TASKS v2 replaces the legacy PHP/Kanboard stack with a modern TypeScript monorepo (`apps/web`, `apps/api`, `packages/shared`) while preserving and refining every business rule.

### 16.1 Architecture & Stack
- **Frontend (`apps/web`):** React 19, TypeScript, Vite 6, Tailwind CSS v4, TanStack React Query, `@dnd-kit` (Kanban & List drag-and-drop), Socket.IO Client, unified `Plus Jakarta Sans` typography.
- **Backend (`apps/api`):** NestJS, Prisma ORM, PostgreSQL 16, Redis + BullMQ (`09:15` / `16:15` IST digests, `08:30` IST daily reminders), Socket.IO (`BoardGateway` for live board updates and real-time user notifications).
- **Shared (`packages/shared`):** Shared RBAC permission matrix (`canPerformAction`), enums (`AppRole`, `ProjectRole`, `AircraftType`, `TaskStatus`), and formatting helpers.
- **Production Reverse Proxy (`Caddyfile`, `docker-compose.prod.yml`):** Caddy 2 with automatic HTTPS, gzip compression, and security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`).

### 16.2 Updated Functional & Business Rules (v2 Enhancements)
1. **Project Types & Starter Templates:**
   - Added **General Project (`GP`)** alongside `MC` (MultiCopter), `FW` (FixedWing), and `HI` (HybridAircraft), generating sequential codes (`GP01`, `GP02`, ...).
   - Added **Starter Templates** on project creation (`UAV_FLIGHT`, `FIRMWARE_RELEASE`, `HARDWARE_SPRINT`) to auto-create starter Milestones and Task Lists.
2. **Per-Assignee Priority Queues (Updated `BR-11`..`BR-14`):**
   - Priority queues (`P1..PN`) are **scoped per assignee per project** (`projectId` + `assigneeId`, with `null` for unassigned).
   - Creating, reprioritizing, reassigning, closing (`P0`), or reopening a task automatically repacks only the affected person's queue (`1..N` with zero duplicates) and **never shifts another person's priorities**.
3. **Global Tasks Workspace (`/tasks`):**
   - Displays **all tasks across all accessible projects** (not limited to tasks assigned to the current user).
   - Includes Search, Project filter, Scope selector (`All Tasks`, `All Open`, `All Closed`, `Overdue`, `Assigned to Me`), Sort selector + clickable column headers (`Code`, `Project`, `Title`, `Owner`, `Priority`, `Status`, `Due Date`), full `FilterDrawer` (with all-user Owner filtering), **List | Board** toggle with drag-and-drop Kanban columns, and inline `TaskDrawer`.
4. **Project Workspace (`/projects/:id`):**
   - **7 Focused Tabs:** `Dashboard`, `Board`, `List`, `Gantt`, `Reports`, `Timesheets`, `Settings` (the standalone `Task Lists` tab was removed; Milestones & Task Lists are managed in **Settings**, and **Task List** filtering is available in the `FilterDrawer`).
   - **List View:** Renders as a flat task table by default and automatically groups by Task List when a Task List filter is active. Includes multi-select **Bulk Actions** (Owner, Status, Priority, Task List) and expandable Subtasks.
   - **Gantt View:** Scales (`Days`, `Weeks`, `Months`, `Quarters`, `Years`), Zoom `+`/`-`, *Fit to width*, *Today* & *Estimated completion* markers, dependency arrows (`FS`, `SS`, `FF`, `SF`), and drag-to-reschedule / edge-resize (`BR-05`, `BR-29`). *(Critical Path toggle was removed per PMO preference.)*
   - **Reports View:** Displays submitted Completion Reports (`PENDING_REVIEW`, `APPROVED`, `REJECTED`), inline **Approve / Reject** buttons for authorized reviewers, *Awaiting Approved Completion Report* list, and **Export Executive Report (.md)**.
   - **Settings Tab (PM / Team Lead / Admin):** Full project metadata editing (Name, Status, Visibility, Start/End Dates, Description, `BR-29`/`BR-14`/`BR-15` toggles) plus **Milestones & Task Lists** creation, Mark Reached, and deletion.
5. **Task Detail Drawer (`?task=:id`):**
   - **Subtasks:** Full edit form with **Title**, **Description**, **Status** (`To Do`, `In Progress`, `Done`), **Assignee**, **Start Date**, and **Due Date**, plus clean status pills.
   - **Comments:** Real-time `@mention` autocomplete dropdown (opening downward) that notifies mentioned teammates directly.
6. **Global Navigation, Filtering & UX Polish:**
   - **Command Palette (`Ctrl+K` / `Cmd+K`):** Instant keyboard search & navigation to tasks, projects, and pages.
   - **Zoho-Style Filter Drawer:** Includes `Task List` multi-select (`No Task List` + project lists) and **Saved Filter Presets** (built-in quick chips + custom presets in `localStorage`).
   - **People & Roles (`/people`):** Displays both **Application Roles (Portal-Wide)** (`Administrator`, `Manager`, `User`) and **Project Roles (Per-Project)** (`Project Manager`, `Team Lead`, `Engineer`, `Viewer`) explanation cards alongside clickable project role chips.
   - **Calendar (`/calendar`):** Highlights *Today*, includes a **Today** jump button, and color-codes tasks by status.
   - **UI Consistency:** Uniform `h-9` toolbar controls, consistent `Plus Jakarta Sans` typography, human-readable labels (all internal `BR-xx` / `PMO-xxx` codes removed from user-facing UI), and backdrop-click + `Escape` dismissal across all modals, drawers, and popovers.
7. **Real-Time Notifications & Preferences:**
   - `BoardGateway` emits `notification:new` to `user:${userId}` rooms on task/subtask assignment, status change, comments/`@mentions`, completion report submission/approval/rejection, timesheet submission/review, and project membership/role changes.
   - `AppShell` updates the Bell Notification Inbox instantaneously and shows live toast popups; users can configure delivery mode (`EMAIL`, `WEB`, `DIGEST`) via the **Notification Preferences** modal (`GET`/`PATCH /api/auth/preferences`).
8. **Security Hardening:**
   - Helmet CSP & `X-Frame-Options: DENY`, `trust proxy` enabled for reverse-proxy deployments, CSRF origin guard allowing configured `APP_URL`, same-forwarded-host, and non-production `*.trycloudflare.com` preview tunnels, strict `ValidationPipe` (`whitelist` + `forbidNonWhitelisted`), SVG/HTML upload blocking, path-traversal download protection, and `nodemailer` upgraded to `^10.6.x`.
