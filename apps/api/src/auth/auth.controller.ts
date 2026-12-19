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
import { ApiTokenScope, NotificationPreference } from '@prisma/client';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
  MaxLength,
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
  @MaxLength(160)
  username!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  password!: string;

  @IsOptional()
  @IsString()
  totpCode?: string;
}

class TotpCodeDto {
  @IsString()
  @IsNotEmpty()
  totpCode!: string;
}

class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  currentPassword!: string;

  @IsString()
  @MinLength(8)
  newPassword!: string;
}

class CreateTokenDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsEnum(ApiTokenScope)
  scope?: ApiTokenScope;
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
      dto.totpCode,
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
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    await this.authService.logout(token, user?.id);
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
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.changePassword(
      user.id,
      dto.currentPassword,
      dto.newPassword,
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
    return { ok: true };
  }

  @Post('2fa/setup')
  setupTwoFactor(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.setupTwoFactor(user.id);
  }

  @Post('2fa/enable')
  @HttpCode(HttpStatus.OK)
  enableTwoFactor(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TotpCodeDto,
  ) {
    return this.authService.enableTwoFactor(user.id, dto.totpCode);
  }

  @Post('2fa/disable')
  @HttpCode(HttpStatus.OK)
  disableTwoFactor(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TotpCodeDto,
  ) {
    return this.authService.disableTwoFactor(user.id, dto.totpCode);
  }

  @Get('sessions')
  listSessions(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.authService.listSessions(
      user.id,
      req.cookies?.[SESSION_COOKIE_NAME],
    );
  }

  @Delete('sessions/:id')
  revokeSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') sessionId: string,
  ) {
    return this.authService.revokeSession(user.id, sessionId);
  }

  @Delete('sessions')
  async revokeAllSessions(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.revokeAllSessions(user.id);
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { ok: true };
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
    return this.authService.createApiToken(user.id, dto.name, dto.scope);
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
