import { Controller, Get, Param, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Public } from '../auth/decorators';
import {
  ConsoleAuthGuard,
  CurrentConsoleUser,
  type ConsoleUser,
} from '../console-auth/console-auth.guard';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';
import { PharmacyInvoicesService } from './pharmacy-invoices.service';

const LIMIT = { default: { limit: 30, ttl: 60_000 } };

function sendPdf(res: Response, file: { pdf: Buffer; filename: string }): StreamableFile {
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${file.filename}"`,
    'Cache-Control': 'private, no-store',
  });
  return new StreamableFile(file.pdf);
}

/** The patient's invoice (PH-63): their own delivered orders only. 404 unless `PHARMACY_ENABLED`. */
@ApiTags('pharmacy-orders')
@ApiBearerAuth()
@UseGuards(PharmacyEnabledGuard)
@Controller('me/pharmacy-orders/:id/invoice')
export class PharmacyMyInvoiceController {
  constructor(private readonly invoices: PharmacyInvoicesService) {}

  @Get()
  @Throttle(LIMIT)
  @ApiOkResponse({
    description: "application/pdf. 404 for an order that is not the caller's; 409 until delivered.",
  })
  async get(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return sendPdf(res, await this.invoices.patientInvoice(user.id, id));
  }
}

/** The shop's invoices and the GST sales export (PH-63). */
@ApiTags('console-pharmacy')
@Public()
@UseGuards(PharmacyEnabledGuard, ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/pharmacy')
export class PharmacyShopInvoicesController {
  constructor(private readonly invoices: PharmacyInvoicesService) {}

  @Get('orders/:orderId/invoice')
  @Throttle(LIMIT)
  @ApiOkResponse({
    description: 'application/pdf. 403 without the orders permission; 404; 409 until delivered.',
  })
  async invoice(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return sendPdf(res, await this.invoices.shopInvoice(u.id, unitId, orderId));
  }

  @Get('gst-export')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOkResponse({
    description:
      'text/csv of the month (?month=YYYY-MM). Owner and manager only (403 otherwise); 400 for a bad month.',
  })
  async gstExport(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const file = await this.invoices.gstCsv(u.id, unitId, query);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${file.filename}"`,
      'Cache-Control': 'private, no-store',
    });
    return file.csv;
  }
}
