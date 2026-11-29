import { Injectable, OnModuleInit } from '@nestjs/common';
import { JobRunner } from '../jobs/job-runner.service';
import { PharmacyExpiryService } from './pharmacy-expiry.service';

/**
 * Recurring expiry of pharmacy orders (PH-45). Runs only when `JOBS_ENABLED`, and never overlaps
 * itself in one process (`JobRunner.every`). Across instances the guard is the database: moving an
 * order is one conditional update, so two instances cannot both expire (or restock, or refund) it.
 */
@Injectable()
export class PharmacyExpiryJobs implements OnModuleInit {
  constructor(
    private readonly runner: JobRunner,
    private readonly expiry: PharmacyExpiryService,
  ) {}

  onModuleInit(): void {
    // The shop answers within 15 minutes; a minute's delay is fine and keeps the load small.
    this.runner.every('pharmacy-expire-unanswered', 60_000, async () => {
      await this.expiry.expireUnanswered();
    });
    this.runner.every('pharmacy-expire-unpaid', 60_000, async () => {
      await this.expiry.expireUnpaid();
    });
  }
}
