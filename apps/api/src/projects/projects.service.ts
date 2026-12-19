import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Inject,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { AircraftType, AppRole, TaskStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { assertNotBackdated } from '../common/date.util';
import { AuthenticatedUser } from '../auth/roles.decorator';
import { BoardGateway } from '../realtime/board.gateway';
import {
  canPerformAction,
  DEFAULT_PROJECT_COLUMNS,
  formatUserDisplayName,
  ProjectRole,
} from '@superbee/shared';

export interface CreateProjectInput {
  name: string;
  projectType: AircraftType;
  code?: string;
  description?: string;
  ownerId?: number;
  isPrivate?: boolean;
  startDate?: string | null;
  endDate?: string | null;
  templateKey?: string;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string | null;
  isActive?: boolean;
  isPrivate?: boolean;
  startDate?: string | null;
  endDate?: string | null;
  autoReschedule?: boolean;
  autoRenumberPriority?: boolean;
  overdueFlagDays?: number | null;
  overdueFlagColor?: string | null;
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly notifications?: NotificationsService,
    @Inject(forwardRef(() => BoardGateway))
    private readonly gateway?: BoardGateway,
  ) {}

  async getProjectRole(
    projectId: number,
    userId: number,
  ): Promise<string | null> {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
    });
    return member?.role ?? null;
  }

  async assertProjectAccess(
    projectId: number,
    user: AuthenticatedUser,
  ): Promise<string | null> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    });
    if (!project) {
      throw new NotFoundException('Project not found.');
    }
    if (user.appRole === AppRole.ADMINISTRATOR) {
      return ProjectRole.PROJECT_MANAGER;
    }
    const role = await this.getProjectRole(projectId, user.id);
    // BR-33: An unrecognized role grants no permissions
    if (!role || !Object.values(ProjectRole).includes(role as ProjectRole)) {
      throw new ForbiddenException('You do not have access to this project.');
    }
    return role;
  }

  /**
   * BR-02: Validate or auto-generate project code (<TYPE><2 digits>, e.g., MC01).
   */
  async resolveProjectCode(
    projectType: AircraftType,
    rawCode?: string,
  ): Promise<string> {
    if (!Object.values(AircraftType).includes(projectType)) {
      throw new BadRequestException(
        'Aircraft type is required (MC, FW, or HI) (BR-01).',
      );
    }

    if (rawCode && rawCode.trim() !== '') {
      const normalized = rawCode.replace(/\s+/g, '').toUpperCase();
      const pattern = new RegExp(`^${projectType}\\d{2}$`);
      if (!pattern.test(normalized)) {
        throw new BadRequestException(
          `Project code must be ${projectType} followed by two digits (e.g. ${projectType}01) (BR-02).`,
        );
      }
      const existing = await this.prisma.project.findUnique({
        where: { code: normalized },
      });
      if (existing) {
        throw new ConflictException(
          `Project code ${normalized} is already in use (BR-02).`,
        );
      }
      return normalized;
    }

    // Auto-assign next free number 01..99 for this aircraft type
    const existingCodes = await this.prisma.project.findMany({
      where: {
        code: { startsWith: projectType },
      },
      select: { code: true },
    });
    const used = new Set(existingCodes.map((p) => p.code));

    for (let i = 1; i <= 99; i++) {
      const candidate = `${projectType}${String(i).padStart(2, '0')}`;
      if (!used.has(candidate)) {
        return candidate;
      }
    }

    throw new ConflictException(
      `All 99 project codes for ${projectType} are already in use (BR-02).`,
    );
  }

  async createProject(actor: AuthenticatedUser, input: CreateProjectInput) {
    if (
      actor.appRole === AppRole.USER &&
      !input.isPrivate
    ) {
      // Per Section 5: User role can create private projects; Managers/Admins create shared projects.
      // Allow creation if private, or if Manager/Admin.
      throw new ForbiddenException(
        'Only Administrators or Managers can create shared projects.',
      );
    }

    if (!input.name || !input.name.trim()) {
      throw new BadRequestException('Project name is required.');
    }

    // BR-01
    if (!input.projectType || !Object.values(AircraftType).includes(input.projectType)) {
      throw new BadRequestException(
        'Creating a project without an aircraft type (MC, FW, HI) is refused (BR-01).',
      );
    }

    // BR-02
    const code = await this.resolveProjectCode(input.projectType, input.code);

    // BR-05
    const startDate = assertNotBackdated(input.startDate, null, 'startDate');
    const endDate = assertNotBackdated(input.endDate, null, 'endDate');

    // BR-04: Chosen owner (if exists) becomes Project Manager; otherwise creator.
    let ownerId = actor.id;
    const canAssignOwner =
      actor.appRole === AppRole.ADMINISTRATOR ||
      actor.appRole === AppRole.MANAGER;
    if (canAssignOwner && input.ownerId && input.ownerId !== actor.id) {
      const chosen = await this.prisma.user.findUnique({
        where: { id: input.ownerId },
      });
      if (chosen && chosen.isActive) {
        ownerId = chosen.id;
      }
    }

    const project = await this.prisma.project.create({
      data: {
        name: input.name.trim(),
        code,
        projectType: input.projectType,
        description: input.description?.trim() || null,
        ownerId,
        isPrivate: Boolean(input.isPrivate),
        priorityDefault: 5, // BR-04: P1..P10 with P5 default
        startDate: startDate ?? null,
        endDate: endDate ?? null,
        columns: {
          create: DEFAULT_PROJECT_COLUMNS.map((c) => ({
            name: c.name,
            status: c.status as TaskStatus,
            position: c.position,
          })),
        },
        members: {
          create: [
            { userId: ownerId, role: ProjectRole.PROJECT_MANAGER },
            ...(ownerId !== actor.id
              ? [{ userId: actor.id, role: ProjectRole.PROJECT_MANAGER }]
              : []),
          ],
        },
      },
      include: {
        columns: { orderBy: { position: 'asc' } },
        members: {
          include: {
            user: {
              select: { id: true, name: true, employeeId: true, username: true },
            },
          },
        },
      },
    });

    await this.audit.log({
      actorId: actor.id,
      action: 'PROJECT_CREATED',
      entityType: 'Project',
      entityId: project.id,
      metadata: { code: project.code, projectType: project.projectType, templateKey: input.templateKey },
    });

    if (input.templateKey) {
      const templates: Record<string, Array<{ milestone: string; lists: string[] }>> = {
        UAV_FLIGHT: [
          { milestone: 'M1: Airframe & Propulsion Readiness', lists: ['Airframe Assembly', 'Propulsion & Battery Bench'] },
          { milestone: 'M2: Flight Test & Telemetry Sign-off', lists: ['Ground Control & Telemetry', 'Flight Readiness & Trials'] },
        ],
        FIRMWARE_RELEASE: [
          { milestone: 'M1: Architecture & Core Drivers', lists: ['Core Firmware', 'Sensor Integration'] },
          { milestone: 'M2: HIL Testing & Release Gate', lists: ['HIL & QA Verification', 'Release Documentation'] },
        ],
        HARDWARE_SPRINT: [
          { milestone: 'M1: CAD & BOM Freeze', lists: ['Mechanical CAD', 'Procurement & BOM'] },
          { milestone: 'M2: Prototype Fabrication & QC', lists: ['Assembly & Wiring', 'QA & Sign-off'] },
        ],
      };
      const blueprint = templates[input.templateKey];
      if (blueprint && this.prisma.milestone?.create && this.prisma.taskList?.create) {
        for (let i = 0; i < blueprint.length; i++) {
          const item = blueprint[i];
          const ms = await this.prisma.milestone.create({
            data: { projectId: project.id, title: item.milestone, position: i },
          });
          for (let j = 0; j < item.lists.length; j++) {
            await this.prisma.taskList.create({
              data: { projectId: project.id, milestoneId: ms.id, title: item.lists[j], position: j },
            });
          }
        }
      }
    }

    return project;
  }

  async listProjects(user: AuthenticatedUser, filter?: 'all' | 'active' | 'archived') {
    const where: any = {};
    if (filter === 'active') where.isActive = true;
    if (filter === 'archived') where.isActive = false;

    if (user.appRole !== AppRole.ADMINISTRATOR) {
      where.members = {
        some: {
          userId: user.id,
          role: { in: Object.values(ProjectRole) },
        },
      };
    }

    const projects = await this.prisma.project.findMany({
      where,
      orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
      include: {
        owner: {
          select: { id: true, name: true, employeeId: true },
        },
        members: {
          where: { userId: user.id },
          select: { role: true },
        },
        _count: {
          select: { tasks: true, members: true },
        },
      },
    });

    const openTaskCounts = await this.prisma.task.groupBy({
      by: ['projectId'],
      where: {
        projectId: { in: projects.map((p) => p.id) },
        isActive: true,
      },
      _count: { _all: true },
    });
    const openMap = new Map(
      openTaskCounts.map((r) => [r.projectId, r._count._all]),
    );

    return projects.map((p) => ({
      id: p.id,
      name: p.name,
      code: p.code,
      projectType: p.projectType,
      description: p.description,
      isActive: p.isActive,
      isPrivate: p.isPrivate,
      startDate: p.startDate,
      endDate: p.endDate,
      owner: p.owner
        ? {
            ...p.owner,
            displayName: formatUserDisplayName(p.owner.name, p.owner.employeeId),
          }
        : null,
      myRole:
        user.appRole === AppRole.ADMINISTRATOR
          ? ProjectRole.PROJECT_MANAGER
          : p.members[0]?.role ?? null,
      totalTasks: p._count.tasks,
      openTasks: openMap.get(p.id) ?? 0,
      memberCount: p._count.members,
    }));
  }

  async getProject(projectId: number, user: AuthenticatedUser) {
    const myRole = await this.assertProjectAccess(projectId, user);
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        owner: { select: { id: true, name: true, employeeId: true } },
        columns: { orderBy: { position: 'asc' } },
      },
    });
    if (!project) throw new NotFoundException('Project not found.');
    return {
      ...project,
      myRole,
      owner: project.owner
        ? {
            ...project.owner,
            displayName: formatUserDisplayName(
              project.owner.name,
              project.owner.employeeId,
            ),
          }
        : null,
    };
  }

  async updateProject(
    projectId: number,
    user: AuthenticatedUser,
    input: UpdateProjectInput,
  ) {
    const myRole = await this.assertProjectAccess(projectId, user);

    // Project settings & rename/archive require Project Manager or Admin
    const isSettingsEdit =
      input.autoReschedule !== undefined ||
      input.autoRenumberPriority !== undefined ||
      input.overdueFlagDays !== undefined ||
      input.overdueFlagColor !== undefined;

    const requiredAction = isSettingsEdit ? 'project:settings' : 'project:settings';
    if (
      !canPerformAction(requiredAction, {
        appRole: user.appRole,
        projectRole: myRole,
      })
    ) {
      throw new ForbiddenException(
        'Only Administrators or Project Managers can modify project settings.',
      );
    }

    const existing = await this.prisma.project.findUnique({
      where: { id: projectId },
    });
    if (!existing) throw new NotFoundException('Project not found.');

    // BR-05: No backdating on project dates; BR-03: code is not re-validated on edit
    const startDate = assertNotBackdated(
      input.startDate,
      existing.startDate,
      'startDate',
    );
    const endDate = assertNotBackdated(
      input.endDate,
      existing.endDate,
      'endDate',
    );

    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined
          ? { description: input.description?.trim() || null }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.isPrivate !== undefined ? { isPrivate: input.isPrivate } : {}),
        ...(startDate !== undefined ? { startDate } : {}),
        ...(endDate !== undefined ? { endDate } : {}),
        ...(input.autoReschedule !== undefined
          ? { autoReschedule: input.autoReschedule }
          : {}),
        ...(input.autoRenumberPriority !== undefined
          ? { autoRenumberPriority: input.autoRenumberPriority }
          : {}),
        ...(input.overdueFlagDays !== undefined
          ? { overdueFlagDays: input.overdueFlagDays }
          : {}),
        ...(input.overdueFlagColor !== undefined
          ? { overdueFlagColor: input.overdueFlagColor }
          : {}),
      },
    });

    await this.audit.log({
      actorId: user.id,
      action: 'PROJECT_UPDATED',
      entityType: 'Project',
      entityId: projectId,
      metadata: input as unknown as Record<string, unknown>,
    });

    // A project that became private must stop streaming to non-members
    if (input.isPrivate === true && !existing.isPrivate) {
      await this.gateway?.revalidateProjectRoom(projectId);
    }

    return updated;
  }

  // --- Members Panel (BR-30, BR-31, BR-33) ---

  async listMembers(projectId: number, user: AuthenticatedUser) {
    const myRole = await this.assertProjectAccess(projectId, user);

    const members = await this.prisma.projectMember.findMany({
      where: { projectId },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            email: true,
            name: true,
            employeeId: true,
            appRole: true,
            isActive: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return {
      canManage: canPerformAction('project:members', {
        appRole: user.appRole,
        projectRole: myRole,
      }),
      members: members.map((m) => ({
        userId: m.userId,
        role: m.role,
        username: m.user.username,
        email: m.user.email,
        name: m.user.name,
        employeeId: m.user.employeeId,
        displayName: formatUserDisplayName(m.user.name, m.user.employeeId),
        appRole: m.user.appRole,
        isActive: m.user.isActive,
      })),
    };
  }

  async addMember(
    projectId: number,
    actor: AuthenticatedUser,
    targetUserId: number,
    role: string,
  ) {
    const myRole = await this.assertProjectAccess(projectId, actor);
    if (
      !canPerformAction('project:members', {
        appRole: actor.appRole,
        projectRole: myRole,
      })
    ) {
      throw new ForbiddenException(
        'Only managers may add project members (BR-30).',
      );
    }

    // BR-31: Role must be one the project defines
    if (!Object.values(ProjectRole).includes(role as ProjectRole)) {
      throw new BadRequestException(`Invalid project role: ${role} (BR-31).`);
    }

    // BR-31: Target must be an active person
    const targetUser = await this.prisma.user.findUnique({
      where: { id: targetUserId },
    });
    if (!targetUser || !targetUser.isActive) {
      throw new BadRequestException(
        'Cannot add an inactive or non-existent user (BR-31).',
      );
    }

    // BR-31: Must not already be on the project
    const existing = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: targetUserId } },
    });
    if (existing) {
      throw new ConflictException(
        'User is already a member of this project (BR-31).',
      );
    }

    const member = await this.prisma.projectMember.create({
      data: {
        projectId,
        userId: targetUserId,
        role,
      },
    });

    await this.audit.log({
      actorId: actor.id,
      action: 'PROJECT_MEMBER_ADDED',
      entityType: 'Project',
      entityId: projectId,
      metadata: { targetUserId, role },
    });

    if (targetUserId !== actor.id) {
      await this.notifications?.createInAppNotification?.(
        targetUserId,
        'Added to project',
        `${actor.name} added you to a project as ${role.replace(/_/g, ' ').toLowerCase()}.`,
        `/projects/${projectId}`,
      );
    }

    return member;
  }

  async updateMemberRole(
    projectId: number,
    actor: AuthenticatedUser,
    targetUserId: number,
    role: string,
  ) {
    const myRole = await this.assertProjectAccess(projectId, actor);
    if (
      !canPerformAction('project:members', {
        appRole: actor.appRole,
        projectRole: myRole,
      })
    ) {
      throw new ForbiddenException(
        'Only managers may change project member roles (BR-30).',
      );
    }

    if (!Object.values(ProjectRole).includes(role as ProjectRole)) {
      throw new BadRequestException(`Invalid project role: ${role} (BR-31).`);
    }

    // BR-31: Changing your own role is refused unless you are an Administrator
    if (
      targetUserId === actor.id &&
      actor.appRole !== AppRole.ADMINISTRATOR
    ) {
      throw new ForbiddenException(
        'You cannot change your own project role unless you are an Administrator (BR-31).',
      );
    }

    const existing = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: targetUserId } },
    });
    if (!existing) {
      throw new NotFoundException('Project member not found.');
    }

    const updated = await this.prisma.projectMember.update({
      where: { projectId_userId: { projectId, userId: targetUserId } },
      data: { role },
    });

    await this.audit.log({
      actorId: actor.id,
      action: 'PROJECT_MEMBER_ROLE_CHANGED',
      entityType: 'Project',
      entityId: projectId,
      metadata: { targetUserId, oldRole: existing.role, newRole: role },
    });

    if (targetUserId !== actor.id) {
      await this.notifications?.createInAppNotification?.(
        targetUserId,
        'Project role updated',
        `${actor.name} updated your project role to ${role.replace(/_/g, ' ').toLowerCase()}.`,
        `/projects/${projectId}`,
      );
    }

    return updated;
  }

  async removeMember(
    projectId: number,
    actor: AuthenticatedUser,
    targetUserId: number,
  ) {
    const myRole = await this.assertProjectAccess(projectId, actor);
    if (
      !canPerformAction('project:members', {
        appRole: actor.appRole,
        projectRole: myRole,
      })
    ) {
      throw new ForbiddenException(
        'Only managers may remove project members (BR-30).',
      );
    }

    // BR-31: Removing yourself is refused
    if (targetUserId === actor.id) {
      throw new ForbiddenException(
        'You cannot remove yourself from a project (BR-31).',
      );
    }

    const existing = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: targetUserId } },
    });
    if (!existing) {
      throw new NotFoundException('Project member not found.');
    }

    await this.prisma.projectMember.delete({
      where: { projectId_userId: { projectId, userId: targetUserId } },
    });
    // Stop live project events for the removed member's open sockets
    await this.gateway?.removeUserFromProject(targetUserId, projectId);

    await this.audit.log({
      actorId: actor.id,
      action: 'PROJECT_MEMBER_REMOVED',
      entityType: 'Project',
      entityId: projectId,
      metadata: { targetUserId, previousRole: existing.role },
    });

    return { ok: true };
  }
}
