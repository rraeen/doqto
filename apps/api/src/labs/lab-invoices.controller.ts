import type { LabInvoice, LabRevenue } from '@doqto/shared';
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Public } from '../auth/decorators';
import {
  ConsoleAuthGuard,
  CurrentConsoleUser,
  type ConsoleUser,
} from '../console-auth/console-auth.guard';
import { LabInvoicesService } from './lab-invoices.service';

const LIMIT = { default: { limit: 30, ttl: 60_000 } };

/** The patient's invoice of a paid lab booking (LB-38). 404 unless `LAB_INVOICES_ENABLED`. */
@ApiTags('labs')
@ApiBearerAuth()
@Controller('me/lab-bookings/:id/invoice')
export class MyLabInvoiceController {
  constructor(private readonly invoices: LabInvoicesService) {}

  @Get()
  @Throttle(LIMIT)
  @ApiOkResponse({
    description: "LabInvoice. 404 for another patient's booking or while off; 409 until it qualifies.",
  })
  get(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<LabInvoice> {
    return this.invoices.patientInvoice(user.id, id);
  }
}

/** The lab's invoices and revenue (LB-38). Revenue is the owner's and read only. */
@ApiTags('console-lab')
@Public()
@UseGuards(ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/lab')
export class ConsoleLabInvoicesController {
  constructor(private readonly invoices: LabInvoicesService) {}

  @Get('revenue')
  @Throttle(LIMIT)
  @ApiOkResponse({ description: 'LabRevenue for ?from=&to=. Owner only; 400 for a bad range.' })
  revenue(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<LabRevenue> {
    return this.invoices.revenue(u.id, unitId, query);
  }

  @Get('bookings/:bookingId/invoice')
  @Throttle(LIMIT)
  @ApiOkResponse({
    description: 'LabInvoice. Owner or `bookings`; 404 while off; 409 until the booking qualifies.',
  })
  invoice(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('bookingId') bookingId: string,
  ): Promise<LabInvoice> {
    return this.invoices.labInvoice(u.id, unitId, bookingId);
  }
}
