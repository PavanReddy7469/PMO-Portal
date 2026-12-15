import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { AppRole } from '@prisma/client';

export const IS_PUBLIC_KEY = 'isPublic';
export const ALLOW_MUST_CHANGE_PASSWORD_KEY = 'allowMustChangePassword';
export const REQUIRED_APP_ROLES_KEY = 'requiredAppRoles';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const AllowMustChangePassword = () =>
  SetMetadata(ALLOW_MUST_CHANGE_PASSWORD_KEY, true);
export const RequireAppRoles = (...roles: AppRole[]) =>
  SetMetadata(REQUIRED_APP_ROLES_KEY, roles);

export interface AuthenticatedUser {
  id: number;
  username: string;
  email: string;
  name: string;
  employeeId: string | null;
  appRole: AppRole;
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  isLdap: boolean;
  authMethod: 'session' | 'api_token' | 'basic';
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const request = ctx.switchToHttp().getRequest();
    return request.user;
  },
);
