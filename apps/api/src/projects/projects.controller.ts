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
import { AircraftType } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { AuthenticatedUser, CurrentUser } from '../auth/roles.decorator';
import { ProjectsService } from './projects.service';
import { ProjectRole } from '@superbee/shared';

class CreateProjectDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @IsEnum(AircraftType)
  projectType!: AircraftType;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string;

  @IsOptional()
  @IsInt()
  ownerId?: number;

  @IsOptional()
  @IsBoolean()
  isPrivate?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  startDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  endDate?: string | null;

  @IsOptional()
  @IsString()
  templateKey?: string;
}

class UpdateProjectDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  isPrivate?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  startDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  endDate?: string | null;

  @IsOptional()
  @IsBoolean()
  autoReschedule?: boolean;

  @IsOptional()
  @IsBoolean()
  autoRenumberPriority?: boolean;

  @IsOptional()
  @IsInt()
  overdueFlagDays?: number | null;

  @IsOptional()
  @IsString()
  overdueFlagColor?: string | null;
}

class AddMemberDto {
  @IsInt()
  userId!: number;

  @IsString()
  @IsNotEmpty()
  role: string = ProjectRole.ENGINEER;
}

class UpdateMemberRoleDto {
  @IsString()
  @IsNotEmpty()
  role!: string;
}

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('filter') filter?: 'all' | 'active' | 'archived',
  ) {
    return this.projectsService.listProjects(user, filter);
  }

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProjectDto,
  ) {
    return this.projectsService.createProject(user, dto);
  }

  @Get(':id')
  getOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.projectsService.getProject(id, user);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projectsService.updateProject(id, user, dto);
  }

  @Get(':id/members')
  listMembers(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.projectsService.listMembers(id, user);
  }

  @Post(':id/members')
  addMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddMemberDto,
  ) {
    return this.projectsService.addMember(id, user, dto.userId, dto.role);
  }

  @Patch(':id/members/:userId')
  updateMemberRole(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('userId', ParseIntPipe) targetUserId: number,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.projectsService.updateMemberRole(
      id,
      user,
      targetUserId,
      dto.role,
    );
  }

  @Delete(':id/members/:userId')
  removeMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('userId', ParseIntPipe) targetUserId: number,
  ) {
    return this.projectsService.removeMember(id, user, targetUserId);
  }
}
