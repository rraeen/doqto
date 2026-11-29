import { Module } from '@nestjs/common';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { JobsModule } from '../jobs/jobs.module';
import { PharmacyAlertsController } from './pharmacy-alerts.controller';
import { PharmacyAlertsJobs } from './pharmacy-alerts-jobs.service';
import { PharmacyAlertsService } from './pharmacy-alerts.service';
import { PharmacyOrdersModule } from './pharmacy-orders.module';

/** Stock and expiry alerts (PH-65). Models come from the global database module. */
@Module({
  imports: [ConsoleAuthModule, JobsModule, PharmacyOrdersModule],
  controllers: [PharmacyAlertsController],
  providers: [PharmacyAlertsService, PharmacyAlertsJobs],
  exports: [PharmacyAlertsService],
})
export class PharmacyAlertsModule {}
