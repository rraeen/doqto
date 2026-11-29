import type { PharmacyShopOrder, PharmacyShopOrderPage } from '@doqto/shared';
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
  ConsoleAuthGuard,
  CurrentConsoleUser,
  type ConsoleUser,
} from '../console-auth/console-auth.guard';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';
import { PharmacyShopOrdersService } from './pharmacy-shop-orders.service';

/**
 * The shop's order inbox (PH-46). Off (404) unless `PHARMACY_ENABLED`; then a console session of the
 * approved pharmacy. List, one, accept, reject, pack and cancel need `orders`; dispatch needs
 * `dispatch`. The shop only marks an order ready for Doqto delivery: Doqto staff deliver.
 */
@ApiTags('console-pharmacy')
@Public()
@UseGuards(PharmacyEnabledGuard, ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/pharmacy/orders')
export class PharmacyShopOrdersController {
  constructor(private readonly orders: PharmacyShopOrdersService) {}

  @Get()
  @ApiOkResponse({
    description:
      'PharmacyShopOrderPage with total, newest first; only paid orders. Query: status, q (order number or patient phone), cursor, limit.',
  })
  list(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Query() query: unknown,
  ): Promise<PharmacyShopOrderPage> {
    return this.orders.list(u.id, unitId, query);
  }

  @Get(':orderId')
  @ApiOkResponse({ description: "PharmacyShopOrder. 404 for another shop's order." })
  one(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('orderId') orderId: string,
  ): Promise<PharmacyShopOrder> {
    return this.orders.one(u.id, unitId, orderId);
  }

  @Post(':orderId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: 'PharmacyShopOrder (accepted). 409 CONFLICT when it is not placed.',
  })
  accept(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('orderId') orderId: string,
  ): Promise<PharmacyShopOrder> {
    return this.orders.accept(u.id, unitId, orderId);
  }

  @Post(':orderId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyShopOrder (rejected). Body PharmacyReasonRequest. Stock returns; a paid order is refunded.',
  })
  reject(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('orderId') orderId: string,
    @Body() body: unknown,
  ): Promise<PharmacyShopOrder> {
    return this.orders.reject(u.id, unitId, orderId, body);
  }

  @Post(':orderId/pack')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'PharmacyShopOrder (packed). 409 when it is not accepted.' })
  pack(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('orderId') orderId: string,
  ): Promise<PharmacyShopOrder> {
    return this.orders.pack(u.id, unitId, orderId);
  }

  @Post(':orderId/dispatch')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyShopOrder (dispatched = ready for Doqto delivery). Needs the dispatch permission. 409 when it is not packed.',
  })
  dispatch(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('orderId') orderId: string,
  ): Promise<PharmacyShopOrder> {
    return this.orders.dispatch(u.id, unitId, orderId);
  }

  @Post(':orderId/ready')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyShopOrder (ready_for_pickup). Pickup orders only; needs the orders permission. 409 when it is not packed.',
  })
  ready(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('orderId') orderId: string,
  ): Promise<PharmacyShopOrder> {
    return this.orders.ready(u.id, unitId, orderId);
  }

  @Post(':orderId/picked-up')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyShopOrder (picked_up). Body PickedUpPharmacyOrderRequest { code }. 400 OTP_INVALID with attemptsLeft, OTP_LOCKED after 5 wrong codes.',
  })
  pickedUp(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('orderId') orderId: string,
    @Body() body: unknown,
  ): Promise<PharmacyShopOrder> {
    return this.orders.pickedUp(u.id, unitId, orderId, body);
  }

  @Post(':orderId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyShopOrder (cancelled). Body PharmacyReasonRequest. Only from accepted; refunded if paid.',
  })
  cancel(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('orderId') orderId: string,
    @Body() body: unknown,
  ): Promise<PharmacyShopOrder> {
    return this.orders.cancel(u.id, unitId, orderId, body);
  }
}
