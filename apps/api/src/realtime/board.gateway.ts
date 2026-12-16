import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

@WebSocketGateway({
  cors: {
    origin: process.env.APP_URL || 'http://localhost:5173',
    credentials: true,
  },
})
export class BoardGateway {
  @WebSocketServer()
  server!: Server;

  @SubscribeMessage('project:join')
  handleJoinProject(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { projectId: number },
  ) {
    if (payload?.projectId) {
      client.join(`project:${payload.projectId}`);
    }
  }

  @SubscribeMessage('project:leave')
  handleLeaveProject(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { projectId: number },
  ) {
    if (payload?.projectId) {
      client.leave(`project:${payload.projectId}`);
    }
  }

  @SubscribeMessage('user:join')
  handleJoinUser(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { userId: number },
  ) {
    if (payload?.userId) {
      client.join(`user:${payload.userId}`);
    }
  }

  @SubscribeMessage('user:leave')
  handleLeaveUser(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { userId: number },
  ) {
    if (payload?.userId) {
      client.leave(`user:${payload.userId}`);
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
