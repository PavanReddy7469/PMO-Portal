import { Module } from '@nestjs/common';
import { TasksService } from './tasks.service';
import { TasksController } from './tasks.controller';
import { ProjectsModule } from '../projects/projects.module';
import { DependenciesModule } from '../dependencies/dependencies.module';
import { AuditService } from '../common/audit.service';

@Module({
  imports: [ProjectsModule, DependenciesModule],
  providers: [TasksService, AuditService],
  controllers: [TasksController],
  exports: [TasksService],
})
export class TasksModule {}
