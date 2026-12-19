import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../auth/roles.decorator';
import { AnalyticsService } from './analytics.service';

@Controller()
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('dashboard/home')
  home(
    @CurrentUser() user: AuthenticatedUser,
    @Query('projectId') projectId?: string,
  ) {
    return this.analytics.getHomeDashboard(
      user,
      projectId ? Number(projectId) : undefined,
    );
  }

  @Get('projects/:projectId/dashboard')
  projectDashboard(
    @Param('projectId', ParseIntPipe) projectId: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.analytics.getProjectDashboard(projectId, user);
  }

  @Get('projects/:projectId/tree')
  taskTree(
    @Param('projectId', ParseIntPipe) projectId: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.analytics.getTaskTree(projectId, user);
  }

  @Get('search')
  search(
    @CurrentUser() user: AuthenticatedUser,
    @Query('q') q?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.analytics.searchTasks(user, { q, startDate, endDate });
  }

  @Get('calendar')
  calendar(
    @CurrentUser() user: AuthenticatedUser,
    @Query('projectId') projectId?: string,
  ) {
    return this.analytics.getCalendarTasks(
      user,
      projectId ? Number(projectId) : undefined,
    );
  }

  @Get('audit-logs')
  auditLogs(
    @CurrentUser() user: AuthenticatedUser,
    @Query('action') action?: string,
    @Query('actorId') actorId?: string,
    @Query('take') take?: string,
    @Query('skip') skip?: string,
  ) {
    const parseIntParam = (val: string | undefined, name: string) => {
      if (val === undefined || val === '') return undefined;
      const n = Number(val);
      if (!Number.isInteger(n) || n < 0) {
        throw new BadRequestException(`Invalid ${name} query parameter.`);
      }
      return n;
    };
    return this.analytics.listAuditLogs(user, {
      action: action || undefined,
      actorId: parseIntParam(actorId, 'actorId'),
      take: parseIntParam(take, 'take'),
      skip: parseIntParam(skip, 'skip'),
    });
  }
}
