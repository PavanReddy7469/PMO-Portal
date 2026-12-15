import { Module } from '@nestjs/common';
import { TimesheetsService } from './timesheets.service';
import { TimesheetsController } from './timesheets.controller';
import { ProjectsModule } from '../projects/projects.module';
import { AuditService } from '../common/audit.service';

@Module({
  imports: [ProjectsModule],
  providers: [TimesheetsService, AuditService],
  controllers: [TimesheetsController],
  exports: [TimesheetsService],
})
export class TimesheetsModule {}
