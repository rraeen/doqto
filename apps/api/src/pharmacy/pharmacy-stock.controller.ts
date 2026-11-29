import type { PharmacyStockAdjustmentResult, PharmacyStockMovementPage } from '@doqto/shared';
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
import { PharmacyStockService } from './pharmacy-stock.service';

/**
 * Stock of one product in the console (PH-16): adjust it with a reason, and read its history.
 * Off (404) unless `PHARMACY_ENABLED`. Adjusting is for the owner (until PH-22), history for any member.
 */
@ApiTags('console-pharmacy')
@Public()
@UseGuards(PharmacyEnabledGuard, ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/pharmacy/products/:productId')
export class PharmacyStockController {
  constructor(private readonly stock: PharmacyStockService) {}

  @Post('stock')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'PharmacyStockAdjustmentResult (product and movement). Body AdjustPharmacyStockRequest. 400 VALIDATION_FAILED (delta 0, wrong sign for the reason, unknown reason); 409 CONFLICT (stock would go below 0; details.stock is the current count); 404.',
  })
  adjust(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('productId') productId: string,
    @Body() body: unknown,
  ): Promise<PharmacyStockAdjustmentResult> {
    return this.stock.adjust(u.id, unitId, productId, body);
  }

  @Get('stock-movements')
  @ApiOkResponse({
    description: 'PharmacyStockMovementPage, newest first. Query: cursor, limit. 404.',
  })
  history(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Param('productId') productId: string,
    @Query() query: unknown,
  ): Promise<PharmacyStockMovementPage> {
    return this.stock.history(u.id, unitId, productId, query);
  }
}
