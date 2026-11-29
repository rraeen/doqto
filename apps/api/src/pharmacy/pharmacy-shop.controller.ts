import type { PharmacyShop as PharmacyShopDto } from '@doqto/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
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
import { PharmacyDevSeedService } from './pharmacy-dev-seed.service';
import { PharmacyShopService } from './pharmacy-shop.service';

/**
 * The pharmacy's own shop screens: profile, hours, delivery and the open / closed switch (PH-13).
 * Off (404) unless `PHARMACY_ENABLED`; then a console session that belongs to the approved service.
 */
@ApiTags('console-pharmacy')
@Public()
@UseGuards(PharmacyEnabledGuard, ConsoleAuthGuard)
@Controller('console/workspaces/:unitId/pharmacy/shop')
export class PharmacyShopController {
  constructor(
    private readonly shop: PharmacyShopService,
    private readonly devSeed: PharmacyDevSeedService,
  ) {}

  /** Demo mode only: categories, products and stock, and a shop ready to order from. */
  @Post('dev/seed-stock')
  @HttpCode(HttpStatus.OK)
  seedStock(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
  ): Promise<{ categories: number; products: number }> {
    return this.devSeed.seedStock(u.id, unitId);
  }

  @Get()
  @ApiOkResponse({
    description: 'PharmacyShop. 403 for a non-member; 404 until the shop is published.',
  })
  get(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
  ): Promise<PharmacyShopDto> {
    return this.shop.get(u.id, unitId);
  }

  @Put()
  @ApiOkResponse({
    description:
      'PharmacyShop. Body PutPharmacyShopRequest (replaces profile, hours, delivery, pickup, COD). 400 VALIDATION_FAILED.',
  })
  put(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<PharmacyShopDto> {
    return this.shop.put(u.id, unitId, body);
  }

  @Put('open')
  @ApiOkResponse({ description: 'PharmacyShop. Body SetPharmacyOpenRequest.' })
  setOpen(
    @CurrentConsoleUser() u: ConsoleUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<PharmacyShopDto> {
    return this.shop.setOpen(u.id, unitId, body);
  }
}
