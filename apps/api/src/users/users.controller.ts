import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { AppRole, NotificationPreference } from '@prisma/client';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import {
  AuthenticatedUser,
  CurrentUser,
  RequireAppRoles,
} from '../auth/roles.decorator';
import { UsersService } from './users.service';

class CreateUserDto {
  @IsString()
  @IsNotEmpty()
  username!: string;

  @IsEmail()
  email!: string;

  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsString()
  employeeId?: string | null;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsOptional()
  @IsEnum(AppRole)
  appRole?: AppRole;

  @IsOptional()
  @IsBoolean()
  isLdap?: boolean;
}

class UpdateUserDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  employeeId?: string | null;

  @IsOptional()
  @IsEnum(AppRole)
  appRole?: AppRole;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsEnum(NotificationPreference)
  notificationPreference?: NotificationPreference;
}

class ResetPasswordDto {
  @IsString()
  @MinLength(8)
  newPassword!: string;
}

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  listPeople(@CurrentUser() user: AuthenticatedUser) {
    return this.usersService.listPeopleAndRoles(user);
  }

  @RequireAppRoles(AppRole.ADMINISTRATOR)
  @Post()
  createUser(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateUserDto,
  ) {
    return this.usersService.createUser(actor.id, dto);
  }

  @RequireAppRoles(AppRole.ADMINISTRATOR)
  @Patch(':id')
  updateUser(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserDto,
  ) {
    return this.usersService.updateUser(actor.id, id, dto);
  }

  @RequireAppRoles(AppRole.ADMINISTRATOR)
  @Post(':id/reset-password')
  resetPassword(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ResetPasswordDto,
  ) {
    return this.usersService.resetPassword(actor.id, id, dto.newPassword);
  }
}
