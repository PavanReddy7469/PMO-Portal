import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { AuthenticatedUser, CurrentUser } from '../auth/roles.decorator';
import { HierarchyService } from './hierarchy.service';

class CreateMilestoneDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  startDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  dueDate?: string | null;

  @IsOptional()
  @IsInt()
  ownerId?: number | null;

  @IsOptional()
  @IsInt()
  position?: number;
}

class UpdateMilestoneDto extends CreateMilestoneDto {
  @IsOptional()
  @IsString()
  declare title: string;

  @IsOptional()
  @IsString()
  dateReached?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

class CreateTaskListDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  title!: string;

  @IsOptional()
  @IsInt()
  milestoneId?: number | null;

  @IsOptional()
  @IsInt()
  position?: number;
}

class UpdateTaskListDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  title?: string;

  @IsOptional()
  @IsInt()
  milestoneId?: number | null;

  @IsOptional()
  @IsInt()
  position?: number;
}

@Controller('projects/:projectId')
export class HierarchyController {
  constructor(private readonly hierarchy: HierarchyService) {}

  @Get('hierarchy')
  listHierarchy(
    @Param('projectId', ParseIntPipe) projectId: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hierarchy.listHierarchy(projectId, user);
  }

  @Post('milestones')
  createMilestone(
    @Param('projectId', ParseIntPipe) projectId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateMilestoneDto,
  ) {
    return this.hierarchy.createMilestone(projectId, user, dto);
  }

  @Patch('milestones/:id')
  updateMilestone(
    @Param('projectId', ParseIntPipe) projectId: number,
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateMilestoneDto,
  ) {
    return this.hierarchy.updateMilestone(projectId, id, user, dto);
  }

  @Delete('milestones/:id')
  deleteMilestone(
    @Param('projectId', ParseIntPipe) projectId: number,
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hierarchy.deleteMilestone(projectId, id, user);
  }

  @Post('task-lists')
  createTaskList(
    @Param('projectId', ParseIntPipe) projectId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTaskListDto,
  ) {
    return this.hierarchy.createTaskList(projectId, user, dto);
  }

  @Patch('task-lists/:id')
  updateTaskList(
    @Param('projectId', ParseIntPipe) projectId: number,
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateTaskListDto,
  ) {
    return this.hierarchy.updateTaskList(projectId, id, user, dto);
  }

  @Delete('task-lists/:id')
  deleteTaskList(
    @Param('projectId', ParseIntPipe) projectId: number,
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hierarchy.deleteTaskList(projectId, id, user);
  }
}
