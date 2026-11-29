import {
  IDEMPOTENCY_KEY_HEADER,
  type CreatePharmacyOrderResponse,
  type PharmacyOrder,
  type PharmacyOrderPage,
} from '@doqto/shared';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';
import { PharmacyOrdersService } from './pharmacy-orders.service';

/**
 * The patient's pharmacy orders (PH-43: checkout). The user id comes from the token. 404 unless
 * `PHARMACY_ENABLED`.
 */
@ApiTags('pharmacy-orders')
@ApiBearerAuth()
@UseGuards(PharmacyEnabledGuard)
@Controller('me/pharmacy-orders')
export class PharmacyOrdersController {
  constructor(private readonly orders: PharmacyOrdersService) {}

  @Post()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required: true,
    description: '8 to 64 of A-Z a-z 0-9 _ -',
  })
  @ApiCreatedResponse({
    description:
      'CreatePharmacyOrderResponse (order in payment_pending, gateway order to pay). 400 VALIDATION_FAILED (empty cart, cod, unsellable line, bad key); 409 OUT_OF_STOCK, PRICE_CHANGED, NOT_SERVICEABLE, BELOW_MINIMUM, SHOP_CLOSED, CONFLICT (key reused with another request).',
  })
  create(
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: unknown,
  ): Promise<CreatePharmacyOrderResponse> {
    return this.orders.checkout(user.id, body, key);
  }

  @Get()
  @ApiOkResponse({
    description:
      'PharmacyOrderPage of PharmacyOrderSummary: open orders first, then newest first. Query: filter (all, active, past), cursor, limit.',
  })
  list(@CurrentUser() user: AuthUser, @Query() query: unknown): Promise<PharmacyOrderPage> {
    return this.orders.listMine(user.id, query);
  }

  @Get(':id')
  @ApiOkResponse({ description: "PharmacyOrder: the patient's own order (404 for anyone else's)." })
  one(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<PharmacyOrder> {
    return this.orders.getMine(user.id, id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyOrder (cancelled). Body CancelPharmacyOrderRequest (reason optional). 409 CONFLICT once the shop has packed it.',
  })
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PharmacyOrder> {
    return this.orders.cancelMine(user.id, id, body);
  }
}
