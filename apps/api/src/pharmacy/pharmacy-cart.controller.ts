import type { PharmacyCart } from '@doqto/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { PharmacyCartService } from './pharmacy-cart.service';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';

const WRITE_LIMIT = { default: { limit: 60, ttl: 60_000 } };

/**
 * The signed-in patient's pharmacy cart (PH-33). Always the caller's own cart: the user id comes
 * from the token, never from the path or body. 404 unless `PHARMACY_ENABLED`. Every route
 * returns the full `PharmacyCart`; a change that cannot go through is `CONFLICT` with
 * `PharmacyCartConflictDetails` in `error.details`.
 */
@ApiTags('pharmacy-cart')
@ApiBearerAuth()
@UseGuards(PharmacyEnabledGuard)
@Controller('me/pharmacy-cart')
export class PharmacyCartController {
  constructor(private readonly cart: PharmacyCartService) {}

  @Get()
  @ApiOkResponse({
    description: 'PharmacyCart, re-priced and re-checked. Query ?fulfilment=delivery|pickup.',
  })
  get(
    @CurrentUser() user: AuthUser,
    @Query() query: Record<string, unknown>,
  ): Promise<PharmacyCart> {
    return this.cart.get(user.id, query);
  }

  @Put()
  @Throttle(WRITE_LIMIT)
  @ApiOkResponse({
    description:
      'PharmacyCart. Body PutPharmacyCartRequest. 409 CONFLICT with PharmacyCartConflictDetails.',
  })
  put(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<PharmacyCart> {
    return this.cart.put(user.id, body);
  }

  @Delete()
  @Throttle(WRITE_LIMIT)
  @ApiOkResponse({ description: 'The empty PharmacyCart. Safe to repeat.' })
  clear(@CurrentUser() user: AuthUser): Promise<PharmacyCart> {
    return this.cart.clear(user.id);
  }

  @Post('items')
  @Throttle(WRITE_LIMIT)
  @ApiOkResponse({
    description:
      'PharmacyCart. Body AddPharmacyCartItemRequest. 409 CONFLICT (different_shop, prescription_required, not_enough_stock, unavailable).',
  })
  add(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<PharmacyCart> {
    return this.cart.add(user.id, body);
  }

  @Patch('items/:productId')
  @Throttle(WRITE_LIMIT)
  @ApiOkResponse({
    description:
      'PharmacyCart. Body UpdatePharmacyCartItemRequest. 404 if the product is not in the cart.',
  })
  update(
    @CurrentUser() user: AuthUser,
    @Param('productId') productId: string,
    @Body() body: unknown,
  ): Promise<PharmacyCart> {
    return this.cart.update(user.id, productId, body);
  }

  @Delete('items/:productId')
  @Throttle(WRITE_LIMIT)
  @ApiOkResponse({
    description: 'PharmacyCart. A product that is not in the cart is not an error.',
  })
  remove(
    @CurrentUser() user: AuthUser,
    @Param('productId') productId: string,
  ): Promise<PharmacyCart> {
    return this.cart.remove(user.id, productId);
  }
}
