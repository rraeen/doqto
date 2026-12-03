import {
  ENDPOINTS,
  type AdminBooking,
  type AdminBookingCancelResult,
  type AdminBookingPage,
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
import { AdminBookingsService } from './admin-bookings.service';

/** Doctor bookings for the Doqto team (AD-03). */
@ApiTags('platform-bookings')
@Public()
@UseGuards(PlatformAuthGuard)
@Controller()
export class AdminBookingsController {
  constructor(private readonly bookings: AdminBookingsService) {}

  @Get(ENDPOINTS.platform.bookings)
  @RequirePlatformPermission('orders.read')
  @ApiOkResponse({
    description:
      'AdminBookingPage. Query: doctorId, status, day (visit day), cursor, limit. Name and phone are masked.',
  })
  list(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: unknown,
  ): Promise<AdminBookingPage> {
    return this.bookings.list(query, user);
  }

  @Get(ENDPOINTS.platform.booking(':id'))
  @RequirePlatformPermission('orders.read')
  @ApiOkResponse({
    description:
      'AdminBooking with history and payment state. ?reveal=phone or ?reveal=name shows a field to a role that may see it, and is logged.',
  })
  one(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<AdminBooking> {
    return this.bookings.one(id, user, query);
  }

  @Post(ENDPOINTS.platform.bookingCancel(':id'))
  @HttpCode(200)
  @RequirePlatformPermission('orders.cancel')
  @ApiOkResponse({
    description: 'AdminBookingCancelResult. Body: { reason }. Full refund, never twice.',
  })
  cancel(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AdminBookingCancelResult> {
    return this.bookings.cancel(id, body, user);
  }
}
