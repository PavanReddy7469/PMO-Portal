import { Module } from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { ProjectsController } from './projects.controller';
import { AuditService } from '../common/audit.service';

@Module({
  providers: [ProjectsService, AuditService],
  controllers: [ProjectsController],
  exports: [ProjectsService],
})
export class ProjectsModule {}
