import type { PharmacyDeliveryFees } from '@doqto/shared';
import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { PharmacyDeliveryFeeService } from './pharmacy-delivery-fee.service';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';

/** The platform delivery fee slabs (PH-100). Admin role only; 404 unless `PHARMACY_ENABLED`. */
@ApiTags('platform-pharmacy-delivery-fees')
@Public()
@UseGuards(PharmacyEnabledGuard, PlatformAuthGuard)
@RequirePlatformPermission('fees.manage')
@Controller('platform/pharmacy-delivery-fees')
export class PharmacyDeliveryFeeController {
  constructor(private readonly fees: PharmacyDeliveryFeeService) {}

  @Get()
  @ApiOkResponse({ description: 'PharmacyDeliveryFees (the default slab until an admin saves).' })
  get(): Promise<PharmacyDeliveryFees> {
    return this.fees.get();
  }

  @Put()
  @ApiOkResponse({
    description: 'PharmacyDeliveryFees. Body SetPharmacyDeliveryFeesRequest. Audited.',
  })
  set(
    @CurrentPlatformUser() admin: PlatformUser,
    @Body() body: unknown,
  ): Promise<PharmacyDeliveryFees> {
    return this.fees.set(admin, body);
  }
}
