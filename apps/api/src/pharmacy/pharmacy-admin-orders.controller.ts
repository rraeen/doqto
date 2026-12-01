import type {
  DispatchSettings,
  PharmacyAdminOrder,
  PharmacyAdminOrderPage,
  PharmacyAssignmentBatch,
  PharmacyMyDay,
  PharmacyMyDeliveries,
  PharmacyRiderList,
  PharmacyZoneQueue,
} from '@doqto/shared';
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
import { PharmacyAdminOrdersService } from './pharmacy-admin-orders.service';
import { PharmacyDispatchService } from './pharmacy-dispatch.service';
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
  constructor(
    private readonly orders: PharmacyAdminOrdersService,
    private readonly dispatch: PharmacyDispatchService,
  ) {}

  @Get()
  @RequirePlatformPermission('orders.read')
  @ApiOkResponse({
    description:
      'PharmacyAdminOrderPage with total. Query: status (dispatched = the delivery queue, oldest first), q (order number or phone), cursor, limit.',
  })
  list(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: unknown,
  ): Promise<PharmacyAdminOrderPage> {
    return this.orders.list(query, user);
  }

  @Get('queue')
  @RequirePlatformPermission('orders.assign')
  @ApiOkResponse({
    description:
      'PharmacyZoneQueue. Dispatched orders in the caller’s zones, oldest first. No phone or order id. overdue is age over 30 minutes.',
  })
  zoneQueue(@CurrentPlatformUser() user: PlatformUser): Promise<PharmacyZoneQueue> {
    return this.orders.zoneQueue(user);
  }

  @Get('riders')
  @RequirePlatformPermission('orders.assign')
  riders(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: unknown,
  ): Promise<PharmacyRiderList> {
    return this.dispatch.riders(query, user);
  }

  @Get('mine')
  @RequirePlatformPermission('orders.deliver')
  mine(@CurrentPlatformUser() user: PlatformUser): Promise<PharmacyMyDeliveries> {
    return this.dispatch.mine(user);
  }

  @Get('my-day')
  @RequirePlatformPermission('orders.deliver')
  myDay(@CurrentPlatformUser() user: PlatformUser): Promise<PharmacyMyDay> {
    return this.dispatch.myDay(user);
  }

  @Get('dispatch-settings')
  @RequirePlatformPermission('settings.manage')
  dispatchSettings(): Promise<DispatchSettings> {
    return this.dispatch.settings();
  }

  @Post('dispatch-settings')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('settings.manage')
  saveDispatchSettings(
    @CurrentPlatformUser() admin: PlatformUser,
    @Body() body: unknown,
  ): Promise<DispatchSettings> {
    return this.dispatch.saveSettings(admin, body);
  }

  @Post('assignments')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('orders.assign')
  assign(
    @CurrentPlatformUser() admin: PlatformUser,
    @Body() body: unknown,
  ): Promise<PharmacyAssignmentBatch> {
    return this.dispatch.assign(admin, body);
  }

  @Post('assignments/release')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('orders.assign')
  release(
    @CurrentPlatformUser() admin: PlatformUser,
    @Body() body: unknown,
  ): Promise<PharmacyAssignmentBatch> {
    return this.dispatch.release(admin, body);
  }

  @Post('claim')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('orders.deliver')
  claim(
    @CurrentPlatformUser() rider: PlatformUser,
    @Body() body: unknown,
  ): Promise<PharmacyAssignmentBatch> {
    return this.dispatch.claim(rider, body);
  }

  @Get(':id')
  @RequirePlatformPermission('orders.read')
  @ApiOkResponse({
    description:
      'PharmacyAdminOrder (never the delivery OTP). Phone and street are masked until ?reveal=phone or ?reveal=address, and only when the caller may see that field. A successful reveal is logged.',
  })
  one(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<PharmacyAdminOrder> {
    return this.orders.one(id, user, query);
  }

  @Post(':id/out-for-delivery')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('orders.deliver')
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
  @RequirePlatformPermission('orders.deliver')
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
  @RequirePlatformPermission('orders.cancel')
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
  @RequirePlatformPermission('orders.cancel')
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

  @Post(':id/fail')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('orders.deliver')
  fail(
    @CurrentPlatformUser() rider: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PharmacyAssignmentBatch> {
    return this.dispatch.fail(rider, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('orders.cancel')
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
