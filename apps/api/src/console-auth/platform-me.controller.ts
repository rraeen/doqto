import { ENDPOINTS, type PlatformMe } from '@doqto/shared';
import { Controller, Get, UseGuards } from '@nestjs/common';
import { CurrentPlatformUser, PlatformAuthGuard, type PlatformUser } from './platform-auth.guard';
import { AnyPlatformRole } from './platform-permission';

@Controller()
@UseGuards(PlatformAuthGuard)
export class PlatformMeController {
  @Get(ENDPOINTS.platform.me)
  @AnyPlatformRole()
  me(@CurrentPlatformUser() user: PlatformUser): PlatformMe {
    return {
      id: user.id,
      name: user.name,
      roles: user.roles ?? [],
      permissions: user.permissions ?? [],
    };
  }
}
