import { forwardRef, Global, Module } from '@nestjs/common';
import { BoardGateway } from './board.gateway';
import { ProjectsModule } from '../projects/projects.module';
import { AuthModule } from '../auth/auth.module';

// BoardGateway needs ProjectsService (DA-03: project room access checks) and
// AuthService (DA-02: disconnect sockets when a session ends). Both modules
// must be imported here; the gateway refuses to start without them.
@Global()
@Module({
  imports: [forwardRef(() => ProjectsModule), forwardRef(() => AuthModule)],
  providers: [BoardGateway],
  exports: [BoardGateway],
})
export class RealtimeModule {}
