import { ENDPOINTS, type PlatformClinic, type PlatformClinicList } from '@doqto/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { PlatformClinicsService } from './platform-clinics.service';

/** The Doqto team's hospitals and clinics (AD-02): console token plus a team permission. */
@ApiTags('platform-clinics')
@Public()
@UseGuards(PlatformAuthGuard)
@Controller(ENDPOINTS.platform.clinicListings)
export class PlatformClinicsController {
  constructor(private readonly clinics: PlatformClinicsService) {}

  @Get()
  @RequirePlatformPermission('providers.read')
  @ApiOkResponse({ description: 'PlatformClinicList. Query ?q=&status=&cursor=&limit=.' })
  list(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: Record<string, unknown>,
  ): Promise<PlatformClinicList> {
    return this.clinics.list(user, query);
  }

  @Get(':id')
  @RequirePlatformPermission('providers.read')
  @ApiOkResponse({ description: 'PlatformClinic' })
  one(@CurrentPlatformUser() user: PlatformUser, @Param('id') id: string): Promise<PlatformClinic> {
    return this.clinics.one(user, id);
  }

  @Post(':id/suspend')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('providers.suspend')
  @ApiOkResponse({ description: 'PlatformClinic. Body ProviderModerationRequest.' })
  suspend(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PlatformClinic> {
    return this.clinics.suspend(user, id, body);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('providers.suspend')
  @ApiOkResponse({ description: 'PlatformClinic. Body ProviderModerationRequest.' })
  restore(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PlatformClinic> {
    return this.clinics.restore(user, id, body);
  }
}
