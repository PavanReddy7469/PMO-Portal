import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { SubtaskStatus, TaskStatus } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AuthenticatedUser, CurrentUser } from '../auth/roles.decorator';
import { TasksService } from './tasks.service';

class CreateTaskDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string;

  @IsOptional()
  @IsInt()
  assigneeId?: number | null;

  @IsOptional()
  @IsInt()
  milestoneId?: number | null;

  @IsOptional()
  @IsInt()
  taskListId?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  priority?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  startDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  dueDate?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{2,20})$/, {
    message: 'Color must be a hex color or simple color name.',
  })
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(50)
  @MaxLength(50, { each: true })
  tags?: string[];
}

class UpdateTaskDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string | null;

  @IsOptional()
  @IsInt()
  assigneeId?: number | null;

  @IsOptional()
  @IsInt()
  milestoneId?: number | null;

  @IsOptional()
  @IsInt()
  taskListId?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  priority?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  startDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  dueDate?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{2,20})$/, {
    message: 'Color must be a hex color or simple color name.',
  })
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(50)
  @MaxLength(50, { each: true })
  tags?: string[];
}

class ChangeStatusDto {
  @IsEnum(TaskStatus)
  status!: TaskStatus;
}

class CreateSubtaskDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string;

  @IsOptional()
  @IsInt()
  assigneeId?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  startDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  dueDate?: string | null;
}

class UpdateSubtaskDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string | null;

  @IsOptional()
  @IsEnum(SubtaskStatus)
  status?: SubtaskStatus;

  @IsOptional()
  @IsInt()
  assigneeId?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  startDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  dueDate?: string | null;
}

class AddCommentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  content!: string;
}

@Controller()
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Get('tasks')
  listAllTasks(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string>,
  ) {
    return this.tasksService.listAllTasks(user, query as any);
  }

  @Get('tasks/my')
  listMyTasks(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string>,
  ) {
    return this.tasksService.listMyTasks(user, query as any);
  }

  @Get('projects/:projectId/tasks')
  listProjectTasks(
    @Param('projectId', ParseIntPipe) projectId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: Record<string, string>,
  ) {
    return this.tasksService.listProjectTasks(projectId, user, query as any);
  }

  @Post('projects/:projectId/tasks')
  createTask(
    @Param('projectId', ParseIntPipe) projectId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTaskDto,
  ) {
    return this.tasksService.createTask(projectId, user, dto);
  }

  @Get('tasks/:id')
  getTask(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.tasksService.getTaskDetail(id, user);
  }

  @Patch('tasks/:id')
  updateTask(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateTaskDto,
  ) {
    return this.tasksService.updateTask(id, user, dto);
  }

  @Post('tasks/:id/status')
  changeStatus(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangeStatusDto,
  ) {
    return this.tasksService.changeStatus(id, user, dto.status);
  }

  @Post('tasks/:id/duplicate')
  duplicateTask(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.tasksService.duplicateTask(id, user);
  }

  @Post('tasks/:id/subtasks')
  createSubtask(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSubtaskDto,
  ) {
    return this.tasksService.createSubtask(id, user, dto);
  }

  @Patch('subtasks/:subtaskId')
  updateSubtask(
    @Param('subtaskId', ParseIntPipe) subtaskId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateSubtaskDto,
  ) {
    return this.tasksService.updateSubtask(subtaskId, user, dto);
  }

  @Delete('subtasks/:subtaskId')
  deleteSubtask(
    @Param('subtaskId', ParseIntPipe) subtaskId: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.tasksService.deleteSubtask(subtaskId, user);
  }

  @Post('tasks/:id/comments')
  addComment(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AddCommentDto,
  ) {
    return this.tasksService.addComment(id, user, dto.content);
  }
}
