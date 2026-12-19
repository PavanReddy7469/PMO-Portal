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
  Matches,
  MaxLength,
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
  @Matches(/^[a-zA-Z0-9._-]{3,50}$/, {
    message:
      'Username must be 3–50 characters (letters, digits, dots, underscores, hyphens only).',
  })
  username!: string;

  @IsEmail()
  @MaxLength(160)
  email!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  employeeId?: string | null;

  @IsString()
  @MinLength(12)
  @MaxLength(128)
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
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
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

  /**
   * DA-26: recovery for a user whose 2FA cannot be used (lost device, or a
   * secret that can no longer be decrypted). Administrators only, audited,
   * and never for your own account.
   */
  @RequireAppRoles(AppRole.ADMINISTRATOR)
  @Post(':id/2fa/reset')
  resetTwoFactor(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.usersService.resetTwoFactor(actor.id, id);
  }
}
