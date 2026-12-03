import { type PlatformTotals, type PlatformTotalsRow, type PlatformZoneTotals } from '@doqto/shared';
import { Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { PharmacyOrder } from '../pharmacy/pharmacy-order.schema';
import { PharmacyShop } from '../pharmacy/pharmacy.schema';
import { Zone } from '../zones/zone.schema';
import type { PlatformUser } from './platform-auth.guard';
import { unrestricted } from './platform-scope';
import { PlatformScopeService } from './platform-scope.service';

const EARNED = new Set(['delivered', 'picked_up']);

/** A pharmacy order reduced to the fields a total may use. */
export interface TotalsSource {
  createdAt: Date;
  status: string;
  unitId?: { toString(): string } | string;
  bill?: { totalPaise?: number };
  deliveredAt?: Date | null;
  statusHistory?: { status: string; at: Date }[];
}

function istDay(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

function atStatus(row: TotalsSource, status: string): Date | null {
  const hit = row.statusHistory?.find((h) => h.status === status);
  return hit ? new Date(hit.at) : null;
}

function minutes(from: Date | null, to: Date | null): number | null {
  if (!from || !to) return null;
  const n = (to.getTime() - from.getTime()) / 60_000;
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round(values.reduce((n, v) => n + v, 0) / values.length);
}

/** Day rows from orders. Copies none of the source fields, so a name or an id cannot leak. */
export function totalsFromOrders(rows: readonly TotalsSource[]): PlatformTotals {
  const byDay = new Map<
    string,
    { count: number; revenue: number; delivery: number[]; approval: number[] }
  >();
  for (const row of rows) {
    const day = istDay(new Date(row.createdAt));
    const bucket = byDay.get(day) ?? { count: 0, revenue: 0, delivery: [], approval: [] };
    bucket.count += 1;
    if (EARNED.has(row.status)) bucket.revenue += row.bill?.totalPaise ?? 0;
    const delivered = minutes(
      atStatus(row, 'dispatched'),
      row.deliveredAt ? new Date(row.deliveredAt) : atStatus(row, 'delivered'),
    );
    if (delivered !== null) bucket.delivery.push(delivered);
    const approved = minutes(atStatus(row, 'placed'), atStatus(row, 'accepted'));
    if (approved !== null) bucket.approval.push(approved);
    byDay.set(day, bucket);
  }
  const items: PlatformTotalsRow[] = [...byDay.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([day, b]) => ({
      day,
      orderCount: b.count,
      revenuePaise: b.revenue,
      averageDeliveryMinutes: mean(b.delivery),
      averageApprovalMinutes: mean(b.approval),
    }));
  return { items };
}

/** One row per zone. Copies none of the source fields, so a name or an id cannot leak (AN-02). */
export function zoneTotalsFromOrders(
  rows: readonly (TotalsSource & { zoneId: string; zoneName: string })[],
): PlatformZoneTotals {
  const byZone = new Map<
    string,
    { name: string; count: number; revenue: number; delivery: number[]; approval: number[] }
  >();
  for (const row of rows) {
    const bucket = byZone.get(row.zoneId) ?? {
      name: row.zoneName,
      count: 0,
      revenue: 0,
      delivery: [],
      approval: [],
    };
    bucket.count += 1;
    if (EARNED.has(row.status)) bucket.revenue += row.bill?.totalPaise ?? 0;
    const delivered = minutes(
      atStatus(row, 'dispatched'),
      row.deliveredAt ? new Date(row.deliveredAt) : atStatus(row, 'delivered'),
    );
    if (delivered !== null) bucket.delivery.push(delivered);
    const approved = minutes(atStatus(row, 'placed'), atStatus(row, 'accepted'));
    if (approved !== null) bucket.approval.push(approved);
    byZone.set(row.zoneId, bucket);
  }
  return {
    items: [...byZone.entries()]
      .sort((a, b) => a[1].name.localeCompare(b[1].name))
      .map(([zoneId, b]) => ({
        zoneId,
        zoneName: b.name,
        orderCount: b.count,
        revenuePaise: b.revenue,
        averageDeliveryMinutes: mean(b.delivery),
        averageApprovalMinutes: mean(b.approval),
      })),
  };
}

/** Totals for the analyst dashboard. The query asks only for the fields the rows use. */
@Injectable()
export class PlatformReportsService {
  constructor(
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @Optional() @InjectModel(PharmacyShop.name) private readonly shops?: Model<PharmacyShop>,
    @Optional() @InjectModel(Zone.name) private readonly zoneDocs?: Model<Zone>,
    @Optional() private readonly scope?: PlatformScopeService,
  ) {}

  /** Day totals. A limited person only counts the orders of their shops. */
  async totals(viewer?: PlatformUser): Promise<PlatformTotals> {
    const rows = (await this.orders
      .find({})
      .select({
        _id: 0,
        unitId: 1,
        createdAt: 1,
        status: 1,
        'bill.totalPaise': 1,
        deliveredAt: 1,
        'statusHistory.status': 1,
        'statusHistory.at': 1,
      })
      .lean()
      .exec()) as unknown as TotalsSource[];
    return totalsFromOrders(await this.inScope(rows, viewer));
  }

  private async inScope(rows: TotalsSource[], viewer?: PlatformUser): Promise<TotalsSource[]> {
    if (!this.scope || unrestricted(viewer)) return rows;
    const ids = await this.scope.visibleUnitIds(viewer);
    if (ids === 'all') return rows;
    const allowed = new Set(ids);
    return rows.filter((r) => allowed.has(String(r.unitId)));
  }

  /** The same four numbers, one row per zone (AN-02). A limited person only sees their shops. */
  async byZone(viewer?: PlatformUser): Promise<PlatformZoneTotals> {
    const rows = (await this.orders
      .find({})
      .select({
        _id: 0,
        unitId: 1,
        createdAt: 1,
        status: 1,
        'bill.totalPaise': 1,
        deliveredAt: 1,
        'statusHistory.status': 1,
        'statusHistory.at': 1,
      })
      .lean()
      .exec()) as unknown as TotalsSource[];
    const visible = await this.inScope(rows, viewer);
    const unitIds = [
      ...new Set(visible.map((r) => String(r.unitId ?? '')).filter((id) => Types.ObjectId.isValid(id))),
    ];
    const shops = this.shops
      ? await this.shops
          .find({ unitId: { $in: unitIds.map((id) => new Types.ObjectId(id)) } })
          .select('unitId zoneId')
          .lean()
          .exec()
      : [];
    const zoneByUnit = new Map(shops.map((s) => [String(s.unitId), s.zoneId ?? '']));
    const zoneIds = [...new Set([...zoneByUnit.values()].filter((id) => Types.ObjectId.isValid(id)))];
    const zones = this.zoneDocs
      ? await this.zoneDocs
          .find({ _id: { $in: zoneIds } })
          .select('name')
          .lean()
          .exec()
      : [];
    const nameByZone = new Map(zones.map((z) => [String(z._id), z.name]));
    return zoneTotalsFromOrders(
      visible.map((row) => {
        const zoneId = zoneByUnit.get(String(row.unitId)) || 'none';
        return { ...row, zoneId, zoneName: nameByZone.get(zoneId) ?? '' };
      }),
    );
  }
}
