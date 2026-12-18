import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { NotificationPreference } from '@prisma/client';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { SESSION_COOKIE_NAME } from './auth.guard';
import {
  AllowMustChangePassword,
  AuthenticatedUser,
  CurrentUser,
  Public,
} from './roles.decorator';
import { formatUserDisplayName } from '@superbee/shared';

class LoginDto {
  @IsString()
  @IsNotEmpty()
  username!: string;

  @IsString()
  @IsNotEmpty()
  password!: string;
}

class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  currentPassword!: string;

  @IsString()
  @MinLength(8)
  newPassword!: string;
}

class CreateTokenDto {
  @IsString()
  @IsNotEmpty()
  name!: string;
}

class UpdatePreferencesDto {
  @IsOptional()
  @IsEnum(NotificationPreference)
  notificationPreference?: NotificationPreference;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(
      dto.username,
      dto.password,
      req.headers['user-agent'],
      req.ip,
    );

    res.cookie(SESSION_COOKIE_NAME, result.sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      expires: result.expiresAt,
      path: '/',
    });

    return { user: result.user };
  }

  @AllowMustChangePassword()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    await this.authService.logout(token);
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { ok: true };
  }

  @AllowMustChangePassword()
  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser) {
    return {
      ...user,
      displayName: formatUserDisplayName(user.name, user.employeeId),
    };
  }

  @AllowMustChangePassword()
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.authService.changePassword(
      user.id,
      dto.currentPassword,
      dto.newPassword,
    );
  }

  @Get('tokens')
  listTokens(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.listApiTokens(user.id);
  }

  @Post('tokens')
  createToken(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTokenDto,
  ) {
    if (user.authMethod !== 'session') {
      throw new ForbiddenException(
        'API tokens can only be created from an interactive session.',
      );
    }
    return this.authService.createApiToken(user.id, dto.name);
  }

  @Delete('tokens/:id')
  revokeToken(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.authService.revokeApiToken(user.id, id);
  }

  @Get('preferences')
  getPreferences(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getPreferences(user.id);
  }

  @Patch('preferences')
  updatePreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdatePreferencesDto,
  ) {
    return this.authService.updatePreferences(user.id, dto);
  }
}
