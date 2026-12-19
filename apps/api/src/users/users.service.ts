import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AppRole, NotificationPreference, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService, validatePasswordStrength } from '../auth/auth.service';
import { AuditService } from '../common/audit.service';
import { formatUserDisplayName } from '@superbee/shared';
import { AuthenticatedUser } from '../auth/roles.decorator';

export interface CreateUserInput {
  username: string;
  email: string;
  name: string;
  employeeId?: string | null;
  password: string;
  appRole?: AppRole;
  isLdap?: boolean;
}

export interface UpdateUserInput {
  name?: string;
  email?: string;
  employeeId?: string | null;
  appRole?: AppRole;
  isActive?: boolean;
  notificationPreference?: NotificationPreference;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    private readonly audit: AuditService,
  ) {}

  async createUser(actorId: number, input: CreateUserInput) {
    const username = input.username.trim().toLowerCase();
    const email = input.email.trim().toLowerCase();

    if (!username || !email || !input.name.trim()) {
      throw new BadRequestException('Username, email, and name are required.');
    }
    // DA-11: report a duplicate as 409 before any other validation
    const existing = await this.prisma.user.findFirst({
      where: { OR: [{ username }, { email }] },
    });
    if (existing) {
      throw new ConflictException('Username or email already exists.');
    }
    validatePasswordStrength(input.password);

    const passwordHash = await this.authService.hashPassword(input.password);
    const isLdap = Boolean(input.isLdap);

    // BR-35: A new account, other than an LDAP one, must set its own password.
    const mustChangePassword = !isLdap;

    let user;
    try {
      user = await this.prisma.user.create({
        data: {
          username,
          email,
          name: input.name.trim(),
          employeeId: input.employeeId?.trim() || null,
          passwordHash,
          appRole: input.appRole ?? AppRole.USER,
          isLdap,
          mustChangePassword,
          isActive: true,
        },
        select: {
          id: true,
          username: true,
          email: true,
          name: true,
          employeeId: true,
          appRole: true,
          isActive: true,
          mustChangePassword: true,
          isLdap: true,
          notificationPreference: true,
          createdAt: true,
        },
      });
    } catch (err) {
      // Concurrent create of the same username/email (DA-11)
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException('Username or email already exists.');
      }
      throw err;
    }

    await this.audit.log({
      actorId,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: user.id,
      metadata: { username: user.username, appRole: user.appRole },
    });

    return {
      ...user,
      displayName: formatUserDisplayName(user.name, user.employeeId),
    };
  }

  async updateUser(actorId: number, userId: number, input: UpdateUserInput) {
    const existing = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!existing) {
      throw new NotFoundException('User not found.');
    }

    if (userId === actorId) {
      if (input.isActive === false) {
        throw new BadRequestException('You cannot deactivate your own account.');
      }
      if (input.appRole !== undefined && input.appRole !== AppRole.ADMINISTRATOR) {
        throw new BadRequestException('You cannot demote your own administrator role.');
      }
    }

    if (
      existing.appRole === AppRole.ADMINISTRATOR &&
      (input.isActive === false ||
        (input.appRole !== undefined && input.appRole !== AppRole.ADMINISTRATOR))
    ) {
      const activeAdmins = await this.prisma.user.count({
        where: { appRole: AppRole.ADMINISTRATOR, isActive: true },
      });
      if (activeAdmins <= 1) {
        throw new BadRequestException(
          'Cannot deactivate or demote the last active administrator.',
        );
      }
    }

    let updated;
    try {
      updated = await this.prisma.user.update({
        where: { id: userId },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.email !== undefined
            ? { email: input.email.trim().toLowerCase() }
            : {}),
          ...(input.employeeId !== undefined
            ? { employeeId: input.employeeId?.trim() || null }
            : {}),
          ...(input.appRole !== undefined ? { appRole: input.appRole } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.notificationPreference !== undefined
            ? { notificationPreference: input.notificationPreference }
            : {}),
        },
        select: {
          id: true,
          username: true,
          email: true,
          name: true,
          employeeId: true,
          appRole: true,
          isActive: true,
          mustChangePassword: true,
          notificationPreference: true,
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException('Email or username is already in use.');
      }
      throw err;
    }

    if (input.isActive === false) {
      await this.prisma.session.deleteMany({ where: { userId } });
      this.authService.disconnectUser(userId);
    } else if (input.appRole !== undefined) {
      // Live sockets carry the role from connect time; force a fresh handshake
      this.authService.disconnectUser(userId);
    }

    await this.audit.log({
      actorId,
      action: 'USER_UPDATED',
      entityType: 'User',
      entityId: userId,
      metadata: input as unknown as Record<string, unknown>,
    });

    return {
      ...updated,
      displayName: formatUserDisplayName(updated.name, updated.employeeId),
    };
  }

  /**
   * DA-26: an Administrator clears another user's 2FA so they can sign in with
   * their password and enrol again. Refused for your own account, so a hijacked
   * admin session cannot strip its own second factor (see DA-01). Existing
   * sessions and live sockets of the target user are ended, and the action is
   * written to the audit log.
   */
  async resetTwoFactor(actorId: number, userId: number) {
    if (actorId === userId) {
      throw new BadRequestException(
        'You cannot reset your own two-factor authentication. Ask another administrator, or disable it from your account settings.',
      );
    }
    const existing = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!existing) {
      throw new NotFoundException('User not found.');
    }
    const hadTwoFactor = Boolean(existing.twoFactorEnabled || existing.twoFactorSecret);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          twoFactorEnabled: false,
          twoFactorSecret: null,
          twoFactorLastStep: null,
        },
      }),
      this.prisma.session.deleteMany({ where: { userId } }),
    ]);
    this.authService.disconnectUser(userId);
    await this.audit.log({
      actorId,
      action: 'USER_2FA_RESET',
      entityType: 'User',
      entityId: userId,
      metadata: { hadTwoFactor },
    });
    return { ok: true, twoFactorEnabled: false };
  }

  /**
   * BR-35: An Administrator setting someone else's password sets mustChangePassword = true.
   */
  async resetPassword(actorId: number, userId: number, newPassword: string) {
    validatePasswordStrength(newPassword);
    const existing = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!existing) {
      throw new NotFoundException('User not found.');
    }

    const passwordHash = await this.authService.hashPassword(newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          passwordHash,
          mustChangePassword: actorId !== userId,
        },
      }),
      // Invalidate active sessions and API tokens when admin resets password (F-08)
      this.prisma.session.deleteMany({ where: { userId } }),
      this.prisma.apiToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    this.authService.disconnectUser(userId);
    await this.audit.log({
      actorId,
      action: 'USER_PASSWORD_RESET',
      entityType: 'User',
      entityId: userId,
    });

    return { ok: true, mustChangePassword: actorId !== userId };
  }

  /**
   * Section 6.2: People & Roles list.
   * Administrators see every project; other people see only projects they share with that person.
   */
  async listPeopleAndRoles(viewer: AuthenticatedUser) {
    const isAdmin = viewer.appRole === AppRole.ADMINISTRATOR;

    let sharedProjectIds: Set<number> | null = null;
    if (!isAdmin) {
      const myMemberships = await this.prisma.projectMember.findMany({
        where: { userId: viewer.id },
        select: { projectId: true },
      });
      sharedProjectIds = new Set(myMemberships.map((m) => m.projectId));
    }

    const users = await this.prisma.user.findMany({
      orderBy: { name: 'asc' },
      select: {
        id: true,
        username: true,
        email: true,
        name: true,
        employeeId: true,
        appRole: true,
        isActive: true,
        mustChangePassword: true,
        notificationPreference: true,
        projectMemberships: {
          select: {
            role: true,
            project: {
              select: {
                id: true,
                code: true,
                name: true,
                isActive: true,
              },
            },
          },
        },
      },
    });

    return users.map((u) => {
      const visibleProjects = u.projectMemberships
        .filter((m) => !sharedProjectIds || sharedProjectIds.has(m.project.id))
        .map((m) => ({
          projectId: m.project.id,
          code: m.project.code,
          name: m.project.name,
          isActive: m.project.isActive,
          role: m.role,
        }));

      const canSeeDetails =
        isAdmin || u.id === viewer.id || visibleProjects.length > 0;

      return {
        id: u.id,
        username: canSeeDetails ? u.username : null,
        email: canSeeDetails ? u.email : null,
        name: u.name,
        employeeId: u.employeeId,
        displayName: formatUserDisplayName(u.name, u.employeeId),
        appRole: canSeeDetails ? u.appRole : null,
        isActive: canSeeDetails ? u.isActive : null,
        mustChangePassword: isAdmin ? u.mustChangePassword : false,
        notificationPreference:
          isAdmin || u.id === viewer.id ? u.notificationPreference : 'EMAIL',
        projects: visibleProjects,
      };
    });
  }
}
