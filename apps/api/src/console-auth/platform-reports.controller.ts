import type { PlatformTotals, PlatformZoneTotals } from '@doqto/shared';
import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { CurrentPlatformUser, PlatformAuthGuard, type PlatformUser } from './platform-auth.guard';
import { RequirePlatformPermission } from './platform-permission';
import { PlatformReportsService } from './platform-reports.service';

/** Day totals for the analyst. Counts and money only. */
@ApiTags('platform-reports')
@Public()
@UseGuards(PlatformAuthGuard)
@RequirePlatformPermission('reports.totals')
@Controller('platform/reports')
export class PlatformReportsController {
  constructor(private readonly reports: PlatformReportsService) {}

  @Get('totals')
  @ApiOkResponse({
    description:
      'PlatformTotals. One row per IST day: order count, revenue, average delivery minutes, average approval minutes. No names, phones, addresses, or order ids.',
  })
  totals(@CurrentPlatformUser() user: PlatformUser): Promise<PlatformTotals> {
    return this.reports.totals(user);
  }

  @Get('zones')
  @ApiOkResponse({
    description:
      'PlatformZoneTotals. One row per zone: order count, revenue, average delivery minutes, average approval minutes. No names, phones, addresses, or order ids.',
  })
  zones(@CurrentPlatformUser() user: PlatformUser): Promise<PlatformZoneTotals> {
    return this.reports.byZone(user);
  }
}
