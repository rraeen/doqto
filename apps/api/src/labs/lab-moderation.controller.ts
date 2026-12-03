import {
  ENDPOINTS,
  type AdminLabListing,
  type AdminLabListingList,
  type LabVisibility,
} from '@doqto/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  ConsoleAuthGuard,
  CurrentConsoleUser,
  type ConsoleUser,
} from '../console-auth/console-auth.guard';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { LabModerationService } from './lab-moderation.service';

/** Doqto hides a lab or one test from the public pages, and shows it again (LB-23). */
@ApiTags('platform-labs')
@Public()
@UseGuards(PlatformAuthGuard)
@Controller(ENDPOINTS.platform.labListings)
export class PlatformLabListingsController {
  constructor(private readonly moderation: LabModerationService) {}

  @Get()
  @RequirePlatformPermission('providers.read')
  @ApiOkResponse({ description: "AdminLabListingList: the labs in the caller's zones." })
  list(@CurrentPlatformUser() user: PlatformUser): Promise<AdminLabListingList> {
    return this.moderation.list(user);
  }

  @Get(':unitId')
  @RequirePlatformPermission('providers.read')
  @ApiOkResponse({ description: 'AdminLabListing, with every test.' })
  one(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('unitId') unitId: string,
  ): Promise<AdminLabListing> {
    return this.moderation.one(user, unitId);
  }

  @Post(':unitId/hide')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('providers.hide')
  @ApiOkResponse({ description: 'AdminLabListing. Body LabModerationRequest (reason required).' })
  hideLab(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<AdminLabListing> {
    return this.moderation.hideLab(user, unitId, body);
  }

  @Post(':unitId/unhide')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('providers.hide')
  @ApiOkResponse({ description: 'AdminLabListing. Body LabModerationRequest (reason required).' })
  unhideLab(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<AdminLabListing> {
    return this.moderation.unhideLab(user, unitId, body);
  }

  @Post(':unitId/tests/:testId/hide')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('providers.hide')
  @ApiOkResponse({ description: 'AdminLabListing. Body LabModerationRequest (reason required).' })
  hideTest(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('unitId') unitId: string,
    @Param('testId') testId: string,
    @Body() body: unknown,
  ): Promise<AdminLabListing> {
    return this.moderation.hideTest(user, unitId, testId, body);
  }

  @Post(':unitId/tests/:testId/unhide')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('providers.hide')
  @ApiOkResponse({ description: 'AdminLabListing. Body LabModerationRequest (reason required).' })
  unhideTest(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('unitId') unitId: string,
    @Param('testId') testId: string,
    @Body() body: unknown,
  ): Promise<AdminLabListing> {
    return this.moderation.unhideTest(user, unitId, testId, body);
  }
}

/** What Doqto has hidden of this lab, and why. */
@ApiTags('console-lab')
@Public()
@UseGuards(ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/lab/visibility')
export class ConsoleLabVisibilityController {
  constructor(private readonly moderation: LabModerationService) {}

  @Get()
  mine(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
  ): Promise<LabVisibility> {
    return this.moderation.visibility(u.id, unitId);
  }
}
