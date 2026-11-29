import { Module } from '@nestjs/common';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { PharmacyCategoriesController } from './pharmacy-categories.controller';
import { PharmacyCategoriesService } from './pharmacy-categories.service';
import { PharmacyImportController } from './pharmacy-import.controller';
import { PharmacyImportService } from './pharmacy-import.service';
import { PharmacyProductsController } from './pharmacy-products.controller';
import { PharmacyProductsService } from './pharmacy-products.service';
import { PharmacyStockController } from './pharmacy-stock.controller';
import { PharmacyStockService } from './pharmacy-stock.service';
import { PharmacyDevSeedService } from './pharmacy-dev-seed.service';
import { PharmacyShopController } from './pharmacy-shop.controller';
import { PharmacyShopService } from './pharmacy-shop.service';

/** The pharmacy shop routes of the console categories products, stock and import (PH-13 to PH-17). Models come from the global database module. */
@Module({
  imports: [ConsoleAuthModule],
  controllers: [
    PharmacyShopController,
    PharmacyCategoriesController,
    // Before the products controller, so "import" is never read as a product id.
    PharmacyImportController,
    PharmacyProductsController,
    PharmacyStockController,
  ],
  providers: [
    PharmacyShopService,
    PharmacyDevSeedService,
    PharmacyCategoriesService,
    PharmacyProductsService,
    PharmacyStockService,
    PharmacyImportService,
  ],
  // Checkout (PH-43) takes and gives back stock through this one service.
  exports: [PharmacyStockService],
})
export class PharmacyShopModule {}
