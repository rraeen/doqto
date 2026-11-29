import type { PharmacyAlerts } from '@doqto/shared';
import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators';
import {
  ConsoleAuthGuard,
  CurrentConsoleUser,
  type ConsoleUser,
} from '../console-auth/console-auth.guard';
import { PharmacyAlertsService } from './pharmacy-alerts.service';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';

/** Low-stock and expiring products (PH-65). Anyone with `products`; 404 unless `PHARMACY_ENABLED`. */
@ApiTags('console-pharmacy')
@Public()
@UseGuards(PharmacyEnabledGuard, ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/pharmacy/alerts')
export class PharmacyAlertsController {
  constructor(private readonly alerts: PharmacyAlertsService) {}

  @Get()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOkResponse({
    description:
      'PharmacyAlerts. 403 for a non-member and for staff without the products permission.',
  })
  get(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
  ): Promise<PharmacyAlerts> {
    return this.alerts.forAccount(u.id, unitId);
  }
}
