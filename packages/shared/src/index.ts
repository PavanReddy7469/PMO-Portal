export enum AppRole {
  ADMINISTRATOR = 'ADMINISTRATOR',
  MANAGER = 'MANAGER',
  USER = 'USER',
}

export enum ProjectRole {
  PROJECT_MANAGER = 'PROJECT_MANAGER',
  TEAM_LEAD = 'TEAM_LEAD',
  ENGINEER = 'ENGINEER',
  PROJECT_MEMBER = 'PROJECT_MEMBER',
  VIEWER = 'VIEWER',
}

export enum AircraftType {
  MC = 'MC', // MultiCopter
  FW = 'FW', // FixedWing
  HI = 'HI', // HybridAircraft
  GP = 'GP', // General Project
}

export const AIRCRAFT_TYPE_LABELS: Record<AircraftType, string> = {
  [AircraftType.MC]: 'MultiCopter',
  [AircraftType.FW]: 'FixedWing',
  [AircraftType.HI]: 'HybridAircraft',
  [AircraftType.GP]: 'General Project',
};

export enum TaskStatus {
  OPEN = 'OPEN',
  WORK_IN_PROGRESS = 'WORK_IN_PROGRESS',
  IN_REVIEW = 'IN_REVIEW',
  DONE = 'DONE',
}

export const DEFAULT_PROJECT_COLUMNS = [
  { name: 'Open', status: TaskStatus.OPEN, position: 1 },
  { name: 'Work in Progress', status: TaskStatus.WORK_IN_PROGRESS, position: 2 },
  { name: 'In Review', status: TaskStatus.IN_REVIEW, position: 3 },
  { name: 'Done', status: TaskStatus.DONE, position: 4 },
] as const;

export enum DeliverableStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
}

export enum DependencyType {
  FS = 'FS',
  SS = 'SS',
  FF = 'FF',
  SF = 'SF',
}

export enum TimesheetState {
  DRAFT = 'DRAFT',
  SUBMITTED = 'SUBMITTED',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
}

export enum NotificationPreference {
  EMAIL = 'EMAIL',
  WEB = 'WEB',
  DIGEST = 'DIGEST',
}

/**
 * BR-42: Display a person with an employee ID as "NAME (EMP ID)";
 * anyone without one, by name alone.
 */
export function formatUserDisplayName(name: string, employeeId?: string | null): string {
  const trimmedName = name.trim();
  const trimmedEmpId = employeeId?.trim();
  if (trimmedEmpId) {
    return `${trimmedName} (${trimmedEmpId})`;
  }
  return trimmedName;
}

/**
 * SRS Section 5 / BR-33:
 * "Manager" in rules means Administrator (app role), Project Manager, or Team Lead.
 * Unknown/unrecognized project role strings grant nothing.
 */
export function isProjectManagerialRole(
  appRole: AppRole | string,
  projectRole?: ProjectRole | string | null,
): boolean {
  if (appRole === AppRole.ADMINISTRATOR) {
    return true;
  }
  return (
    projectRole === ProjectRole.PROJECT_MANAGER ||
    projectRole === ProjectRole.TEAM_LEAD
  );
}

/**
 * Single source of truth for the Section 5 Permission Matrix.
 */
export type PermissionAction =
  | 'system:admin'
  | 'project:settings'
  | 'project:members'
  | 'hierarchy:manage'
  | 'task:move_list'
  | 'task:create'
  | 'task:edit'
  | 'task:change_status'
  | 'task:reassign'
  | 'task:set_priority'
  | 'subtask:edit_or_status'
  | 'subtask:assign'
  | 'subtask:delete'
  | 'report:submit'
  | 'report:review'
  | 'task:close'
  | 'timesheet:fill_submit'
  | 'timesheet:review';

export interface PermissionContext {
  appRole: AppRole | string;
  projectRole?: ProjectRole | string | null;
  isTaskAssignee?: boolean;
  isSubtaskAssignee?: boolean;
  isSheetOwner?: boolean;
}

export function canPerformAction(
  action: PermissionAction,
  ctx: PermissionContext,
): boolean {
  const { appRole, projectRole } = ctx;

  if (appRole === AppRole.ADMINISTRATOR) {
    if (action === 'timesheet:fill_submit') {
      return Boolean(ctx.isSheetOwner);
    }
    return true;
  }

  // BR-33: A project role the project does not define grants no permissions.
  if (
    !projectRole ||
    !Object.values(ProjectRole).includes(projectRole as ProjectRole)
  ) {
    return false;
  }

  if (projectRole === ProjectRole.VIEWER) {
    return false;
  }

  const isManager =
    projectRole === ProjectRole.PROJECT_MANAGER ||
    projectRole === ProjectRole.TEAM_LEAD;

  switch (action) {
    case 'system:admin':
      return false;
    case 'project:settings':
      return projectRole === ProjectRole.PROJECT_MANAGER;
    case 'project:members':
    case 'hierarchy:manage':
    case 'task:move_list':
    case 'task:reassign':
    case 'task:set_priority':
    case 'subtask:assign':
    case 'subtask:delete':
    case 'report:review':
    case 'timesheet:review':
      return isManager;
    case 'task:create':
      return isManager || projectRole === ProjectRole.PROJECT_MEMBER;
    case 'task:edit':
      if (isManager || projectRole === ProjectRole.PROJECT_MEMBER) return true;
      if (projectRole === ProjectRole.ENGINEER) return Boolean(ctx.isTaskAssignee);
      return false;
    case 'task:change_status':
    case 'report:submit':
    case 'task:close':
      if (isManager) return true;
      if (
        projectRole === ProjectRole.ENGINEER ||
        projectRole === ProjectRole.PROJECT_MEMBER
      ) {
        return Boolean(ctx.isTaskAssignee);
      }
      return false;
    case 'subtask:edit_or_status':
      if (isManager) return true;
      if (
        projectRole === ProjectRole.ENGINEER ||
        projectRole === ProjectRole.PROJECT_MEMBER
      ) {
        // Own means subtask's assignee, or task's assignee when subtask has none
        return Boolean(ctx.isSubtaskAssignee);
      }
      return false;
    case 'timesheet:fill_submit':
      return Boolean(ctx.isSheetOwner);
    default:
      return false;
  }
}

/**
 * BR-40: Refused markup extensions on upload.
 */
export const FORBIDDEN_UPLOAD_EXTENSIONS = new Set([
  'svg',
  'svgz',
  'xml',
  'xhtml',
  'html',
  'htm',
  'xht',
  'mhtml',
  'xsl',
  'xslt',
]);
