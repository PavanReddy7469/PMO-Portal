import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService, hashToken } from './auth.service';
import {
  ALLOW_MUST_CHANGE_PASSWORD_KEY,
  AuthenticatedUser,
  IS_PUBLIC_KEY,
  REQUIRED_APP_ROLES_KEY,
} from './roles.decorator';

export const SESSION_COOKIE_NAME = 'sb_session';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = await this.authenticateRequest(request);
    if (!user) {
      throw new UnauthorizedException('Authentication required.');
    }

    // CSRF Origin protection for cookie-authenticated state-changing requests
    if (
      user.authMethod === 'session' &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(
        (request.method || '').toUpperCase(),
      )
    ) {
      const origin = request.headers?.origin;
      if (origin) {
        const allowedOrigin = new URL(
          process.env.APP_URL || 'http://localhost:5173',
        ).origin;
        let originHost = '';
        try {
          originHost = new URL(origin).host;
        } catch {
          originHost = '';
        }
        const forwardedHost = String(
          request.headers?.['x-forwarded-host'] || request.headers?.host || '',
        )
          .split(',')[0]
          .trim();
        const isTunnelPreview =
          process.env.NODE_ENV !== 'production' &&
          originHost.endsWith('.trycloudflare.com');
        const isSameForwardedHost =
          Boolean(forwardedHost) && originHost === forwardedHost;

        if (
          origin !== allowedOrigin &&
          !isSameForwardedHost &&
          !isTunnelPreview
        ) {
          throw new ForbiddenException(
            'Cross-origin state-changing request refused.',
          );
        }
      }
    }

    request.user = user;

    // BR-36: While mustChangePassword is set, refuse all web/API routes
    // except change-password, logout, and me.
    const allowMustChange = this.reflector.getAllAndOverride<boolean>(
      ALLOW_MUST_CHANGE_PASSWORD_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (user.mustChangePassword && !allowMustChange) {
      throw new ForbiddenException({
        code: 'MUST_CHANGE_PASSWORD',
        message: 'You must change your password before continuing (BR-36).',
      });
    }

    const requiredRoles = this.reflector.getAllAndOverride<AppRole[]>(
      REQUIRED_APP_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (requiredRoles && requiredRoles.length > 0) {
      if (!requiredRoles.includes(user.appRole)) {
        throw new ForbiddenException('Insufficient application permissions.');
      }
    }

    return true;
  }

  private async authenticateRequest(
    request: any,
  ): Promise<AuthenticatedUser | null> {
    // 1. Check session cookie
    const sessionToken = request.cookies?.[SESSION_COOKIE_NAME];
    if (sessionToken) {
      const session = await this.prisma.session.findUnique({
        where: { tokenHash: hashToken(sessionToken) },
        include: { user: true },
      });
      if (
        session &&
        session.expiresAt > new Date() &&
        session.user.isActive
      ) {
        return this.toAuthUser(session.user, 'session');
      }
    }

    // 2. Check Authorization header (Bearer API token or Basic auth)
    const authHeader: string | undefined = request.headers?.authorization;
    if (!authHeader) {
      return null;
    }

    if (authHeader.startsWith('Bearer ')) {
      const rawToken = authHeader.slice(7).trim();
      const apiToken = await this.prisma.apiToken.findUnique({
        where: { tokenHash: hashToken(rawToken) },
        include: { user: true },
      });
      if (apiToken && !apiToken.revokedAt && apiToken.user.isActive) {
        await this.prisma.apiToken.update({
          where: { id: apiToken.id },
          data: { lastUsedAt: new Date() },
        });
        return this.toAuthUser(apiToken.user, 'api_token');
      }
    }

    if (authHeader.startsWith('Basic ')) {
      const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
      const sepIndex = decoded.indexOf(':');
      if (sepIndex === -1) return null;
      const username = decoded.slice(0, sepIndex).trim().toLowerCase();
      const secret = decoded.slice(sepIndex + 1);

      const user = await this.prisma.user.findUnique({ where: { username } });
      if (!user || !user.isActive) return null;

      // BR-37: A person with two-factor enabled can use the API only with an API key, not their password
      if (user.twoFactorEnabled) {
        throw new UnauthorizedException(
          'Users with two-factor authentication enabled must use an API token (BR-37).',
        );
      }

      const valid = await this.authService.verifyPassword(
        user.passwordHash,
        secret,
      );
      if (valid) {
        return this.toAuthUser(user, 'basic');
      }
    }

    return null;
  }

  private toAuthUser(
    user: any,
    authMethod: 'session' | 'api_token' | 'basic',
  ): AuthenticatedUser {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      name: user.name,
      employeeId: user.employeeId,
      appRole: user.appRole,
      mustChangePassword: user.mustChangePassword,
      twoFactorEnabled: user.twoFactorEnabled,
      isLdap: user.isLdap,
      authMethod,
    };
  }
}
