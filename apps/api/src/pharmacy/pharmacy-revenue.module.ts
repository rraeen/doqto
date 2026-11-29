import { Module } from '@nestjs/common';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { PharmacyOrdersModule } from './pharmacy-orders.module';
import { PharmacyRevenueController } from './pharmacy-revenue.controller';
import { PharmacyRevenueService } from './pharmacy-revenue.service';

/** The shop's revenue dashboard figures (PH-61). Models come from the global database module. */
@Module({
  imports: [ConsoleAuthModule, PharmacyOrdersModule],
  controllers: [PharmacyRevenueController],
  providers: [PharmacyRevenueService],
  exports: [PharmacyRevenueService],
})
export class PharmacyRevenueModule {}
