import { describe, it, expect } from 'vitest';
import {
  AppRole,
  ProjectRole,
  canPerformAction,
  formatUserDisplayName,
  isProjectManagerialRole,
} from '@superbee/shared';

describe('Permissions & Display Rules (Section 5, BR-33, BR-42)', () => {
  it('BR-42: formats display name with employee ID when present', () => {
    expect(formatUserDisplayName('Sudheep', 'SB001')).toBe('Sudheep (SB001)');
    expect(formatUserDisplayName('Sudheep', null)).toBe('Sudheep');
    expect(formatUserDisplayName('Sudheep', '   ')).toBe('Sudheep');
  });

  it('BR-33: unknown project role grants no permissions', () => {
    expect(isProjectManagerialRole(AppRole.USER, 'custom_deleted_role')).toBe(
      false,
    );
    expect(
      canPerformAction('task:edit', {
        appRole: AppRole.USER,
        projectRole: 'unknown_role',
        isTaskAssignee: true,
      }),
    ).toBe(false);
  });

  it('Viewer cannot change anything', () => {
    const actions = [
      'task:create',
      'task:edit',
      'task:change_status',
      'task:reassign',
      'task:set_priority',
      'subtask:edit_or_status',
      'subtask:delete',
      'report:submit',
      'report:review',
      'task:close',
      'timesheet:fill_submit',
      'project:members',
    ] as const;

    for (const action of actions) {
      expect(
        canPerformAction(action, {
          appRole: AppRole.USER,
          projectRole: ProjectRole.VIEWER,
          isTaskAssignee: true,
          isSubtaskAssignee: true,
          isSheetOwner: true,
        }),
      ).toBe(false);
    }
  });

  it('Engineer cannot create, reassign, set priority, delete subtasks, or review reports', () => {
    expect(
      canPerformAction('task:create', {
        appRole: AppRole.USER,
        projectRole: ProjectRole.ENGINEER,
      }),
    ).toBe(false);
    expect(
      canPerformAction('task:reassign', {
        appRole: AppRole.USER,
        projectRole: ProjectRole.ENGINEER,
        isTaskAssignee: true,
      }),
    ).toBe(false);
    expect(
      canPerformAction('subtask:delete', {
        appRole: AppRole.USER,
        projectRole: ProjectRole.ENGINEER,
        isSubtaskAssignee: true,
      }),
    ).toBe(false);
    expect(
      canPerformAction('report:review', {
        appRole: AppRole.USER,
        projectRole: ProjectRole.ENGINEER,
        isTaskAssignee: true,
      }),
    ).toBe(false);

    // Engineer CAN edit/change status/submit report/close on OWN task
    expect(
      canPerformAction('task:edit', {
        appRole: AppRole.USER,
        projectRole: ProjectRole.ENGINEER,
        isTaskAssignee: true,
      }),
    ).toBe(true);
    expect(
      canPerformAction('task:edit', {
        appRole: AppRole.USER,
        projectRole: ProjectRole.ENGINEER,
        isTaskAssignee: false,
      }),
    ).toBe(false);
  });

  it('Team Lead & Project Manager can manage members, milestones, reports, and subtasks', () => {
    for (const role of [ProjectRole.PROJECT_MANAGER, ProjectRole.TEAM_LEAD]) {
      expect(
        canPerformAction('project:members', {
          appRole: AppRole.USER,
          projectRole: role,
        }),
      ).toBe(true);
      expect(
        canPerformAction('report:review', {
          appRole: AppRole.USER,
          projectRole: role,
        }),
      ).toBe(true);
      expect(
        canPerformAction('subtask:delete', {
          appRole: AppRole.USER,
          projectRole: role,
        }),
      ).toBe(true);
    }

    // Only Project Manager (and Admin) can edit project settings
    expect(
      canPerformAction('project:settings', {
        appRole: AppRole.USER,
        projectRole: ProjectRole.PROJECT_MANAGER,
      }),
    ).toBe(true);
    expect(
      canPerformAction('project:settings', {
        appRole: AppRole.USER,
        projectRole: ProjectRole.TEAM_LEAD,
      }),
    ).toBe(false);
  });
});
