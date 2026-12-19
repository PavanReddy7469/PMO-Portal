import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiTokenScope, AppRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService, hashToken } from './auth.service';
import { isTrustedProxy } from '../common/proxy-trust';
import {
  ALLOW_MUST_CHANGE_PASSWORD_KEY,
  AuthenticatedUser,
  IS_PUBLIC_KEY,
  REQUIRED_APP_ROLES_KEY,
} from './roles.decorator';

export const SESSION_COOKIE_NAME = 'sb_session';
const SESSION_IDLE_TIMEOUT_MS = 12 * 60 * 60 * 1000; // 12 hours
const ACTIVITY_TOUCH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly basicAttempts = new Map<
    string,
    { count: number; resetAt: number }
  >();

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
      const origin = request.headers?.origin || request.headers?.referer;
      if (!origin && process.env.NODE_ENV !== 'test') {
        throw new ForbiddenException(
          'Missing Origin/Referer on state-changing request.',
        );
      }
      if (origin) {
        const allowedOrigin = new URL(
          process.env.APP_URL || 'http://localhost:5173',
        ).origin;
        let originParsed: URL | null = null;
        try {
          originParsed = new URL(origin);
        } catch {
          originParsed = null;
        }
        const originHost = originParsed?.host ?? '';
        const originVal = originParsed?.origin ?? '';
        // DA-23: X-Forwarded-Host only counts when it came from the trusted proxy
        const forwardedHost =
          isTrustedProxy(request.socket?.remoteAddress)
            ? String(
                request.headers?.['x-forwarded-host'] ||
                  request.headers?.host ||
                  '',
              )
                .split(',')[0]
                .trim()
            : String(request.headers?.host || '').trim();
        const isTunnelPreview =
          process.env.NODE_ENV !== 'production' &&
          originHost.endsWith('.trycloudflare.com');
        const isSameHost = Boolean(forwardedHost) && originHost === forwardedHost;

        if (
          originVal !== allowedOrigin &&
          !isSameHost &&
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
        const lastActive = session.lastActivityAt
          ? new Date(session.lastActivityAt).getTime()
          : Date.now();
        if (Date.now() - lastActive > SESSION_IDLE_TIMEOUT_MS) {
          await this.prisma.session
            .delete({ where: { id: session.id } })
            .catch(() => undefined);
          return null;
        }
        if (Date.now() - lastActive > ACTIVITY_TOUCH_INTERVAL_MS) {
          await this.prisma.session
            .update({
              where: { id: session.id },
              data: { lastActivityAt: new Date() },
            })
            .catch(() => undefined);
        }
        return this.toAuthUser(session.user, 'session');
      }
    }

    // 2. Check Authorization header (Bearer API token only; Basic auth is disabled & throttled)
    const authHeader: string | undefined = request.headers?.authorization;
    if (!authHeader) {
      return null;
    }

    if (authHeader.startsWith('Basic ')) {
      const ip = String(request.ip || 'local');
      const now = Date.now();
      const entry = this.basicAttempts.get(ip);
      if (!entry || entry.resetAt <= now) {
        this.basicAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
      } else {
        entry.count += 1;
        if (entry.count >= 5) {
          throw new ForbiddenException(
            'Too many failed authentication attempts. HTTP Basic authentication is disabled.',
          );
        }
      }
      throw new UnauthorizedException('HTTP Basic authentication is disabled.');
    }

    if (authHeader.startsWith('Bearer ')) {
      const rawToken = authHeader.slice(7).trim();
      const apiToken = await this.prisma.apiToken.findUnique({
        where: { tokenHash: hashToken(rawToken) },
        include: { user: true },
      });
      if (
        apiToken &&
        !apiToken.revokedAt &&
        (!apiToken.expiresAt || apiToken.expiresAt > new Date()) &&
        apiToken.user.isActive
      ) {
        const method = String(request.method || 'GET').toUpperCase();
        if (
          apiToken.scope === ApiTokenScope.READ_ONLY &&
          !['GET', 'HEAD', 'OPTIONS'].includes(method)
        ) {
          throw new ForbiddenException(
            'Read-only API token cannot perform write operations.',
          );
        }
        await this.prisma.apiToken.update({
          where: { id: apiToken.id },
          data: {
            lastUsedAt: new Date(),
            lastUsedIp: request.ip ?? null,
          },
        });
        return this.toAuthUser(apiToken.user, 'api_token');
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
