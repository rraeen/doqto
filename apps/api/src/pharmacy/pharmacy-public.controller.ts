import type { Page, PharmacyShopCard, PharmacyShopPage } from '@doqto/shared';
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { AppException } from '../common/http/app-exception';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';
import { PharmacyPublicService } from './pharmacy-public.service';

/**
 * Pharmacies on the patient site (PH-31). Public, no sign-in; 404 unless `PHARMACY_ENABLED`.
 * Published shops only. The order is distance and availability, never anything paid (ADR 0008).
 */
@ApiTags('pharmacies')
@Public()
@UseGuards(PharmacyEnabledGuard)
@Controller('pharmacies')
export class PharmacyPublicController {
  constructor(private readonly pharmacies: PharmacyPublicService) {}

  @Get()
  @ApiOkResponse({
    description:
      'Page<PharmacyShopCard>. Query PharmacySearchQuery; an unknown key such as sort is 400 VALIDATION_FAILED.',
  })
  list(@Query() query: Record<string, unknown>): Promise<Page<PharmacyShopCard>> {
    return this.pharmacies.list(query);
  }

  @Get(':slug')
  @ApiOkResponse({ description: 'PharmacyShopPage. 404 for an unknown or unpublished shop.' })
  one(@Param('slug') slug: string): Promise<PharmacyShopPage> {
    if (!/^[a-z0-9-]{3,90}$/.test(slug)) throw AppException.notFound('Pharmacy not found');
    return this.pharmacies.one(slug);
  }
}
