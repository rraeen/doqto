import {
  PHARMACY_ALERTS_LIST_MAX,
  PHARMACY_EXPIRY_ALERT_DAYS,
  type PharmacyAlerts,
} from '@doqto/shared';
import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { WorkspacesService } from '../console-auth/workspaces.service';
import { PharmacyStockAlertRun } from './pharmacy-alerts.schema';
import { istDay } from './pharmacy-invoice-math';
import { PharmacyNotificationsService } from './pharmacy-notifications.service';
import { pharmacyScope } from './pharmacy-scope';
import { PharmacyProduct, PharmacyShop } from './pharmacy.schema';

/** Anyone who can manage products sees the alerts (owner, manager, pharmacist). */
const ALERTS_NEED = ['products'] as const;

const DAY_MS = 86_400_000;
/** The daily email goes out from this IST hour on. */
export const STOCK_ALERT_HOUR_IST = 8;

/** `2026-11-29` plus `n` days. */
const plusDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

const activeOf = (unitId: string) => ({ unitId: new Types.ObjectId(unitId), active: true });
const LOW = { $expr: { $lte: ['$stock', '$lowStockAt'] } };
const expiringFilter = (cutoff: string) => ({
  batches: { $elemMatch: { qty: { $gt: 0 }, expiry: { $lte: cutoff } } },
});

/** Low-stock and expiring products (PH-65), for the dashboard card and the daily email. */
@Injectable()
export class PharmacyAlertsService {
  private readonly logger = new Logger(PharmacyAlertsService.name);

  constructor(
    private readonly workspaces: WorkspacesService,
    private readonly notifications: PharmacyNotificationsService,
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    @InjectModel(PharmacyStockAlertRun.name) private readonly runs: Model<PharmacyStockAlertRun>,
  ) {}

  async forAccount(accountId: string, unitId: string, now = new Date()): Promise<PharmacyAlerts> {
    const ws = await pharmacyScope(this.workspaces, accountId, unitId, ALERTS_NEED);
    return this.compute(ws.id, now);
  }

  /** The alerts of one shop on the IST day of `now`. */
  async compute(unitId: string, now = new Date()): Promise<PharmacyAlerts> {
    const today = istDay(now);
    const cutoff = plusDays(today, PHARMACY_EXPIRY_ALERT_DAYS);
    const base = activeOf(unitId);
    const [lowStockCount, expiringCount, low, expiring] = await Promise.all([
      this.products.countDocuments({ ...base, ...LOW }).exec(),
      this.products.countDocuments({ ...base, ...expiringFilter(cutoff) }).exec(),
      this.products
        .find({ ...base, ...LOW }, { name: 1, stock: 1, lowStockAt: 1 })
        .sort({ stock: 1, name: 1 })
        .limit(PHARMACY_ALERTS_LIST_MAX)
        .lean()
        .exec(),
      this.products
        .aggregate<{ _id: Types.ObjectId; name: string; stock: number; nearest: string }>([
          { $match: { ...base, ...expiringFilter(cutoff) } },
          {
            $addFields: {
              nearest: {
                $min: {
                  $map: {
                    input: {
                      $filter: {
                        input: '$batches',
                        as: 'b',
                        cond: { $and: [{ $gt: ['$$b.qty', 0] }, { $lte: ['$$b.expiry', cutoff] }] },
                      },
                    },
                    as: 'b',
                    in: '$$b.expiry',
                  },
                },
              },
            },
          },
          { $sort: { nearest: 1, name: 1 } },
          { $limit: PHARMACY_ALERTS_LIST_MAX },
          { $project: { name: 1, stock: 1, nearest: 1 } },
        ])
        .exec(),
    ]);
    return {
      today,
      lowStockCount,
      expiringCount,
      lowStock: low.map((p) => ({
        productId: String(p._id),
        name: p.name,
        stock: p.stock,
        lowStockAt: p.lowStockAt,
      })),
      expiring: expiring.map((p) => ({
        productId: String(p._id),
        name: p.name,
        stock: p.stock,
        nearestExpiry: p.nearest,
        expired: p.nearest < today,
      })),
    };
  }

  /**
   * The daily summary email (called by the job every few minutes). From 08:00 IST, each shop that
   * is not suspended and has something to report is claimed for the day (unique `unitId + day`)
   * and then emailed. Returns how many shops were emailed.
   */
  async sendDaily(now = new Date()): Promise<number> {
    const day = istDay(now);
    const hour = new Date(now.getTime() + 330 * 60_000).getUTCHours();
    if (hour < STOCK_ALERT_HOUR_IST) return 0;
    const shops = await this.shops
      .find({ suspendedAt: { $exists: false } }, { unitId: 1 })
      .lean()
      .exec();
    let sent = 0;
    for (const shop of shops) {
      try {
        const unitId = String(shop.unitId);
        if (await this.runs.exists({ unitId: shop.unitId, day }).exec()) continue;
        const a = await this.compute(unitId, now);
        if (a.lowStockCount === 0 && a.expiringCount === 0) continue;
        try {
          await this.runs.create({
            unitId: shop.unitId,
            day,
            lowStockCount: a.lowStockCount,
            expiringCount: a.expiringCount,
          });
        } catch (e) {
          if ((e as { code?: number }).code === 11000) continue;
          throw e;
        }
        await this.notifications.onStockAlerts(shop.unitId, a.lowStockCount, a.expiringCount);
        sent += 1;
      } catch {
        this.logger.warn(`Stock alert failed for shop ${String(shop.unitId)}`);
      }
    }
    return sent;
  }
}
