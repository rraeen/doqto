import { PHARMACY_PICKUP_WINDOW_HOURS } from '@doqto/shared';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { JobRunner } from '../jobs/job-runner.service';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';
import { PharmacyOrdersService } from './pharmacy-orders.service';

/** Orders handled in one run, oldest first. The next run picks up the rest. */
export const PICKUP_EXPIRY_BATCH = 100;

export interface PickupExpiryResult {
  /** Cancelled by this run (stock given back, a paid order refunded in full). */
  cancelled: number;
  /** Left alone: someone else moved the order first, or it was not overdue when read again. */
  skipped: number;
  /** Could not be cancelled (logged by order number only); the next run tries again. */
  failed: number;
}

const WINDOW_MS = PHARMACY_PICKUP_WINDOW_HOURS * 3_600_000;

/** When the order became ready for pickup (the latest such entry), or `null`. */
function readyAt(o: PharmacyOrderDocument): Date | null {
  const h = [...o.statusHistory].reverse().find((e) => e.status === 'ready_for_pickup');
  return h ? h.at : null;
}

/** The moment an uncollected pickup order is cancelled: ready time plus the window. */
export function pickupDeadline(o: PharmacyOrderDocument): Date | null {
  const at = readyAt(o);
  return at ? new Date(at.getTime() + WINDOW_MS) : null;
}

/**
 * Cancels pickup orders nobody collected within `PHARMACY_PICKUP_WINDOW_HOURS` (PH-102). Goes
 * through `release(order, 'cancelled', 'system')`: one conditional status update, so the stock
 * returns once and the full refund starts once, even if two runs overlap.
 */
@Injectable()
export class PharmacyPickupExpiryService {
  private readonly logger = new Logger(PharmacyPickupExpiryService.name);

  constructor(
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    private readonly ordersService: PharmacyOrdersService,
  ) {}

  async expireUncollected(
    now: Date = new Date(),
    limit = PICKUP_EXPIRY_BATCH,
  ): Promise<PickupExpiryResult> {
    const result: PickupExpiryResult = { cancelled: 0, skipped: 0, failed: 0 };
    const cutoff = new Date(now.getTime() - WINDOW_MS);
    const candidates = await this.orders
      .find(
        {
          status: 'ready_for_pickup',
          statusHistory: { $elemMatch: { status: 'ready_for_pickup', at: { $lte: cutoff } } },
        },
        { _id: 1 },
      )
      .sort({ updatedAt: 1, _id: 1 })
      .limit(limit)
      .lean()
      .exec();
    for (const c of candidates) {
      let number = c._id.toHexString();
      try {
        const fresh = await this.ordersService.byId(c._id.toHexString());
        number = fresh.number;
        const due = pickupDeadline(fresh);
        if (fresh.status !== 'ready_for_pickup' || !due || due.getTime() > now.getTime()) {
          result.skipped += 1;
          continue;
        }
        await this.ordersService.release(fresh, 'cancelled', 'system', 'Not collected in time');
        result.cancelled += 1;
      } catch (e) {
        if (e instanceof AppException && (e.code === 'CONFLICT' || e.code === 'NOT_FOUND')) {
          result.skipped += 1;
        } else {
          result.failed += 1;
          this.logger.error(
            `Could not cancel pickup order ${number}: ${e instanceof Error ? e.name : 'error'}`,
          );
        }
      }
    }
    return result;
  }
}

/** Runs the pickup expiry every 10 minutes when `JOBS_ENABLED`. */
@Injectable()
export class PharmacyPickupExpiryJobs implements OnModuleInit {
  constructor(
    private readonly runner: JobRunner,
    private readonly expiry: PharmacyPickupExpiryService,
  ) {}

  onModuleInit(): void {
    this.runner.every('pharmacy-expire-pickup', 10 * 60_000, async () => {
      await this.expiry.expireUncollected();
    });
  }
}
