import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { conflict } from '../appointments/booking.service';
import { LabProblem } from './lab-problem.schema';
import { LabBooking } from './lab.schema';

/**
 * What account deletion does with lab problem reports (LB-22), as with pharmacy disputes: an open
 * report blocks deletion. Closed ones stay; they hold ids and a fixed reason, nothing personal.
 * A refund still owed on a lab booking (LB-36) blocks it too, so it is never lost with the account.
 */
@Injectable()
export class LabAccountDeletionService {
  constructor(
    @InjectModel(LabProblem.name) private readonly problems: Model<LabProblem>,
    @InjectModel(LabBooking.name) private readonly bookings: Model<LabBooking>,
  ) {}

  /** Throws a 409 while money is still on its way back for a lab booking (LB-36). */
  async assertNoOwedRefunds(userId: Types.ObjectId): Promise<void> {
    const n = await this.bookings
      .countDocuments({ patientUserId: userId, 'onlinePayment.status': 'refund_pending' })
      .exec();
    if (n > 0) {
      throw conflict(
        `A refund for ${n === 1 ? 'a lab booking is' : `${n} lab bookings is`} still on its way. Try again once ${n === 1 ? 'it has' : 'they have'} reached you.`,
      );
    }
  }

  /** Throws a 409 naming how many reports are open, never which ones. */
  async assertNoOpenProblems(userId: Types.ObjectId): Promise<void> {
    const n = await this.problems.countDocuments({ userId, status: 'open' }).exec();
    if (n > 0) {
      throw conflict(
        `You have ${n} open lab problem ${n === 1 ? 'report' : 'reports'}. Wait for Doqto support to close ${n === 1 ? 'it' : 'them'} before deleting your account.`,
      );
    }
  }
}
