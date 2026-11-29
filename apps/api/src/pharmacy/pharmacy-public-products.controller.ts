import type { Page, PharmacyProductCard, PharmacyProductDetail } from '@doqto/shared';
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';
import { PharmacyPublicProductsService } from './pharmacy-public-products.service';

/** The visible products of a published shop (PH-32). Public; 404 unless `PHARMACY_ENABLED`. */
@ApiTags('pharmacies')
@Public()
@UseGuards(PharmacyEnabledGuard)
@Controller('pharmacies/:slug/products')
export class PharmacyShopProductsController {
  constructor(private readonly products: PharmacyPublicProductsService) {}

  @Get()
  @ApiOkResponse({
    description:
      'PharmacyProductCardPage (with total). Query PharmacyProductsQuery; unknown keys are 400. 404 for an unknown or unpublished shop.',
  })
  list(
    @Param('slug') slug: string,
    @Query() query: Record<string, unknown>,
  ): Promise<Page<PharmacyProductCard> & { total: number }> {
    return this.products.list(slug, query);
  }
}

/** One product with its shop (PH-32). Hidden products and products of unpublished shops are 404. */
@ApiTags('pharmacies')
@Public()
@UseGuards(PharmacyEnabledGuard)
@Controller('pharmacy-products')
export class PharmacyProductDetailController {
  constructor(private readonly products: PharmacyPublicProductsService) {}

  @Get(':id')
  @ApiOkResponse({ description: 'PharmacyProductDetail. 404 for a bad id or a product not shown.' })
  one(@Param('id') id: string): Promise<PharmacyProductDetail> {
    return this.products.one(id);
  }
}
