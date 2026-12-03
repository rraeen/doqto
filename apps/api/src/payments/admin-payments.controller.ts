import {
  ENDPOINTS,
  type AdminPaymentDetail,
  type AdminPaymentPage,
  type AdminRefundRetryResult,
} from '@doqto/shared';
import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { AdminPaymentsService } from './admin-payments.service';

/** Appointment payments and owed refunds for the Doqto team (AD-04). */
@ApiTags('platform-payments')
@Public()
@UseGuards(PlatformAuthGuard)
@Controller()
export class AdminPaymentsController {
  constructor(private readonly payments: AdminPaymentsService) {}

  @Get(ENDPOINTS.platform.payments)
  @RequirePlatformPermission('payments.read')
  @ApiOkResponse({
    description:
      'AdminPaymentPage with totals, owed refunds first. Query: status, day, cursor, limit.',
  })
  list(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: unknown,
  ): Promise<AdminPaymentPage> {
    return this.payments.list(query, user);
  }

  @Get(ENDPOINTS.platform.payment(':id'))
  @RequirePlatformPermission('payments.read')
  @ApiOkResponse({ description: 'AdminPaymentDetail: gateway references and the refund.' })
  one(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
  ): Promise<AdminPaymentDetail> {
    return this.payments.one(id, user);
  }

  @Post(ENDPOINTS.platform.paymentRefundRetry(':id'))
  @HttpCode(200)
  @RequirePlatformPermission('settlements.manage')
  @ApiOkResponse({ description: 'AdminRefundRetryResult. Body: { reason }. Never refunds twice.' })
  retry(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AdminRefundRetryResult> {
    return this.payments.retryRefund(id, body, user);
  }
}
