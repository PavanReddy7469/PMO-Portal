import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { IsInt, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { AuthenticatedUser, CurrentUser } from '../auth/roles.decorator';
import { DeliverablesService } from './deliverables.service';

class SubmitReportDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  link?: string | null;

  @IsOptional()
  @IsInt()
  fileId?: number | null;

  @IsOptional()
  @IsString()
  summary?: string | null;
}

class RejectReportDto {
  @IsString()
  @IsNotEmpty()
  reviewNote!: string;
}

@Controller()
export class DeliverablesController {
  constructor(private readonly deliverables: DeliverablesService) {}

  @Get('projects/:projectId/reports')
  listProjectReports(
    @Param('projectId', ParseIntPipe) projectId: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.deliverables.listProjectReports(projectId, user);
  }

  @Post('tasks/:taskId/reports')
  submitReport(
    @Param('taskId', ParseIntPipe) taskId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SubmitReportDto,
  ) {
    return this.deliverables.submitReport(taskId, user, dto);
  }

  @Post('reports/:id/approve')
  approve(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.deliverables.approveReport(id, user);
  }

  @Post('reports/:id/reject')
  reject(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RejectReportDto,
  ) {
    return this.deliverables.rejectReport(id, user, dto.reviewNote);
  }
}
