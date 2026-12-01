import type {
  AdminPharmacyDetail,
  AdminPharmacyList,
  AdminPharmacyProduct,
  AdminPharmacyProductPage,
  PharmacyCommissionHistory,
} from '@doqto/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import {
  CurrentPlatformUser,
  PlatformAuthGuard,
  type PlatformUser,
} from '../console-auth/platform-auth.guard';
import { RequirePlatformPermission } from '../console-auth/platform-permission';
import { PharmacyAdminService } from './pharmacy-admin.service';
import { PharmacyEnabledGuard } from './pharmacy-enabled.guard';

/**
 * The Doqto team and pharmacies (PH-23): the list, one shop's licence details, its products, and
 * taking a product down. Admin role only (`PlatformAuthGuard`); 404 unless `PHARMACY_ENABLED`.
 */
@ApiTags('platform-pharmacies')
@Public()
@UseGuards(PharmacyEnabledGuard, PlatformAuthGuard)
@Controller('platform/pharmacies')
export class PharmacyAdminController {
  constructor(private readonly pharmacies: PharmacyAdminService) {}

  @Get()
  @RequirePlatformPermission('providers.read')
  @ApiOkResponse({ description: 'AdminPharmacyList. Query ?status= (a unit status).' })
  list(
    @CurrentPlatformUser() user: PlatformUser,
    @Query('status') status?: string,
  ): Promise<AdminPharmacyList> {
    return this.pharmacies.list(status, user);
  }

  @Get(':unitId')
  @RequirePlatformPermission('providers.read')
  @ApiOkResponse({ description: 'AdminPharmacyDetail' })
  one(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('unitId') unitId: string,
  ): Promise<AdminPharmacyDetail> {
    return this.pharmacies.detail(unitId, user);
  }

  @Get(':unitId/products')
  @RequirePlatformPermission('providers.read')
  @ApiOkResponse({ description: 'AdminPharmacyProductPage, hidden products included.' })
  products(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('unitId') unitId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<AdminPharmacyProductPage> {
    return this.pharmacies.productPage(unitId, query, user);
  }

  @Post(':unitId/products/:productId/hide')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('providers.suspend')
  @ApiOkResponse({
    description: 'AdminPharmacyProduct. Body HidePharmacyProductRequest (reason required).',
  })
  hide(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('unitId') unitId: string,
    @Param('productId') productId: string,
    @Body() body: unknown,
  ): Promise<AdminPharmacyProduct> {
    return this.pharmacies.hide(admin, unitId, productId, body);
  }

  @Delete(':unitId/products/:productId/hide')
  @RequirePlatformPermission('providers.suspend')
  @ApiOkResponse({ description: 'AdminPharmacyProduct, restored. Safe to repeat.' })
  restore(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('unitId') unitId: string,
    @Param('productId') productId: string,
  ): Promise<AdminPharmacyProduct> {
    return this.pharmacies.restore(admin, unitId, productId);
  }

  @Get(':unitId/commission-history')
  @RequirePlatformPermission('providers.read')
  @ApiOkResponse({ description: 'PharmacyCommissionHistory, newest first.' })
  commissionHistory(
    @CurrentPlatformUser() user: PlatformUser,
    @Param('unitId') unitId: string,
  ): Promise<PharmacyCommissionHistory> {
    return this.pharmacies.commissionHistory(unitId, user);
  }

  @Put(':unitId/commission')
  @RequirePlatformPermission('fees.manage')
  @ApiOkResponse({
    description:
      'PharmacyCommissionHistory. Body SetPharmacyCommissionRequest. Applies to orders delivered afterwards.',
  })
  setCommission(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<PharmacyCommissionHistory> {
    return this.pharmacies.setCommission(admin, unitId, body);
  }

  @Post(':unitId/suspend')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('providers.suspend')
  @ApiOkResponse({
    description: 'AdminPharmacyDetail. Body SuspendPharmacyRequest (reason required).',
  })
  suspend(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('unitId') unitId: string,
    @Body() body: unknown,
  ): Promise<AdminPharmacyDetail> {
    return this.pharmacies.suspend(admin, unitId, body);
  }

  @Post(':unitId/reinstate')
  @HttpCode(HttpStatus.OK)
  @RequirePlatformPermission('providers.suspend')
  @ApiOkResponse({ description: 'AdminPharmacyDetail. Safe to repeat.' })
  reinstate(
    @CurrentPlatformUser() admin: PlatformUser,
    @Param('unitId') unitId: string,
  ): Promise<AdminPharmacyDetail> {
    return this.pharmacies.reinstate(admin, unitId);
  }
}
