import { forwardRef, Inject, Logger, OnModuleInit } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { AuthService, hashToken } from '../auth/auth.service';
import { SESSION_COOKIE_NAME } from '../auth/auth.guard';
import { isAllowedPeer, isTrustedProxy } from '../common/proxy-trust';

const SESSION_IDLE_TIMEOUT_MS = 12 * 60 * 60 * 1000; // keep in step with AuthGuard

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
export class BoardGateway
  implements OnGatewayInit, OnGatewayConnection, OnModuleInit
{
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(BoardGateway.name);

  // Dependencies are required (not @Optional): if a module import is missing,
  // Nest must fail at startup instead of silently disabling DA-02 / DA-03.
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => ProjectsService))
    private readonly projectsService: ProjectsService,
    @Inject(forwardRef(() => AuthService))
    private readonly authService?: AuthService,
  ) {}

  onModuleInit() {
    if (!this.authService) {
      throw new Error(
        'BoardGateway: AuthService is not injectable. RealtimeModule must import AuthModule (DA-02).',
      );
    }
    this.authService.registerGateway(this);
  }

  /** All sockets authenticated as this user, whatever rooms they joined or left. */
  private async socketsOfUser(userId: number) {
    if (!this.server) return [];
    const sockets = await this.server.fetchSockets();
    return sockets.filter((s) => s.data?.user?.id === userId);
  }

  /**
   * DA-02: end every live socket of a user (logout, password change/reset,
   * deactivation, session revocation, role change). Matches on the socket's
   * authenticated user id, so a client cannot dodge it by leaving its room.
   */
  disconnectUser(userId: number): void {
    if (!this.server) return;
    this.server.in(`user:${userId}`).disconnectSockets(true);
    void this.socketsOfUser(userId)
      .then((sockets) => sockets.forEach((s) => s.disconnect(true)))
      .catch((err) => this.logger.warn(`disconnectUser(${userId}) failed: ${err}`));
  }

  /** Stop project events for a user removed from a project. */
  async removeUserFromProject(userId: number, projectId: number): Promise<void> {
    const room = `project:${projectId}`;
    for (const s of await this.socketsOfUser(userId)) {
      s.leave(room);
    }
  }

  /** Re-check every socket in a project room (e.g. after the project became private). */
  async revalidateProjectRoom(projectId: number): Promise<void> {
    if (!this.server) return;
    const room = `project:${projectId}`;
    const sockets = await this.server.in(room).fetchSockets();
    for (const s of sockets) {
      const user = s.data?.user;
      try {
        if (!user) throw new Error('unauthenticated');
        await this.projectsService.assertProjectAccess(projectId, user);
      } catch {
        s.leave(room);
      }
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
    // DA-23: X-Forwarded-Host only counts when it came from the trusted proxy
    const forwardedHost =
      isTrustedProxy(client.conn?.remoteAddress ?? client.handshake?.address)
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

  /**
   * DA-14: check Origin and credentials in Socket.IO middleware, before the
   * connection is accepted. Rejected clients get connect_error and never see
   * a (brief) connected state or any event.
   */
  afterInit(server: Server) {
    server.use((socket, next) => {
      // DA-23 / REQUIRE_PROXY: sockets must also arrive through the proxy
      if (!isAllowedPeer(socket.conn?.remoteAddress ?? socket.handshake?.address)) {
        return next(new Error('Direct access is not allowed'));
      }
      this.resolveUser(socket)
        .then((user) => {
          if (!user) return next(new Error('Unauthorized'));
          socket.data.user = user;
          socket.data.authChecked = true;
          next();
        })
        .catch(() => next(new Error('Unauthorized')));
    });
  }

  async handleConnection(client: Socket) {
    // Normally the middleware above has already authenticated the socket.
    // The promise lets message handlers wait for it either way.
    const ready = (async () => {
      if (!client.data.authChecked) {
        client.data.user = await this.resolveUser(client).catch(() => null);
      }
      const user = client.data.user;
      if (!user) {
        client.disconnect(true);
        return;
      }
      client.join(`user:${user.id}`);
    })();
    client.data.authReady = ready;
    await ready;
  }

  /** Returns the socket's authenticated user, or null (bad origin, no/expired credentials). */
  private async resolveUser(client: Socket): Promise<Record<string, unknown> | null> {
    if (!this.prisma) return null;

    const cookieToken = parseCookieValue(
      client.handshake.headers?.cookie,
      SESSION_COOKIE_NAME,
    );
    if (!this.isAllowedOrigin(client, Boolean(cookieToken))) {
      return null;
    }
    let user: any = null;

    if (cookieToken) {
      const session = await this.prisma.session.findUnique({
        where: { tokenHash: hashToken(cookieToken) },
        include: { user: true },
      });
      const lastActive = session?.lastActivityAt
        ? new Date(session.lastActivityAt).getTime()
        : Date.now();
      if (
        session &&
        session.expiresAt > new Date() &&
        session.user.isActive &&
        Date.now() - lastActive <= SESSION_IDLE_TIMEOUT_MS
      ) {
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
      return null;
    }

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
      authMethod: 'session',
    };
  }

  @SubscribeMessage('project:join')
  async handleJoinProject(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { projectId: number },
  ) {
    await client.data?.authReady;
    const user = client.data?.user;
    if (!user || !client.connected || !payload?.projectId || !this.projectsService) return;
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
  async handleJoinUser(@ConnectedSocket() client: Socket) {
    await client.data?.authReady;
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
