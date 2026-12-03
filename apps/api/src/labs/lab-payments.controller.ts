import type { LabBooking } from '@doqto/shared';
import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { LabPaymentsService } from './lab-payments.service';

const LIMIT = { default: { limit: 30, ttl: 60_000 } };

/**
 * Paying for a lab booking online (LB-35). Always the caller's own booking paid online (404
 * otherwise). The gateway's webhook reaches the same confirmation through `LabPaymentsService.handle`.
 */
@ApiTags('labs')
@ApiBearerAuth()
@Controller('me/lab-bookings/:id/pay')
export class LabPaymentsController {
  constructor(private readonly payments: LabPaymentsService) {}

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @Throttle(LIMIT)
  @ApiOkResponse({
    description:
      'LabBooking (requested). Body VerifyLabPaymentRequest. 400 VALIDATION_FAILED (bad signature); 404.',
  })
  verify(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<LabBooking> {
    return this.payments.verify(user.id, id, body);
  }

  @Post('demo')
  @HttpCode(HttpStatus.OK)
  @Throttle(LIMIT)
  @ApiOkResponse({ description: 'LabBooking. Demo mode only (404 in live mode).' })
  demo(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<LabBooking> {
    return this.payments.demoPay(user.id, id);
  }

  @Post('retry')
  @HttpCode(HttpStatus.OK)
  @Throttle(LIMIT)
  @ApiOkResponse({
    description:
      'LabBooking with the gateway order to pay (a new one after a failed payment). 409 when not payment_pending or the window passed.',
  })
  retry(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<LabBooking> {
    return this.payments.retry(user.id, id);
  }
}
