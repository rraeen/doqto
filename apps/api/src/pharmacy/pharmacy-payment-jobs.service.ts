import { Injectable, OnModuleInit } from '@nestjs/common';
import { JobRunner } from '../jobs/job-runner.service';
import { PharmacyPaymentsService } from './pharmacy-payments.service';

/** Recurring work for pharmacy payments. Runs only when `JOBS_ENABLED` (see `JobRunner.every`). */
@Injectable()
export class PharmacyPaymentJobs implements OnModuleInit {
  constructor(
    private readonly runner: JobRunner,
    private readonly payments: PharmacyPaymentsService,
  ) {}

  onModuleInit(): void {
    // A refund the gateway could not take is tried again every 10 minutes.
    this.runner.every('pharmacy-retry-owed-refunds', 10 * 60_000, async () => {
      await this.payments.retryOwedRefunds();
    });
  }
}
