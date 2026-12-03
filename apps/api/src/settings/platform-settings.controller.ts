import { ENDPOINTS } from '@doqto/shared';
import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { PlatformSettingsReader } from './platform-settings.reader';
import { PlatformSettingsService } from './platform-settings.service';

/** The Doqto team's settings (AD-06). */
@ApiTags('platform-settings')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('settings.manage')
@Controller()
export class PlatformSettingsController {
  constructor(private readonly settings: PlatformSettingsService) {}

  @Get(ENDPOINTS.platform.settings)
  get() {
    return this.settings.get();
  }

  @Put(ENDPOINTS.platform.settings)
  save(@CurrentPlatformUser() user: PlatformUser, @Body() body: unknown) {
    return this.settings.save(user, body);
  }
}

/** How a patient reaches Doqto; readable without signing in, like the help page. */
@ApiTags('support')
@Public()
@Controller()
export class SupportContactController {
  constructor(private readonly reader: PlatformSettingsReader) {}

  @Get(ENDPOINTS.supportContact)
  get() {
    return this.reader.supportContact();
  }
}
