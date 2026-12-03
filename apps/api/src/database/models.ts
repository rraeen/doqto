import { type ModelDefinition } from '@nestjs/mongoose';
import { AuditLog, AuditLogSchema } from '../audit/audit-log.schema';
import { Otp, OtpSchema } from '../auth/otp.schema';
import { RefreshToken, RefreshTokenSchema } from '../auth/refresh-token.schema';
import {
  Account,
  AccountCode,
  AccountCodeSchema,
  AccountRefreshToken,
  AccountRefreshTokenSchema,
  AccountSchema,
} from '../console-auth/account.schema';
import { AdminViewLog, AdminViewLogSchema } from '../console-auth/admin-view-log.schema';
import { TeamInvite, TeamInviteSchema } from '../console-auth/team-invite.schema';
import {
  Membership,
  MembershipSchema,
  Organization,
  OrganizationSchema,
  Unit,
  UnitSchema,
} from '../console-auth/organization.schema';
import {
  PlatformSettingsChange,
  PlatformSettingsChangeSchema,
  PlatformSettingsDoc,
  PlatformSettingsSchema,
} from '../settings/platform-settings.schema';
import { Clinic, ClinicSchema } from '../clinics/clinic.schema';
import { AffiliationDoc, AffiliationSchema } from '../console-auth/affiliation.schema';
import { Facility, FacilitySchema } from '../facilities/facility.schema';
import { Favourite, FavouriteSchema } from '../favourites/favourite.schema';
import {
  Lab,
  LabBooking,
  LabBookingSchema,
  LabCategory,
  LabCategorySchema,
  LabSchema,
  LabTest,
  LabTestSchema,
} from '../labs/lab.schema';
import { LabProblem, LabProblemSchema } from '../labs/lab-problem.schema';
import {
  LabReportAccess,
  LabReportAccessSchema,
} from '../labs/lab-report-access.schema';
import {
  LabFee,
  LabFeeMonthRecord,
  LabFeeMonthRecordSchema,
  LabFeeSchema,
} from '../labs/lab-fee.schema';
import {
  LabCommissionChange,
  LabCommissionChangeSchema,
  LabLedgerEntry,
  LabLedgerSchema,
  LabSettlementRecord,
  LabSettlementSchema,
} from '../labs/lab-ledger.schema';
import { LabInvoiceRecord, LabInvoiceSchema } from '../labs/lab-invoice.schema';
import {
  PharmacyStockAlertRun,
  PharmacyStockAlertRunSchema,
} from '../pharmacy/pharmacy-alerts.schema';
import { PharmacyAddress, PharmacyAddressSchema } from '../pharmacy/pharmacy-address.schema';
import {
  PharmacyPlatformConfig,
  PharmacyPlatformConfigSchema,
} from '../pharmacy/pharmacy-platform-config.schema';
import { PharmacyDispute, PharmacyDisputeSchema } from '../pharmacy/pharmacy-dispute.schema';
import { PharmacyOrder, PharmacyOrderSchema } from '../pharmacy/pharmacy-order.schema';
import { PharmacyCart, PharmacyCartSchema } from '../pharmacy/pharmacy-cart.schema';
import { PharmacyInvoice, PharmacyInvoiceSchema } from '../pharmacy/pharmacy-invoice.schema';
import {
  PharmacySettlementRecord,
  PharmacySettlementSchema,
} from '../pharmacy/pharmacy-settlement.schema';
import { PharmacyLedgerEntry, PharmacyLedgerSchema } from '../pharmacy/pharmacy-ledger.schema';
import {
  PharmacyCashDeposit,
  PharmacyCashDepositSchema,
} from '../pharmacy/pharmacy-cash-deposit.schema';
import { PharmacyCashClose, PharmacyCashCloseSchema } from '../pharmacy/pharmacy-cash-close.schema';
import {
  PharmacyCategory,
  PharmacyCategorySchema,
  PharmacyCommissionHistory,
  PharmacyCommissionHistorySchema,
  PharmacyProduct,
  PharmacyProductSchema,
  PharmacyShop,
  PharmacyShopSchema,
  StockMovement,
  StockMovementSchema,
} from '../pharmacy/pharmacy.schema';
import { Doctor, DoctorSchema } from '../doctors/doctor.schema';
import { Appointment, AppointmentSchema } from '../appointments/appointment.schema';
import { ChatMessageDoc, ChatMessageSchema } from '../chat/chat-message.schema';
import { Job, JobSchema } from '../jobs/job.schema';
import { ScheduleEntity, ScheduleEntitySchema } from '../schedules/schedule.schema';
import { DoctorStatusEntity, DoctorStatusEntitySchema } from '../status/doctor-status.schema';
import { StatusEvent, StatusEventSchema } from '../status/status-event.schema';
import { Notification, NotificationSchema } from '../notifications/notification.schema';
import { Payment, PaymentSchema } from '../payments/payment.schema';
import { HealthRecordDoc, HealthRecordSchema } from '../records/record.schema';
import { Review, ReviewSchema } from '../reviews/review.schema';
import { User, UserSchema } from '../users/user.schema';
import { Zone, ZoneSchema } from '../zones/zone.schema';

