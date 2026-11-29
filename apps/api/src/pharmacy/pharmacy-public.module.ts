import { Module } from '@nestjs/common';
import { PharmacyDeliveryFeeModule } from './pharmacy-delivery-fee.module';
import {
  PharmacyProductDetailController,
  PharmacyShopProductsController,
} from './pharmacy-public-products.controller';
import { PharmacyPublicProductsService } from './pharmacy-public-products.service';
import { PharmacyPublicController } from './pharmacy-public.controller';
import { PharmacyPublicService } from './pharmacy-public.service';

/** What patients see of pharmacies: the shop list and page (PH-31) and their products (PH-32). Models come from the global database module. */
@Module({
  imports: [PharmacyDeliveryFeeModule],
  controllers: [
    PharmacyPublicController,
    PharmacyShopProductsController,
    PharmacyProductDetailController,
  ],
  providers: [PharmacyPublicService, PharmacyPublicProductsService],
  exports: [PharmacyPublicService, PharmacyPublicProductsService],
})
export class PharmacyPublicModule {}
