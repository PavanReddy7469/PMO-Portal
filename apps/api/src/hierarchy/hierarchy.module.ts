import { Module } from '@nestjs/common';
import { HierarchyService } from './hierarchy.service';
import { HierarchyController } from './hierarchy.controller';
import { ProjectsModule } from '../projects/projects.module';
import { AuditService } from '../common/audit.service';

@Module({
  imports: [ProjectsModule],
  providers: [HierarchyService, AuditService],
  controllers: [HierarchyController],
  exports: [HierarchyService],
})
export class HierarchyModule {}
