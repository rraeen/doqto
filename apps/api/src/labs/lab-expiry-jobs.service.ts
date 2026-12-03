import { Injectable, OnModuleInit } from '@nestjs/common';
import { JobRunner } from '../jobs/job-runner.service';
import { LabNotificationsService } from './lab-notifications.service';
import { LabsService } from './labs.service';

/**
 * Expires unanswered lab requests on a clock (LB-09), even when nobody opens a list. Runs only
 * when `JOBS_ENABLED`, and never overlaps itself in one process. Across instances the guard is
 * the conditional update inside `expireDue`.
 */
@Injectable()
export class LabExpiryJobs implements OnModuleInit {
  constructor(
    private readonly runner: JobRunner,
    private readonly labs: LabsService,
    private readonly alerts: LabNotificationsService,
  ) {}

  onModuleInit(): void {
    // A request lasts 24 hours; a minute either way does not matter.
    this.runner.every('lab-expire-requests', 60_000, () => this.run());
  }

  /** Expire overdue requests, then remind the lab about those nearing 24 hours. */
  async run(now = new Date()): Promise<void> {
    await this.labs.expireDue(now);
    await this.alerts.warnExpiring(now);
    await this.labs.purgeRetiredReports(now);
  }
}
