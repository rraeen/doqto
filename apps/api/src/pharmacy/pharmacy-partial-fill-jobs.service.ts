import { Injectable, OnModuleInit } from '@nestjs/common';
import { JobRunner } from '../jobs/job-runner.service';
import { PharmacyPartialFillService } from './pharmacy-partial-fill.service';

/** Recurring work for partial fill (PH-51). Runs only when `JOBS_ENABLED` (see `JobRunner.every`). */
@Injectable()
export class PharmacyPartialFillJobs implements OnModuleInit {
  constructor(
    private readonly runner: JobRunner,
    private readonly partialFill: PharmacyPartialFillService,
  ) {}

  onModuleInit(): void {
    // An order whose patient did not answer about unavailable items is cancelled and refunded.
    this.runner.every('pharmacy-partial-fill-expiry', 60_000, async () => {
      await this.partialFill.expireStale();
    });
  }
}
