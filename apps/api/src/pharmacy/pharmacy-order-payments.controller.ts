import type { CreatePharmacyOrderResponse, PharmacyOrder } from '@doqto/shared';
import { Body, Controller, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';
import { PharmacyPaymentsService } from './pharmacy-payments.service';

const LIMIT = { default: { limit: 30, ttl: 60_000 } };

/**
 * Paying for a pharmacy order (PH-44). Always the caller's own order (404 otherwise); 404 unless
 * `PHARMACY_ENABLED`. The gateway's webhook reaches the same confirmation through
 * `PharmacyPaymentsService.handle`.
 */
@ApiTags('pharmacy-orders')
@ApiBearerAuth()
@UseGuards(PharmacyEnabledGuard)
@Controller('me/pharmacy-orders/:id/pay')
export class PharmacyOrderPaymentsController {
  constructor(private readonly payments: PharmacyPaymentsService) {}

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @Throttle(LIMIT)
  @ApiOkResponse({
    description:
      'PharmacyOrder (placed). Body VerifyPharmacyPaymentRequest. 400 VALIDATION_FAILED (bad signature); 404.',
  })
  verify(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PharmacyOrder> {
    return this.payments.verify(user.id, id, body);
  }

  @Post('demo')
  @HttpCode(HttpStatus.OK)
  @Throttle(LIMIT)
  @ApiOkResponse({ description: 'PharmacyOrder. Demo mode only (404 in live mode).' })
  demo(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<PharmacyOrder> {
    return this.payments.demoPay(user.id, id);
  }

  @Post('retry')
  @HttpCode(HttpStatus.OK)
  @Throttle(LIMIT)
  @ApiOkResponse({
    description:
      'CreatePharmacyOrderResponse: the open gateway order, or a new one after a failed payment. 409 when the order is not payment_pending or the window passed.',
  })
  retry(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ): Promise<CreatePharmacyOrderResponse> {
    return this.payments.retry(user.id, id);
  }
}
