import type { PharmacyRevenue } from '@doqto/shared';
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators';
import {
  ConsoleAuthGuard,
  CurrentConsoleUser,
  type ConsoleUser,
} from '../console-auth/console-auth.guard';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';
import { PharmacyRevenueService } from './pharmacy-revenue.service';

/** The shop's revenue (PH-61). Owner and manager only; 404 unless `PHARMACY_ENABLED`. */
@ApiTags('console-pharmacy')
@Public()
@UseGuards(PharmacyEnabledGuard, ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/pharmacy/revenue')
export class PharmacyRevenueController {
  constructor(private readonly revenue: PharmacyRevenueService) {}

  @Get()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOkResponse({
    description:
      'PharmacyRevenue for ?from=&to=&granularity=. 403 for a pharmacist, staff without shopSettings and non-members; 400 for a bad or over-long range.',
  })
  get(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<PharmacyRevenue> {
    return this.revenue.revenue(u.id, unitId, query);
  }
}
