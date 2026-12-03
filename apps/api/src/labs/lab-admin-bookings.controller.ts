import { ENDPOINTS, type LabAdminBooking, type LabAdminBookingPage } from '@doqto/shared';
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { LabAdminBookingsService } from './lab-admin-bookings.service';

/** Doqto support looks at lab bookings (LB-21). Team members only; read only. */
@ApiTags('platform-lab-bookings')
@Public()
@UseGuards(PlatformAuthGuard)
@Controller()
export class LabAdminBookingsController {
  constructor(private readonly bookings: LabAdminBookingsService) {}

  @Get(ENDPOINTS.platform.labBookings)
  @RequirePlatformPermission('orders.read')
  @ApiOkResponse({
    description:
      'LabAdminBookingPage. Query: unitId, status, day (booked day), cursor, limit. Name and phone are masked.',
  })
  list(
    @CurrentPlatformUser() user: PlatformUser,
    @Query() query: unknown,
  ): Promise<LabAdminBookingPage> {
    return this.bookings.list(query, user);
  }

  @Get(ENDPOINTS.platform.labBooking(':id'))
  @RequirePlatformPermission('orders.read')
  @ApiOkResponse({
    description:
      'LabAdminBooking with its timeline. ?reveal=phone or ?reveal=name shows a field to a role that may see it, and is logged.',
  })
  one(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<LabAdminBooking> {
    return this.bookings.one(id, user, query);
  }
}
