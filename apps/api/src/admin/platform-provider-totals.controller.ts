import type { PlatformProviderTotals } from '@doqto/shared';
import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { PlatformProviderTotalsService } from './platform-provider-totals.service';

/** Provider counts for the dashboard (AD-07). */
@ApiTags('platform-reports')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('reports.totals')
@Controller('platform/reports')
export class PlatformProviderTotalsController {
  constructor(private readonly totals: PlatformProviderTotalsService) {}

  @Get('providers')
  @ApiOkResponse({
    description:
      'PlatformProviderTotals. Doctors, hospitals and clinics, labs and pharmacies by status, within the caller’s zones. Counts only.',
  })
  providers(@CurrentPlatformUser() user: PlatformUser): Promise<PlatformProviderTotals> {
    return this.totals.read(user);
  }
}