/**
 * Every Mongoose model, registered once by DatabaseModule so models, the migration runner and
 * tests agree. Feature modules inject them with `@InjectModel(X.name)`.
 */
export const MODELS: ModelDefinition[] = [
  { name: User.name, schema: UserSchema },
  { name: Otp.name, schema: OtpSchema },
  { name: RefreshToken.name, schema: RefreshTokenSchema },
  { name: Doctor.name, schema: DoctorSchema },
  { name: Clinic.name, schema: ClinicSchema },
  { name: AuditLog.name, schema: AuditLogSchema },
  { name: ScheduleEntity.name, schema: ScheduleEntitySchema },
  { name: Appointment.name, schema: AppointmentSchema },
  { name: DoctorStatusEntity.name, schema: DoctorStatusEntitySchema },
  { name: StatusEvent.name, schema: StatusEventSchema },
  { name: Job.name, schema: JobSchema },
  { name: Notification.name, schema: NotificationSchema },
  { name: Payment.name, schema: PaymentSchema },
  { name: Review.name, schema: ReviewSchema },
  { name: HealthRecordDoc.name, schema: HealthRecordSchema },
  { name: Account.name, schema: AccountSchema },
  { name: AccountCode.name, schema: AccountCodeSchema },
  { name: AccountRefreshToken.name, schema: AccountRefreshTokenSchema },
  { name: Organization.name, schema: OrganizationSchema },
  { name: Unit.name, schema: UnitSchema },
  { name: Membership.name, schema: MembershipSchema },
  { name: ChatMessageDoc.name, schema: ChatMessageSchema },
  { name: Lab.name, schema: LabSchema },
  { name: Facility.name, schema: FacilitySchema },
  { name: AffiliationDoc.name, schema: AffiliationSchema },
  { name: Favourite.name, schema: FavouriteSchema },
  { name: LabCategory.name, schema: LabCategorySchema },
  { name: LabTest.name, schema: LabTestSchema },
  { name: LabBooking.name, schema: LabBookingSchema },
  { name: LabProblem.name, schema: LabProblemSchema },
  { name: LabReportAccess.name, schema: LabReportAccessSchema },
  { name: LabFee.name, schema: LabFeeSchema },
  { name: LabFeeMonthRecord.name, schema: LabFeeMonthRecordSchema },
  { name: LabLedgerEntry.name, schema: LabLedgerSchema },
  { name: LabSettlementRecord.name, schema: LabSettlementSchema },
  { name: LabCommissionChange.name, schema: LabCommissionChangeSchema },
  { name: LabInvoiceRecord.name, schema: LabInvoiceSchema },
  { name: PharmacyShop.name, schema: PharmacyShopSchema },
  { name: PharmacyCategory.name, schema: PharmacyCategorySchema },
  { name: PharmacyCommissionHistory.name, schema: PharmacyCommissionHistorySchema },
  { name: PharmacyProduct.name, schema: PharmacyProductSchema },
  { name: StockMovement.name, schema: StockMovementSchema },
  { name: PharmacyCart.name, schema: PharmacyCartSchema },
  { name: PharmacyLedgerEntry.name, schema: PharmacyLedgerSchema },
  { name: PharmacySettlementRecord.name, schema: PharmacySettlementSchema },
  { name: PharmacyInvoice.name, schema: PharmacyInvoiceSchema },
  { name: PharmacyAddress.name, schema: PharmacyAddressSchema },
  { name: PharmacyPlatformConfig.name, schema: PharmacyPlatformConfigSchema },
  { name: PharmacyOrder.name, schema: PharmacyOrderSchema },
  { name: PharmacyDispute.name, schema: PharmacyDisputeSchema },
  { name: PharmacyStockAlertRun.name, schema: PharmacyStockAlertRunSchema },
  { name: PharmacyCashDeposit.name, schema: PharmacyCashDepositSchema },
  { name: PharmacyCashClose.name, schema: PharmacyCashCloseSchema },
  { name: Zone.name, schema: ZoneSchema },
  { name: TeamInvite.name, schema: TeamInviteSchema },
  { name: AdminViewLog.name, schema: AdminViewLogSchema },
  { name: PlatformSettingsDoc.name, schema: PlatformSettingsSchema },
  { name: PlatformSettingsChange.name, schema: PlatformSettingsChangeSchema },
];
