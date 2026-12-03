import { Module } from '@nestjs/common';
import { ConsoleAuthModule } from '../console-auth/console-auth.module';
import { JobsModule } from '../jobs/jobs.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RecordsModule } from '../records/records.module';
import { ConsoleLabService } from './console-lab.service';
import { LabExpiryJobs } from './lab-expiry-jobs.service';
import { LabNotificationsService } from './lab-notifications.service';
import { LabAuditService } from './lab-audit.service';
import { ConsoleLabFeeController, PlatformLabFeesController } from './lab-fees.controller';
import { LabFeesService } from './lab-fees.service';
import { LabReportAccessService } from './lab-report-access.service';
import { LabSettingsService } from './lab-settings.service';
import {
  ConsoleLabController,
  LabsController,
  MyLabBookingsController,
  PlatformReportAccessController,
} from './labs.controller';
import { LabsService } from './labs.service';
import { LabAdminBookingsController } from './lab-admin-bookings.controller';
import { LabAdminBookingsService } from './lab-admin-bookings.service';
import {
  ConsoleLabVisibilityController,
  PlatformLabListingsController,
} from './lab-moderation.controller';
import { LabModerationService } from './lab-moderation.service';
import { LabNumbersController } from './lab-numbers.controller';
import { LabNumbersService } from './lab-numbers.service';
import {
  ConsoleLabProblemsController,
  LabAdminProblemsController,
  MyLabProblemsController,
} from './lab-problems.controller';
import { LabProblemsService } from './lab-problems.service';
import { LabPaymentJobs } from './lab-payment-jobs.service';
import { LabPaymentsController } from './lab-payments.controller';
import { LabPaymentsService } from './lab-payments.service';
import { LabRefundService } from './lab-refund.service';
import { LabLedgerService } from './lab-ledger.service';
import {
  ConsoleLabSettlementsController,
  PlatformLabCommissionsController,
  PlatformLabSettlementsController,
} from './lab-settlements.controller';
import { LabSettlementsService } from './lab-settlements.service';
import { ConsoleLabInvoicesController, MyLabInvoiceController } from './lab-invoices.controller';
import { LabInvoicesService } from './lab-invoices.service';

/**
 * Labs: the public list and booking requests for patients, and the lab's own catalogue, bookings,
 * sample collection and reports in the console. Listings are written when Doqto approves a lab
 * application (`UnitPublishingService`).
 */
@Module({
  imports: [ConsoleAuthModule, RecordsModule, JobsModule, NotificationsModule],
  controllers: [
    PlatformLabListingsController,
    LabNumbersController,
    ConsoleLabVisibilityController,
    PlatformLabFeesController,
    ConsoleLabFeeController,
    LabsController,
    MyLabBookingsController,
    LabPaymentsController,
    ConsoleLabController,
    PlatformReportAccessController,
    LabAdminBookingsController,
    MyLabProblemsController,
    ConsoleLabProblemsController,
    LabAdminProblemsController,
    PlatformLabSettlementsController,
    PlatformLabCommissionsController,
    ConsoleLabSettlementsController,
    MyLabInvoiceController,
    ConsoleLabInvoicesController,
  ],
  providers: [
    LabModerationService,
    LabNumbersService,
    LabFeesService,
    LabAdminBookingsService,
    LabProblemsService,
    LabsService,
    ConsoleLabService,
    LabNotificationsService,
    LabExpiryJobs,
    LabPaymentsService,
    LabPaymentJobs,
    LabRefundService,
    LabSettingsService,
    LabReportAccessService,
    LabAuditService,
    LabLedgerService,
    LabSettlementsService,
    LabInvoicesService,
  ],
  exports: [LabsService, LabRefundService],
})
export class LabsModule {}
