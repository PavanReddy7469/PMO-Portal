import { forwardRef, Global, Module } from '@nestjs/common';
import { BoardGateway } from './board.gateway';
import { ProjectsModule } from '../projects/projects.module';

@Global()
@Module({
  imports: [forwardRef(() => ProjectsModule)],
  providers: [BoardGateway],
  exports: [BoardGateway],
})
export class RealtimeModule {}
