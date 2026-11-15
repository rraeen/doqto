import {
  PAGE_LIMIT_DEFAULT,
  reviewerDisplayName,
  type AdminReviewFilter,
  type AdminReviewItem,
  type AdminReviewList,
  type RejectReviewRequest,
} from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { decodeOffset, encodeOffset } from '../common/http/offset-cursor';
import { Doctor } from '../doctors/doctor.schema';
import { Review, ReviewDocument } from '../reviews/review.schema';
import { ReviewsService } from '../reviews/reviews.service';
import { User } from '../users/user.schema';
import type { PlatformUser } from './platform-auth.guard';

/**
 * The Doqto team decides which reviews go public. Every review waits here; the fraud score is
 * only a hint. A clinic or doctor has no route into this (design: admin-only approval).
 */
@Injectable()
export class PlatformReviewsService {
  constructor(
    @InjectModel(Review.name) private readonly reviews: Model<Review>,
    @InjectModel(Doctor.name) private readonly doctors: Model<Doctor>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly reviewsService: ReviewsService,
    private readonly audit: AuditService,
  ) {}

  /** Waiting reviews (default), or published reviews that someone reported; riskiest first. */
  async list(q: {
    state?: AdminReviewFilter;
    cursor?: string;
    limit?: number;
  }): Promise<AdminReviewList> {
    const limit = q.limit ?? PAGE_LIMIT_DEFAULT;
    const offset = decodeOffset(q.cursor);
    const filter =
      q.state === 'reported'
        ? { state: 'published' as const, 'reports.0': { $exists: true } }
        : { state: 'held_for_review' as const };
    const rows = await this.reviews
      .find(filter)
      .sort({ 'fraud.score': -1, submittedAt: 1, _id: 1 })
      .skip(offset)
      .limit(limit + 1)
      .exec();
    const page = rows.slice(0, limit);
    return {
      items: await this.items(page),
      nextCursor: rows.length > limit ? encodeOffset(offset + limit) : null,
    };
  }

  async approve(admin: PlatformUser, id: string, now = new Date()): Promise<AdminReviewItem> {
    const r = await this.decide(id, ['held_for_review'], {
      $set: { state: 'published', publishAt: now },
      $unset: { rejection: 1 },
    });
    await this.reviewsService.refreshDoctor(r.doctorId, now);
    await this.audit.record({
      actorUserId: admin.id,
      action: 'review.approve',
      entity: 'review',
      entityId: r._id,
      before: { state: 'held_for_review' },
      after: { state: 'published', fraudScore: r.fraud?.score ?? null },
    });
    return this.one(r);
  }

  /** Rejects a waiting review, or takes down a published one that was reported. */
  async reject(
    admin: PlatformUser,
    id: string,
    body: RejectReviewRequest,
    now = new Date(),
  ): Promise<AdminReviewItem> {
    const r = await this.decide(id, ['held_for_review', 'published'], {
      $set: {
        state: 'hidden',
        countsInSummary: false,
        rejection: {
          reason: body.reason,
          ...(body.note?.trim() ? { note: body.note.trim() } : {}),
          by: admin.id,
          at: now,
        },
      },
    });
    await this.reviewsService.refreshDoctor(r.doctorId, now);
    await this.audit.record({
      actorUserId: admin.id,
      action: 'review.reject',
      entity: 'review',
      entityId: r._id,
      after: { state: 'hidden', reason: body.reason },
    });
    return this.one(r);
  }

  /** Applies the change only while the review is still in one of `from`, so a double click is a 409. */
  private async decide(
    id: string,
    from: Array<'held_for_review' | 'published'>,
    update: Record<string, unknown>,
  ): Promise<ReviewDocument> {
    if (!isValidObjectId(id)) throw AppException.notFound('Review not found');
    const done = await this.reviews
      .findOneAndUpdate({ _id: id, state: { $in: from } }, update, { new: true })
      .exec();
    if (done) return done;
    if (!(await this.reviews.exists({ _id: id }).exec())) {
      throw AppException.notFound('Review not found');
    }
    throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', 'This review was already decided.');
  }

  private async one(r: ReviewDocument): Promise<AdminReviewItem> {
    return (await this.items([r]))[0]!;
  }

  private async items(rows: ReviewDocument[]): Promise<AdminReviewItem[]> {
    const [doctors, users] = await Promise.all([
      this.doctors
        .find({ _id: { $in: rows.map((r) => r.doctorId) } }, { name: 1, slug: 1 })
        .lean()
        .exec(),
      this.users
        .find({ _id: { $in: rows.map((r) => r.patientUserId) } }, { name: 1 })
        .lean()
        .exec(),
    ]);
    const doctorById = new Map(doctors.map((d) => [d._id.toHexString(), d]));
    const nameById = new Map(users.map((u) => [u._id.toHexString(), u.name]));
    return rows.map((r) => {
      const d = doctorById.get(r.doctorId.toHexString());
      return {
        id: r.id,
        doctor: { id: r.doctorId.toHexString(), name: d?.name ?? '', slug: d?.slug ?? '' },
        reviewerName: reviewerDisplayName(
          nameById.get((r.patientUserId as Types.ObjectId).toHexString()),
        ),
        ratings: {
          waitTime: r.ratings.waitTime,
          explanation: r.ratings.explanation,
          behaviour: r.ratings.behaviour,
          facilities: r.ratings.facilities,
          valueForMoney: r.ratings.valueForMoney,
        },
        wouldRecommend: r.wouldRecommend,
        reason: r.visitReason,
        text: r.text ?? null,
        state: r.state,
        fraudScore: r.fraud?.score ?? 0,
        fraudSignals: r.fraud?.signals ?? [],
        reportCount: r.reports.length,
        submittedAt: r.submittedAt.toISOString(),
      };
    });
  }
}
