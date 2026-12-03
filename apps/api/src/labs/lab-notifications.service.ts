import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Account } from '../console-auth/account.schema';
import { Membership } from '../console-auth/organization.schema';
import { AppConfig } from '../config/app-config.service';
import { EMAIL_PROVIDER, type EmailProvider } from '../integrations';
import { NotificationsService } from '../notifications/notifications.service';
import { Lab, LabBooking, type LabBookingDocument } from './lab.schema';

/** Email to the lab for a new request. The email provider owns the wording (LB-02). */
export const LAB_NEW_REQUEST_EMAIL = 'lab_new_request';
/** Email to the lab when the patient cancels (LB-02). */
export const LAB_BOOKING_CANCELLED_EMAIL = 'lab_booking_cancelled';
/** One reminder when a request has waited about 20 hours (LB-03). */
export const LAB_REQUEST_EXPIRING_EMAIL = 'lab_request_expiring';
const WARN_AFTER_HOURS = 20;

/**
 * Messages about a lab booking (LB-01). A message holds the lab name, the booking code and a link
 * to the booking. It never holds a test name, a result or the report. Each event is keyed by the
 * booking, so a repeated job sends nothing twice. A failed send is logged by booking code only and
 * never thrown back to the lab or the job.
 */
@Injectable()
export class LabNotificationsService {
  private readonly logger = new Logger(LabNotificationsService.name);

  constructor(
    private readonly outbox: NotificationsService,
    @InjectModel(Lab.name) private readonly labs: Model<Lab>,
    private readonly config: AppConfig,
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
    @InjectModel(Membership.name) private readonly memberships: Model<Membership>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
  ) {}

  /** The request waited a day with no answer (LB-09). */
  async expired(booking: LabBookingDocument): Promise<void> {
    await this.tell(booking, 'expired', 'lab_request_expired');
  }

  /** The lab accepted the request (LB-01). */
  async accepted(booking: LabBookingDocument): Promise<void> {
    await this.tell(booking, 'accepted', 'lab_booking_accepted');
  }

  /** The lab declined the request. The reason stays in the app, not in the message (LB-01). */
  async rejected(booking: LabBookingDocument): Promise<void> {
    await this.tell(booking, 'rejected', 'lab_booking_rejected');
  }

  /** The sample has been collected (LB-01). */
  async sampleCollected(booking: LabBookingDocument): Promise<void> {
    await this.tell(booking, 'sample-collected', 'lab_sample_collected');
  }

  /** The report is ready to open in the app. The file itself is never in the message (LB-01). */
  async reportReady(booking: LabBookingDocument): Promise<void> {
    await this.tell(booking, 'report-ready', 'lab_report_ready');
  }

  /** A replacement report. Each upload notifies once; the reason stays in the lab's history (LB-12). */
  async reportUpdated(booking: LabBookingDocument): Promise<void> {
    const stamp = booking.reportUploadedAt?.toISOString() ?? 'again';
    await this.tell(booking, `report-updated:${stamp}`, 'lab_report_updated');
  }

  /**
   * The sample could not be collected. The link opens the same lab with the same tests selected.
   * The reason the lab wrote is not in the message (LB-11).
   */
  async missed(booking: LabBookingDocument): Promise<void> {
    await this.safely(booking, async () => {
      const lab = await this.labs.findById(booking.labId, { name: 1, slug: 1 }).exec();
      const ids = booking.items.map((item) => item.testId.toHexString()).join(',');
      const link = `${this.config.get('WEB_PUBLIC_URL')}/labs/${lab?.slug ?? ''}?tests=${ids}`;
      await this.outbox.notify({
        userId: booking.patientUserId,
        template: 'lab_collection_missed',
        params: () => [booking.code, lab?.name ?? 'the lab', link],
        dedupeKey: `lab:${booking._id.toHexString()}:no-show`,
        alert: true,
      });
    });
  }

