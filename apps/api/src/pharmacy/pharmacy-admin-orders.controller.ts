import type { PharmacyAdminOrder, PharmacyAdminOrderPage } from '@doqto/shared';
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
import { PharmacyAdminOrdersService } from './pharmacy-admin-orders.service';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';

/**
 * Doqto delivery and support (PH-50, owner decision D3: Doqto's own team delivers). Admin role only
 * (`PlatformAuthGuard`: signed out 401, a provider 403); 404 unless `PHARMACY_ENABLED`.
 */
@ApiTags('platform-pharmacy-orders')
@Public()
@UseGuards(PharmacyEnabledGuard, PlatformAuthGuard)
@Controller('platform/pharmacy-orders')
export class PharmacyAdminOrdersController {
  constructor(private readonly orders: PharmacyAdminOrdersService) {}

  @Get()
  @ApiOkResponse({
    description:
      'PharmacyAdminOrderPage with total. Query: status (dispatched = the delivery queue, oldest first), q (order number or phone), cursor, limit.',
  })
  list(@Query() query: unknown): Promise<PharmacyAdminOrderPage> {
    return this.orders.list(query);
  }

  @Get(':id')
  @ApiOkResponse({ description: 'PharmacyAdminOrder (never the delivery OTP).' })
  one(@Param('id') id: string): Promise<PharmacyAdminOrder> {
    return this.orders.one(id);
  }

  @Post(':id/out-for-delivery')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: 'PharmacyAdminOrder (out_for_delivery). 409 when it is not dispatched.',
  })
  outForDelivery(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('id') id: string,
  ): Promise<PharmacyAdminOrder> {
    return this.orders.outForDelivery(admin, id);
  }

  @Post(':id/deliver')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyAdminOrder (delivered). Body DeliverPharmacyOrderRequest. 400 OTP_INVALID (details.attemptsLeft) or OTP_LOCKED after 5 wrong codes; 409 when it is not out for delivery (a repeat too).',
  })
  deliver(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PharmacyAdminOrder> {
    return this.orders.deliver(admin, id, body);
  }

  @Post(':id/unlock-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyAdminOrder with the wrong-code counter reset. Body PharmacyReasonRequest; audit-logged.',
  })
  unlock(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PharmacyAdminOrder> {
    return this.orders.unlockOtp(admin, id, body);
  }

  @Post(':id/cod-refund')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyAdminOrder with a manual refund of collected cash. Body CodRefundPharmacyOrderRequest; capped at the cash collected; audit-logged.',
  })
  codRefund(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PharmacyAdminOrder> {
    return this.orders.codRefund(admin, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyAdminOrder (cancelled). Body PharmacyReasonRequest. Stock returns and a paid order is refunded; audit-logged.',
  })
  cancel(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PharmacyAdminOrder> {
    return this.orders.cancel(admin, id, body);
  }
}
