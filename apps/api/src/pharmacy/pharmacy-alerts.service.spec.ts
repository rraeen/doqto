import { PharmacyAlertsSchema } from '@doqto/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { PharmacyStockAlertRun, PharmacyStockAlertRunSchema } from './pharmacy-alerts.schema';
import { PharmacyAlertsService } from './pharmacy-alerts.service';
import { PharmacyNotificationsService } from './pharmacy-notifications.service';
import {
  PharmacyProduct,
  PharmacyProductSchema,
  PharmacyShop,
  PharmacyShopSchema,
} from './pharmacy.schema';

interface Member {
  role: 'owner' | 'staff';
  permissions: string[];
}
const members = new Map<string, Member>();
const workspaces = {
  open: async (accountId: string, unitId: string) => {
    const m = members.get(accountId);
    if (!m) throw AppException.notFound('Not found');
    return { id: unitId, kind: 'pharmacy', status: 'verified', ...m };
  },
};
const OWNER = 'a'.repeat(24);
const MANAGER = 'b'.repeat(24);
const PHARMACIST = 'c'.repeat(24);
const NOBODY = 'd'.repeat(24);
const STRANGER = 'e'.repeat(24);

/** 10:30 IST on 29 Nov 2026; 30 days on is 2026-12-29. */
const NOW = new Date('2026-11-29T05:00:00Z');
const EARLY = new Date('2026-11-29T01:00:00Z'); // 06:30 IST

describe('PharmacyAlertsService (PH-65)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let products: Model<PharmacyProduct>;
  let shops: Model<PharmacyShop>;
  let runs: Model<PharmacyStockAlertRun>;
  let service: PharmacyAlertsService;
  const notifications = { onStockAlerts: jest.fn().mockResolvedValue(undefined) };
  const unitId = new Types.ObjectId();
  const otherUnit = new Types.ObjectId();
  const u = unitId.toHexString();

  const add = (
    unit: Types.ObjectId,
    name: string,
    o: Partial<{
      stock: number;
      lowStockAt: number;
      active: boolean;
      batches: { batchNo: string; expiry: string; qty: number }[];
    }> = {},
  ) =>
    products.create({
      unitId: unit,
      name,
      form: 'tablet',
      mrpPaise: 1000,
      pricePaise: 900,
      stock: 50,
      lowStockAt: 5,
      active: true,
      batches: [],
      ...o,
    });

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph65' }).asPromise();
    products = conn.model(PharmacyProduct.name, PharmacyProductSchema);
    shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    runs = conn.model(PharmacyStockAlertRun.name, PharmacyStockAlertRunSchema);
    await runs.init();
    service = new PharmacyAlertsService(
      workspaces as never,
      notifications as never,
      products,
      shops,
      runs,
    );
    members.set(OWNER, { role: 'owner', permissions: [] });
    members.set(MANAGER, {
      role: 'staff',
      permissions: ['orders', 'products', 'categories', 'dispatch', 'shopProfile', 'shopSettings'],
    });
    members.set(PHARMACIST, { role: 'staff', permissions: ['orders', 'products', 'categories'] });
    members.set(NOBODY, { role: 'staff', permissions: ['orders'] });
  });
  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });
  beforeEach(async () => {
    await Promise.all([products.deleteMany({}), shops.deleteMany({}), runs.deleteMany({})]);
    notifications.onStockAlerts.mockClear();
  });

  it('counts stock equal to the threshold, below it and out of stock; not above it', async () => {
    await add(unitId, 'Equal', { stock: 5, lowStockAt: 5 });
    await add(unitId, 'Below', { stock: 2, lowStockAt: 5 });
    await add(unitId, 'Out', { stock: 0, lowStockAt: 5 });
    await add(unitId, 'Above', { stock: 6, lowStockAt: 5 });
    const a = PharmacyAlertsSchema.parse(await service.forAccount(OWNER, u, NOW));
    expect(a.lowStockCount).toBe(3);
    expect(a.lowStock.map((p) => p.name)).toEqual(['Out', 'Below', 'Equal']);
    expect(a.lowStock[0]).toMatchObject({ stock: 0, lowStockAt: 5 });
    expect(a.today).toBe('2026-11-29');
  });

  it('uses a 30-day expiry window, today included, and flags expired batches', async () => {
    const b = (expiry: string, qty = 3) => [{ batchNo: 'B1', expiry, qty }];
    await add(unitId, 'On day 30', { batches: b('2026-12-29') });
    await add(unitId, 'Day 31', { batches: b('2026-12-30') });
    await add(unitId, 'Expired', { batches: b('2026-11-28') });
    await add(unitId, 'Today', { batches: b('2026-11-29') });
    await add(unitId, 'Empty batch', { batches: b('2026-12-01', 0) });
    await add(unitId, 'Two batches', {
      batches: [
        { batchNo: 'X', expiry: '2027-06-01', qty: 4 },
        { batchNo: 'Y', expiry: '2026-12-10', qty: 4 },
      ],
    });
    const a = await service.forAccount(PHARMACIST, u, NOW);
    expect(a.expiringCount).toBe(4);
    expect(a.expiring.map((p) => [p.name, p.nearestExpiry, p.expired])).toEqual([
      ['Expired', '2026-11-28', true],
      ['Today', '2026-11-29', false],
      ['Two batches', '2026-12-10', false],
      ['On day 30', '2026-12-29', false],
    ]);
  });

  it('leaves out inactive products and other shops, and caps the lists at 20 with full counts', async () => {
    await add(unitId, 'Hidden', { stock: 0, active: false });
    await add(otherUnit, 'Elsewhere', { stock: 0 });
    for (let i = 0; i < 23; i++) await add(unitId, `Low ${i}`, { stock: 1 });
    const a = await service.forAccount(OWNER, u, NOW);
    expect(a.lowStockCount).toBe(23);
    expect(a.lowStock).toHaveLength(20);
    expect(a.lowStock.some((p) => p.name === 'Hidden' || p.name === 'Elsewhere')).toBe(false);
    const none = await service.forAccount(OWNER, u, NOW).then((r) => r.expiringCount);
    expect(none).toBe(0);
  });

  it('role matrix: owner, manager and pharmacist read; staff without products and strangers get 403', async () => {
    for (const who of [OWNER, MANAGER, PHARMACIST]) {
      await expect(service.forAccount(who, u, NOW)).resolves.toBeDefined();
    }
    for (const who of [NOBODY, STRANGER]) {
      await expect(service.forAccount(who, u, NOW)).rejects.toMatchObject({ status: 403 });
    }
  });

  describe('the daily email', () => {
    const shop = (unit: Types.ObjectId, extra: object = {}) =>
      shops.collection.insertOne({ unitId: unit, name: 'S', slug: unit.toHexString(), ...extra });

    it('sends once per shop per day, with counts only, from 08:00 IST', async () => {
      await shop(unitId);
      await add(unitId, 'Secret Medicine X', {
        stock: 1,
        batches: [{ batchNo: 'B', expiry: '2026-11-30', qty: 2 }],
      });
      expect(await service.sendDaily(EARLY)).toBe(0);
      expect(await service.sendDaily(NOW)).toBe(1);
      expect(await service.sendDaily(NOW)).toBe(0);
      expect(await service.sendDaily(new Date('2026-11-29T10:00:00Z'))).toBe(0);
      expect(notifications.onStockAlerts).toHaveBeenCalledTimes(1);
      expect(notifications.onStockAlerts).toHaveBeenCalledWith(unitId, 1, 1);
      expect(JSON.stringify(notifications.onStockAlerts.mock.calls)).not.toContain('Secret');
      expect(await service.sendDaily(new Date('2026-11-30T05:00:00Z'))).toBe(1);
    });

    it('skips shops with nothing to report and suspended shops', async () => {
      await shop(unitId);
      await shop(otherUnit, { suspendedAt: new Date() });
      await add(otherUnit, 'Low', { stock: 0 });
      expect(await service.sendDaily(NOW)).toBe(0);
      expect(notifications.onStockAlerts).not.toHaveBeenCalled();
    });
  });
});

