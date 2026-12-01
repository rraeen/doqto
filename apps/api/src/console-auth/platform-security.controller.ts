import { ENDPOINTS } from '@doqto/shared';
import { Body, Controller, Get, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { CurrentPlatformUser, PlatformAuthGuard, type PlatformUser } from './platform-auth.guard';
import { AllowWithoutTotp, AnyPlatformRole, RequirePlatformPermission } from './platform-permission';
import { PlatformSecurityService } from './platform-security.service';
import { PlatformTotpService } from './platform-totp.service';
import { PlatformViewLogService } from './platform-view-log.service';

/** Authenticator setup for the signed-in super admin or finance member. */
@ApiTags('platform-security')
@Public()
@UseGuards(PlatformAuthGuard)
@Controller()
export class PlatformTotpController {
  constructor(private readonly totp: PlatformTotpService) {}

  @Post(ENDPOINTS.platform.totpSetup)
  @AnyPlatformRole()
  @AllowWithoutTotp()
  setup(@CurrentPlatformUser() user: PlatformUser) {
    return this.totp.setup(user);
  }

  @Post(ENDPOINTS.platform.totpConfirm)
  @AnyPlatformRole()
  @AllowWithoutTotp()
  confirm(@CurrentPlatformUser() user: PlatformUser, @Body() body: unknown) {
    return this.totp.confirm(user, body);
  }
}

/** Who viewed a phone or address. */
@ApiTags('platform-security')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('audit.read')
@Controller()
export class PlatformViewLogController {
  constructor(private readonly views: PlatformViewLogService) {}

  @Get(ENDPOINTS.platform.viewLog)
  list(@Query() query: Record<string, unknown>) {
    return this.views.list(query);
  }
}

/** Idle timeout and the patient-detail window. */
@ApiTags('platform-security')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('settings.manage')
@Controller()
export class PlatformSecurityController {
  constructor(private readonly security: PlatformSecurityService) {}

  @Get(ENDPOINTS.platform.securitySettings)
  get() {
    return this.security.get();
  }

  @Put(ENDPOINTS.platform.securitySettings)
  save(@CurrentPlatformUser() user: PlatformUser, @Body() body: unknown) {
    return this.security.save(user, body);
  }
}
