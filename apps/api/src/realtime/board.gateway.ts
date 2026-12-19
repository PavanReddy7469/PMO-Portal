import { forwardRef, Inject, OnModuleInit, Optional } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { AuthService, hashToken } from '../auth/auth.service';
import { SESSION_COOKIE_NAME } from '../auth/auth.guard';

function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

@WebSocketGateway({
  cors: {
    origin: process.env.APP_URL || 'http://localhost:5173',
    credentials: true,
  },
})
export class BoardGateway implements OnGatewayConnection, OnModuleInit {
  @WebSocketServer()
  server!: Server;

  constructor(
    @Optional() private readonly prisma?: PrismaService,
    @Optional()
    @Inject(forwardRef(() => ProjectsService))
    private readonly projectsService?: ProjectsService,
    @Optional()
    @Inject(forwardRef(() => AuthService))
    private readonly authService?: AuthService,
  ) {}

  onModuleInit() {
    this.authService?.registerGateway(this);
  }

  disconnectUser(userId: number) {
    if (this.server) {
      this.server.in(`user:${userId}`).disconnectSockets(true);
    }
  }

  private isAllowedOrigin(client: Socket, hasCookie: boolean): boolean {
    const origin = client.handshake.headers?.origin as string | undefined;
    if (!origin) {
      return !(hasCookie && process.env.NODE_ENV === 'production');
    }
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      return false;
    }
    const allowedOrigin = new URL(
      process.env.APP_URL || 'http://localhost:5173',
    ).origin;
    const forwardedHost =
      process.env.TRUST_PROXY === 'true'
        ? String(
            client.handshake.headers?.['x-forwarded-host'] ||
              client.handshake.headers?.host ||
              '',
          )
            .split(',')[0]
            .trim()
        : String(client.handshake.headers?.host || '').trim();
    const isTunnelPreview =
      process.env.NODE_ENV !== 'production' &&
      parsed.host.endsWith('.trycloudflare.com');
    const isSameHost = Boolean(forwardedHost) && parsed.host === forwardedHost;
    return parsed.origin === allowedOrigin || isSameHost || isTunnelPreview;
  }

  async handleConnection(client: Socket) {
    if (!this.prisma) {
      client.disconnect(true);
      return;
    }

    try {
      const cookieToken = parseCookieValue(
        client.handshake.headers?.cookie,
        SESSION_COOKIE_NAME,
      );
      if (!this.isAllowedOrigin(client, Boolean(cookieToken))) {
        client.disconnect(true);
        return;
      }
      let user: any = null;

      if (cookieToken) {
        const session = await this.prisma.session.findUnique({
          where: { tokenHash: hashToken(cookieToken) },
          include: { user: true },
        });
        if (session && session.expiresAt > new Date() && session.user.isActive) {
          user = session.user;
        }
      }

      if (!user) {
        const authHeader = client.handshake.headers?.authorization;
        const bearer = authHeader?.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : null;
        if (bearer) {
          const apiToken = await this.prisma.apiToken.findUnique({
            where: { tokenHash: hashToken(bearer) },
            include: { user: true },
          });
          if (
            apiToken &&
            !apiToken.revokedAt &&
            (!apiToken.expiresAt || apiToken.expiresAt > new Date()) &&
            apiToken.user.isActive
          ) {
            user = apiToken.user;
          }
        }
      }

      if (!user || user.mustChangePassword) {
        client.disconnect(true);
        return;
      }

      client.data.user = {
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.name,
        employeeId: user.employeeId,
        appRole: user.appRole,
        mustChangePassword: user.mustChangePassword,
        twoFactorEnabled: user.twoFactorEnabled,
        isLdap: user.isLdap,
        authMethod: 'session',
      };
      client.join(`user:${user.id}`);
    } catch {
      client.disconnect(true);
    }
  }

  @SubscribeMessage('project:join')
  async handleJoinProject(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { projectId: number },
  ) {
    const user = client.data?.user;
    if (!user || !payload?.projectId || !this.projectsService) return;
    try {
      await this.projectsService.assertProjectAccess(Number(payload.projectId), user);
      client.join(`project:${Number(payload.projectId)}`);
    } catch {
      // Unauthorized room join ignored
    }
  }

  @SubscribeMessage('project:leave')
  handleLeaveProject(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { projectId: number },
  ) {
    if (payload?.projectId) {
      client.leave(`project:${Number(payload.projectId)}`);
    }
  }

  @SubscribeMessage('user:join')
  handleJoinUser(@ConnectedSocket() client: Socket) {
    const user = client.data?.user;
    if (user?.id) {
      client.join(`user:${user.id}`);
    }
  }

  @SubscribeMessage('user:leave')
  handleLeaveUser(@ConnectedSocket() client: Socket) {
    const user = client.data?.user;
    if (user?.id) {
      client.leave(`user:${user.id}`);
    }
  }

  emitProjectEvent(
    projectId: number,
    event: 'task:created' | 'task:updated' | 'task:moved' | 'task:deleted',
    data: unknown,
  ) {
    if (this.server) {
      this.server.to(`project:${projectId}`).emit(event, data);
    }
  }

  emitUserNotification(userId: number, notification: unknown) {
    if (this.server) {
      this.server.to(`user:${userId}`).emit('notification:new', notification);
    }
  }
}
