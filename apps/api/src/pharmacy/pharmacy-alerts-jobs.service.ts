import { Injectable, OnModuleInit } from '@nestjs/common';
import { JobRunner } from '../jobs/job-runner.service';
import { PharmacyAlertsService } from './pharmacy-alerts.service';

/**
 * The daily stock-alert email (PH-65). Runs only when `JOBS_ENABLED`. It wakes every 10 minutes;
 * from 08:00 IST the service sends each shop's summary once per day (unique claim in the database),
 * so a restart, a late tick or a second instance cannot send twice.
 */
@Injectable()
export class PharmacyAlertsJobs implements OnModuleInit {
  constructor(
    private readonly runner: JobRunner,
    private readonly alerts: PharmacyAlertsService,
  ) {}

  onModuleInit(): void {
    this.runner.every('pharmacy-stock-alerts-daily', 10 * 60_000, async () => {
      await this.alerts.sendDaily();
    });
  }
}
