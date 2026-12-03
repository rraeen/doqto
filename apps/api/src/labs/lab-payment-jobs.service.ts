import { Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { JobRunner } from '../jobs/job-runner.service';
import { LabLedgerService } from './lab-ledger.service';
import { LabRefundService } from './lab-refund.service';
import { LabsService } from './labs.service';

/**
 * Ends lab bookings that were not paid online in time (LB-35), the same rule as pharmacy orders,
 * and retries refunds the gateway could not take (LB-36).
 * Runs only when `JOBS_ENABLED`; list reads do the same as a backup (`LabsService.expireStale`).
 */
@Injectable()
export class LabPaymentJobs implements OnModuleInit {
  constructor(
    private readonly runner: JobRunner,
    private readonly labs: LabsService,
    private readonly refunds: LabRefundService,
    @Optional() private readonly ledger?: LabLedgerService,
  ) {}

  onModuleInit(): void {
    this.runner.every('lab-expire-unpaid', 60_000, async () => {
      await this.labs.expireUnpaid();
    });
    // A refund the gateway could not take is tried again every 10 minutes (LB-36), as for pharmacy.
    this.runner.every('lab-retry-owed-refunds', 10 * 60_000, async () => {
      await this.refunds.retryOwed();
    });
    // Repairs ledger writes that failed and payments made before the ledger existed (LB-37).
    this.runner.every('lab-ledger-sweep', 60 * 60_000, async () => {
      await this.ledger?.sweep();
    });
  }
}
