import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { DependencyType } from '@prisma/client';
import { IsEnum, IsInt, IsOptional } from 'class-validator';
import { AuthenticatedUser, CurrentUser } from '../auth/roles.decorator';
import { DependenciesService } from './dependencies.service';

class AddDependencyDto {
  @IsInt()
  dependsOnTaskId!: number;

  @IsOptional()
  @IsEnum(DependencyType)
  type?: DependencyType;

  @IsOptional()
  @IsInt()
  lagDays?: number;
}

@Controller()
export class DependenciesController {
  constructor(private readonly deps: DependenciesService) {}

  @Get('tasks/:taskId/dependencies')
  list(
    @Param('taskId', ParseIntPipe) taskId: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.deps.listTaskDependencies(taskId, user);
  }

  @Post('tasks/:taskId/dependencies')
  add(
    @Param('taskId', ParseIntPipe) taskId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AddDependencyDto,
  ) {
    return this.deps.addDependency(taskId, user, dto);
  }

  @Delete('dependencies/:id')
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.deps.removeDependency(id, user);
  }
}
