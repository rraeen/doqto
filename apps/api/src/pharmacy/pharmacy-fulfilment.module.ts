import { Module } from '@nestjs/common';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { PharmacyAdminOrdersController } from './pharmacy-admin-orders.controller';
import { PharmacyAdminOrdersService } from './pharmacy-admin-orders.service';
import { PharmacyOrdersModule } from './pharmacy-orders.module';

/** Doqto delivery and support for pharmacy orders (PH-50). Models and audit come from global modules. */
@Module({
  imports: [ConsoleAuthModule, PharmacyOrdersModule],
  controllers: [PharmacyAdminOrdersController],
  providers: [PharmacyAdminOrdersService],
})
export class PharmacyFulfilmentModule {}