  /**
   * Email the owner and staff who can answer bookings. The message is the code, the date, the
   * time window and how many tests: never a phone number or a test name (LB-02).
   */
  async requestReceived(booking: LabBookingDocument): Promise<void> {
    await this.emailLab(booking, 'requestNotifiedAt', LAB_NEW_REQUEST_EMAIL);
  }

  /** The patient cancelled. Same recipients and the same four facts (LB-02). */
  async cancelled(booking: LabBookingDocument): Promise<void> {
    await this.emailLab(booking, 'cancelNotifiedAt', LAB_BOOKING_CANCELLED_EMAIL);
  }

  /**
   * One reminder for requests that have waited about 20 hours and are still unanswered (LB-03).
   * A request that has already expired, or been accepted, rejected or cancelled, is left alone.
   */
  async warnExpiring(now = new Date()): Promise<void> {
    const warnFrom = new Date(now.getTime() - WARN_AFTER_HOURS * 3_600_000);
    const expireFrom = new Date(now.getTime() - 24 * 3_600_000);
    let due: LabBookingDocument[] = [];
    try {
      due = await this.bookings
        .find({
          status: 'requested',
          expiryWarnedAt: null,
          createdAt: { $lte: warnFrom, $gt: expireFrom },
        })
        .sort({ createdAt: 1 })
        .limit(100)
        .exec();
    } catch {
      this.logger.warn('Could not look up lab requests that are about to expire');
      return;
    }
    for (const booking of due) {
      await this.emailLab(booking, 'expiryWarnedAt', LAB_REQUEST_EXPIRING_EMAIL, {
        status: 'requested',
      });
    }
  }

  private async emailLab(
    booking: LabBookingDocument,
    stamp: 'requestNotifiedAt' | 'cancelNotifiedAt' | 'expiryWarnedAt',
    templateKey: string,
    also: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      const claimed = await this.bookings
        .findOneAndUpdate(
          { _id: booking._id, [stamp]: null, ...also },
          { $set: { [stamp]: new Date() } },
          { new: false },
        )
        .exec();
      if (!claimed) return;
      const labDoc = await this.labs.findOne({ unitId: booking.unitId }, { notifyStaff: 1 }).exec();
      const members = await this.memberships.find({ unitId: booking.unitId }).exec();
      const wanted = members.filter(
        (m) => m.role === 'owner' || (labDoc?.notifyStaff !== false && m.permissions.includes('bookings')),
      );
      const people = wanted.length
        ? await this.accounts
            .find({ _id: { $in: wanted.map((m) => m.accountId) } }, { email: 1 })
            .exec()
        : [];
      const params = [
        booking.code,
        booking.date,
        booking.window,
        String(booking.items.length),
      ];
      for (const person of people) {
        if (!person.email) continue;
        try {
          await this.email.send({ to: person.email, templateKey, language: 'en', params });
        } catch {
          this.logger.warn(`Could not email the lab about booking ${booking.code}`);
        }
      }
    } catch {
      this.logger.warn(`Could not email the lab about booking ${booking.code}`);
    }
  }

  private async tell(
    booking: LabBookingDocument,
    event: string,
    template:
      | 'lab_request_expired'
      | 'lab_booking_accepted'
      | 'lab_booking_rejected'
      | 'lab_sample_collected'
      | 'lab_report_ready'
      | 'lab_report_updated',
  ): Promise<void> {
    await this.safely(booking, async () => {
      const lab = await this.labs.findById(booking.labId, { name: 1 }).exec();
      const link = `${this.config.get('WEB_PUBLIC_URL')}/lab-bookings/${booking._id.toHexString()}`;
      await this.outbox.notify({
        userId: booking.patientUserId,
        template,
        params: () => [booking.code, lab?.name ?? 'the lab', link],
        dedupeKey: `lab:${booking._id.toHexString()}:${event}`,
        alert: true,
      });
    });
  }

  private async safely(booking: LabBookingDocument, run: () => Promise<unknown>): Promise<void> {
    try {
      await run();
    } catch {
      this.logger.warn(`Could not send a message for lab booking ${booking.code}`);
    }
  }
}
