import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateNested,
  MaxLength,
} from 'class-validator';
import { Response } from 'express';
import { AuthenticatedUser, CurrentUser } from '../auth/roles.decorator';
import { TimesheetsService } from './timesheets.service';

class TimeEntryDto {
  @IsInt()
  taskId!: number;

  @IsString()
  @MaxLength(40)
  workDate!: string;

  @IsNotEmpty()
  hours!: string | number;

  @IsOptional()
  @IsBoolean()
  billable?: boolean;

  @IsOptional()
  @IsString()
  note?: string;
}

class SaveEntriesDto {
  @IsString()
  @MaxLength(40)
  weekStart!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TimeEntryDto)
  entries!: TimeEntryDto[];
}

class ReviewTimesheetDto {
  @IsEnum(['APPROVED', 'REJECTED'])
  decision!: 'APPROVED' | 'REJECTED';

  @IsOptional()
  @IsString()
  note?: string;
}

@Controller()
export class TimesheetsController {
  constructor(private readonly timesheets: TimesheetsService) {}

  @Get('projects/:projectId/timesheets')
  getWeek(
    @Param('projectId', ParseIntPipe) projectId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Query('weekStart') weekStart: string,
  ) {
    return this.timesheets.getOrCreateWeekSheet(
      projectId,
      user,
      weekStart || new Date().toISOString().slice(0, 10),
    );
  }

  @Put('projects/:projectId/timesheets')
  saveEntries(
    @Param('projectId', ParseIntPipe) projectId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SaveEntriesDto,
  ) {
    return this.timesheets.saveEntries(
      projectId,
      user,
      dto.weekStart,
      dto.entries,
    );
  }

  @Post('timesheets/:id/submit')
  submit(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.timesheets.submitSheet(id, user);
  }

  @Get('projects/:projectId/timesheets/pending')
  pending(
    @Param('projectId', ParseIntPipe) projectId: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.timesheets.listPendingApprovals(projectId, user);
  }

  @Post('timesheets/:id/review')
  review(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReviewTimesheetDto,
  ) {
    return this.timesheets.reviewSheet(id, user, dto.decision, dto.note);
  }

  @Get('projects/:projectId/timesheets/export.csv')
  async exportCsv(
    @Param('projectId', ParseIntPipe) projectId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    const csv = await this.timesheets.exportProjectCsv(projectId, user);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="project-${projectId}-timesheets.csv"`,
    );
    res.send(csv);
  }
}
