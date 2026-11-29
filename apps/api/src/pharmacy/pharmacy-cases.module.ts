import { Module } from '@nestjs/common';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { JobsModule } from '../jobs/jobs.module';
import {
  PharmacyAdminDisputesController,
  PharmacyOrderCasesController,
  PharmacyShopPartialFillController,
} from './pharmacy-cases.controllers';
import { PharmacyDisputesService } from './pharmacy-disputes.service';
import { PharmacyOrdersModule } from './pharmacy-orders.module';
import { PharmacyPartialFillJobs } from './pharmacy-partial-fill-jobs.service';
import { PharmacyPartialFillService } from './pharmacy-partial-fill.service';
import { PharmacyShopModule } from './pharmacy-shop.module';

/** Partial fill, problem reports and disputes (PH-51). Models and audit come from global modules. */
@Module({
  imports: [ConsoleAuthModule, JobsModule, PharmacyOrdersModule, PharmacyShopModule],
  controllers: [
    PharmacyOrderCasesController,
    PharmacyShopPartialFillController,
    PharmacyAdminDisputesController,
  ],
  providers: [PharmacyPartialFillService, PharmacyDisputesService, PharmacyPartialFillJobs],
})
export class PharmacyCasesModule {}
