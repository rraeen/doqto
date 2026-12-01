import type { PlatformPermission } from '@doqto/shared';
import { SetMetadata } from '@nestjs/common';

export const PLATFORM_PERMISSION_KEY = 'platform:permissions';
export const PLATFORM_ANY_ROLE_KEY = 'platform:any-role';
export const PLATFORM_SKIP_TOTP_KEY = 'platform:skip-totp';

/** Route needs ALL the listed permissions (enforced by PlatformAuthGuard). */
export const RequirePlatformPermission = (...perms: PlatformPermission[]) =>
  SetMetadata(PLATFORM_PERMISSION_KEY, perms);

/** Route lets any account with at least one team role through. */
export const AnyPlatformRole = () => SetMetadata(PLATFORM_ANY_ROLE_KEY, true);

/** Super admin and finance may call this before their authenticator is confirmed. */
export const AllowWithoutTotp = () => SetMetadata(PLATFORM_SKIP_TOTP_KEY, true);