describe('PharmacyNotificationsService.onStockAlerts (PH-65)', () => {
  it('emails the owner and staff with products; parameters are the two counts only', async () => {
    const ids = [new Types.ObjectId(), new Types.ObjectId(), new Types.ObjectId()];
    const people = [
      { id: ids[0]!, email: 'o@x.example', role: 'owner', permissions: [] },
      { id: ids[1]!, email: 'p@x.example', role: 'staff', permissions: ['products'] },
      { id: ids[2]!, email: 'd@x.example', role: 'staff', permissions: ['dispatch'] },
    ];
    const sent: { to: string; templateKey: string; params: readonly string[] }[] = [];
    const service = new PharmacyNotificationsService(
      {} as never,
      {} as never,
      {
        find: () => ({
          exec: async () =>
            people.map((p) => ({ accountId: p.id, role: p.role, permissions: p.permissions })),
        }),
      } as never,
      {
        find: (f: { _id: { $in: Types.ObjectId[] } }) => ({
          exec: async () =>
            people
              .filter((p) => f._id.$in.some((i) => i.equals(p.id)))
              .map((p) => ({ email: p.email })),
        }),
      } as never,
      {
        send: async (m: { to: string; templateKey: string; params: readonly string[] }) => {
          sent.push(m);
          return {};
        },
      } as never,
    );
    await service.onStockAlerts(new Types.ObjectId(), 4, 2);
    expect(sent.map((m) => m.to).sort()).toEqual(['o@x.example', 'p@x.example']);
    for (const m of sent) {
      expect(m.templateKey).toBe('pharmacy_stock_alerts');
      expect(m.params).toEqual(['4', '2']);
    }
  });
});
