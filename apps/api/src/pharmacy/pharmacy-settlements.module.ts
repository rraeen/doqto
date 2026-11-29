import { Module } from '@nestjs/common';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { PharmacyOrdersModule } from './pharmacy-orders.module';
import {
  PharmacyAdminSettlementsController,
  PharmacyShopSettlementsController,
} from './pharmacy-settlements.controller';
import { PharmacySettlementsService } from './pharmacy-settlements.service';

/** Settlement statements (PH-62). Models and audit come from global modules. */
@Module({
  imports: [ConsoleAuthModule, PharmacyOrdersModule],
  controllers: [PharmacyAdminSettlementsController, PharmacyShopSettlementsController],
  providers: [PharmacySettlementsService],
  exports: [PharmacySettlementsService],
})
export class PharmacySettlementsModule {}
