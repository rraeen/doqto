import {
  DoctorReviewsQuerySchema,
  REPLY_EDIT_HOURS,
  ReplyToReviewRequestSchema,
  reviewerDisplayName,
  type DoctorReviewsConsole,
  type PublicReview,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { AppConfig } from '../config/app-config.service';
import { Doctor } from '../doctors/doctor.schema';
import { doctorNameParam } from '../notifications/message-format';
import { NotificationsService } from '../notifications/notifications.service';
import { checkReply } from '../reviews/reply-guard';
import { Review } from '../reviews/review.schema';
import { ReviewsService, toPublicReview } from '../reviews/reviews.service';
import { User } from '../users/user.schema';
import { requireOwner, WorkspacesService } from './workspaces.service';

const HOUR = 3_600_000;

/**
 * A doctor's own reviews in the console: the approved ones, a count of those still waiting, and
 * one public reply per review. A reply never changes a review's visibility or weight; there is no
 * route here for that (ADR 0008).
 */
@Injectable()
export class UnitReviewsService {
  constructor(
    @InjectModel(Review.name) private readonly reviews: Model<Review>,
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly workspaces: WorkspacesService,
    private readonly reviewsService: ReviewsService,
    private readonly notifications: NotificationsService,
    private readonly config: AppConfig,
  ) {}

  /** The doctor behind this account's approved doctor service; anything else has no reviews. */
  private async own(accountId: string, unitId: string) {
    const ws = await this.workspaces.open(accountId, unitId);
    if (ws.kind !== 'doctor') throw AppException.notFound('This service has no reviews');
    // Speaking for the doctor in public is the owner's alone.
    requireOwner(ws);
    const doctor = await this.doctors
      .findOne({ unitId: new Types.ObjectId(unitId) }, { name: 1, slug: 1 })
      .lean()
      .exec();
    if (!doctor) throw AppException.notFound('No doctor profile yet');
    return doctor;
  }

  async list(accountId: string, unitId: string, rawQuery: unknown): Promise<DoctorReviewsConsole> {
    const doctor = await this.own(accountId, unitId);
    const q = zodCheck(DoctorReviewsQuerySchema, rawQuery);
    const [page, pendingCount] = await Promise.all([
      this.reviewsService.publishedPage(doctor._id, q),
      this.reviews.countDocuments({ doctorId: doctor._id, state: 'held_for_review' }).exec(),
    ]);
    return { pendingCount, items: page.items, nextCursor: page.nextCursor };
  }

  /** One reply per review; the text can be changed for 48 hours after it was posted. */
  async reply(
    accountId: string,
    unitId: string,
    reviewId: string,
    raw: unknown,
    now = new Date(),
  ): Promise<PublicReview> {
    const doctor = await this.own(accountId, unitId);
    const body = zodCheck(ReplyToReviewRequestSchema, raw);
    const r = isValidObjectId(reviewId)
      ? await this.reviews.findOne({ _id: reviewId, doctorId: doctor._id }).exec()
      : null;
    if (!r) throw AppException.notFound('Review not found');
    if (r.state !== 'published') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'You can reply once the review is approved.',
      );
    }
    const reviewer = await this.users.findById(r.patientUserId, { name: 1 }).lean().exec();
    const check = checkReply(body.text, reviewerDisplayName(reviewer?.name));
    if (!check.ok) {
      const message =
        check.reason === 'phone'
          ? "Don't include phone numbers in a public reply."
          : "Don't use the patient's name in a public reply.";
      throw new AppException(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION_FAILED', message, {
        issues: [{ path: 'text', message }],
      });
    }

    const first = !r.reply;
    if (r.reply?.editableUntil && r.reply.editableUntil.getTime() < now.getTime()) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'A reply can be changed for 48 hours after you post it.',
      );
    }
    // Only the reply is written: never the state, the weight or the score.
    const filter = first
      ? { _id: r._id, reply: { $exists: false } }
      : { _id: r._id, 'reply.editableUntil': { $gte: now } };
    const update = first
      ? {
          $set: {
            reply: {
              text: body.text,
              by: new Types.ObjectId(accountId),
              at: now,
              editableUntil: new Date(now.getTime() + REPLY_EDIT_HOURS * HOUR),
            },
          },
        }
      : { $set: { 'reply.text': body.text } };
    const saved = await this.reviews.findOneAndUpdate(filter, update, { new: true }).exec();
    if (!saved) {
      throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', 'This reply was just changed.');
    }
    if (first) {
      await this.notifications.notify({
        userId: r.patientUserId,
        template: 'review_replied',
        params: () => [
          doctorNameParam(doctor.name),
          `${this.config.get('WEB_PUBLIC_URL')}/doctors/${doctor.slug}`,
        ],
        dedupeKey: `review-reply:${r.id}`,
        sendAfter: now,
      });
    }
    return toPublicReview(saved, reviewer?.name);
  }
}
