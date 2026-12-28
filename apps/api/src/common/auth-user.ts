import { createParamDecorator, type ExecutionContext, SetMetadata } from "@nestjs/common";
import type { Role } from "@lumbung/shared";

export interface AuthUser {
  userId: string;
  cooperativeId: string;
  role: Role;
}

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user,
);

export const IS_PUBLIC = "isPublic";
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Reachable with a temporary password. Everything else waits until the user has chosen their own. */
export const ALLOW_TEMPORARY = "allowTemporaryPassword";
export const AllowTemporaryPassword = () => SetMetadata(ALLOW_TEMPORARY, true);

export const ROLES = "roles";
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);
