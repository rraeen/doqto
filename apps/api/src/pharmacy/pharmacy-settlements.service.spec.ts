import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { PlatformAuthGuard } from '../console-auth/platform-auth.guard';
import { PharmacyLedgerEntry, PharmacyLedgerSchema } from './pharmacy-ledger.schema';
import { PharmacyLedgerService } from './pharmacy-ledger.service';
import {
  PharmacyAdminSettlementsController,
  PharmacyShopSettlementsController,
} from './pharmacy-settlements.controller';
import { PharmacySettlementsService } from './pharmacy-settlements.service';
import { PharmacySettlementRecord, PharmacySettlementSchema } from './pharmacy-settlement.schema';
import { PharmacyShop, PharmacyShopSchema } from './pharmacy.schema';
import { PharmacyOrder, PharmacyOrderSchema } from './pharmacy-order.schema';

const admin = { id: 'f'.repeat(24), name: 'Staff' };
const OWNER = 'a'.repeat(24);
const MANAGER = 'b'.repeat(24);
const STRANGER = 'd'.repeat(24);
const members = new Map<string, { role: 'owner' | 'staff'; permissions: string[] }>([
  [OWNER, { role: 'owner', permissions: [] }],
  [MANAGER, { role: 'staff', permissions: ['shopSettings', 'orders'] }],
]);
const workspaces = {
  open: async (accountId: string, unitId: string) => {
    const m = members.get(accountId);
    if (!m) throw AppException.notFound('Not found');
    return { id: unitId, kind: 'pharmacy', status: 'verified', ...m };
  },
};
const audits: { action: string; after?: Record<string, unknown> }[] = [];
const audit = {
  record: async (e: { action: string; after?: Record<string, unknown> }) => void audits.push(e),
};

const PERIOD = '2026-11-29';
const DELIVERED = new Date('2026-11-25T06:00:00Z');

describe('PharmacySettlementsService (PH-62)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let ledger: Model<PharmacyLedgerEntry>;
  let shops: Model<PharmacyShop>;
  let service: PharmacySettlementsService;
  let n = 0;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph62' }).asPromise();
    ledger = conn.model(PharmacyLedgerEntry.name, PharmacyLedgerSchema);
    shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    const orders = conn.model(PharmacyOrder.name, PharmacyOrderSchema);
    const statements = conn.model(PharmacySettlementRecord.name, PharmacySettlementSchema);
    await Promise.all([ledger.init(), statements.init()]);
    service = new PharmacySettlementsService(
      statements,
      ledger,
      shops,
      new PharmacyLedgerService(ledger, orders, shops),
      workspaces as never,
      audit as never,
    );
  });
  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  async function shop(): Promise<Types.ObjectId> {
    const unitId = new Types.ObjectId();
    await shops.collection.insertOne({ unitId, name: `Shop ${++n}`, slug: `s${n}` });
    return unitId;
  }
  /** One delivered order: sale, optional fee, commission. */
  async function sold(
    unitId: Types.ObjectId,
    items: number,
    opts: { fee?: number; commission?: number; at?: Date } = {},
  ) {
    const orderId = new Types.ObjectId();
    const orderNumber = `PH-T-${++n}`;
    const base = {
      unitId,
      orderId,
      orderNumber,
      at: opts.at ?? DELIVERED,
      eligibleAt: opts.at ?? DELIVERED,
      settlementId: null,
    };
    const rows = [
      { ...base, type: 'sale', key: 'sale', amountPaise: items, meta: {} },
      {
        ...base,
        type: 'commission',
        key: 'commission',
        amountPaise: -(opts.commission ?? 0),
        meta: {},
      },
    ];
    if (opts.fee)
      rows.push({ ...base, type: 'delivery_fee', key: 'fee', amountPaise: opts.fee, meta: {} });
    await ledger.collection.insertMany(rows);
    return orderId;
  }
  async function refund(
    unitId: Types.ObjectId,
    orderId: Types.ObjectId,
    amount: number,
    feePaise = 0,
    at = DELIVERED,
  ) {
    await ledger.collection.insertOne({
      unitId,
      orderId,
      orderNumber: `PH-R-${++n}`,
      type: 'refund',
      key: `r${n}`,
      amountPaise: -amount,
      at,
      eligibleAt: at,
      settlementId: null,
      meta: { feePaise },
    });
  }

  it('a finance statement has the shop, the amounts and order numbers, and no patient fields (FN-02)', async () => {
    const u = await shop();
    await sold(u, 8000, { fee: 1000, commission: 400 });
    const made = await service.generate(
      { ...admin, permissions: ['settlements.manage'] },
      { unitId: u.toHexString(), periodTo: PERIOD },
    );
    const detail = await service.adminOne(made.settlement!.id);
    expect(detail.shopName).toContain('Shop');
    expect(detail.netPaise).toBe(7600);
    expect(detail.lines.map((l) => l.orderNumber).some((n) => n.startsWith('PH-'))).toBe(true);
    const payload = JSON.parse(JSON.stringify(detail)) as Record<string, unknown>;
    expect(payload).not.toHaveProperty('address');
    expect(payload).not.toHaveProperty('phone');
    expect(payload).not.toHaveProperty('items');
    for (const line of detail.lines) {
      expect(line).not.toHaveProperty('address');
      expect(line).not.toHaveProperty('phone');
      expect(line).not.toHaveProperty('items');
    }
  });

  it('statement math equals the ledger sums; the delivery fee is shown, not in the net', async () => {
    const u = await shop();
    const o1 = await sold(u, 10000, { fee: 4000, commission: 1000 });
    await sold(u, 5000, { commission: 500 });
    await refund(u, o1, 2000);
    const r = await service.generate(admin, { unitId: u.toHexString(), periodTo: PERIOD });
    expect(r.status).toBe('created');
    const s = r.settlement!;
    expect([
      s.grossPaise,
      s.commissionPaise,
      s.refundsPaise,
      s.deliveryFeesPaise,
      s.netPaise,
    ]).toEqual([15000, 1500, 2000, 4000, 11500]);
    expect(s.orderCount).toBe(2);
    const sums = await ledger
      .aggregate<{ t: number }>([
        { $match: { settlementId: new Types.ObjectId(s.id) } },
        { $group: { _id: null, t: { $sum: '$amountPaise' } } },
      ])
      .exec();
    // Ledger total includes the 4000 fee; the net leaves it out.
    expect(sums[0]!.t - 4000).toBe(s.netPaise);
    const detail = await service.adminOne(s.id);
    expect(detail.lines).toHaveLength(6);
    expect(JSON.stringify(detail)).not.toMatch(/Secret|phone|address|userId/i);
    expect(
      (await service.generate(admin, { unitId: u.toHexString(), periodTo: PERIOD })).status,
    ).toBe('exists');
    expect(audits.some((a) => a.action === 'pharmacy.settlement_generated')).toBe(true);
  });

  it('the fee part of a refund is not taken from the shop', async () => {
    const u = await shop();
    const o = await sold(u, 1000, { fee: 500 });
    await refund(u, o, 1500, 500);
    const s = (await service.generate(admin, { unitId: u.toHexString(), periodTo: PERIOD }))
      .settlement!;
    expect([s.refundsPaise, s.deliveryFeesPaise, s.netPaise]).toEqual([1000, 0, 0]);
  });

  it('two concurrent runs claim each entry once', async () => {
    const u = await shop();
    for (let i = 0; i < 12; i += 1) await sold(u, 1000);
    const body = { unitId: u.toHexString(), periodTo: PERIOD };
    const rs = await Promise.all([
      service.generate(admin, body),
      service.generate(admin, body),
      service.generate(admin, body),
    ]);
    expect(rs.filter((r) => r.status === 'created')).toHaveLength(1);
    const claimed = await ledger.countDocuments({ unitId: u, settlementId: { $ne: null } });
    expect(claimed).toBe(24);
    const created = rs.find((r) => r.status === 'created')!.settlement!;
    expect(created.grossPaise).toBe(12000);
    expect(
      await ledger.countDocuments({ unitId: u, settlementId: new Types.ObjectId(created.id) }),
    ).toBe(24);
    // Different period ends racing: still no entry twice.
    const u2 = await shop();
    for (let i = 0; i < 8; i += 1) await sold(u2, 100);
    const both = await Promise.all([
      service.generate(admin, { unitId: u2.toHexString(), periodTo: '2026-11-29' }),
      service.generate(admin, { unitId: u2.toHexString(), periodTo: '2026-11-30' }),
    ]);
    const total = both.reduce((t, r) => t + (r.settlement?.grossPaise ?? 0), 0);
    expect(total).toBe(800);
  });

  it('a refund after settlement is a deduction on the next statement', async () => {
    const u = await shop();
    const o = await sold(u, 10000);
    const first = (
      await service.generate(admin, { unitId: u.toHexString(), periodTo: '2026-11-29' })
    ).settlement!;
    expect(first.netPaise).toBe(10000);
    await service.markPaid(admin, first.id, { reference: 'UTR-1001' });
    await refund(u, o, 3000, 0, new Date('2026-12-02T06:00:00Z'));
    await sold(u, 8000, { at: new Date('2026-12-03T06:00:00Z') });
    const second = (
      await service.generate(admin, { unitId: u.toHexString(), periodTo: '2026-12-06' })
    ).settlement!;
    expect([second.grossPaise, second.refundsPaise, second.netPaise]).toEqual([8000, 3000, 5000]);
    expect(second.periodFrom).toBe('2026-11-30');
    // The first statement is untouched.
    expect((await service.adminOne(first.id)).netPaise).toBe(10000);
  });

  it('a negative net is carried forward and shown, not dropped', async () => {
    const u = await shop();
    const o = await sold(u, 1000);
    await service.generate(admin, { unitId: u.toHexString(), periodTo: '2026-11-29' });
    await refund(u, o, 400, 0, new Date('2026-12-02T06:00:00Z'));
    const r = await service.generate(admin, { unitId: u.toHexString(), periodTo: '2026-12-06' });
    expect(r.status).toBe('carried_forward');
    expect(r.netPaise).toBe(-400);
    expect(r.settlement).toBeNull();
    const list = await service.shopList(OWNER, u.toHexString(), {});
    expect(list.payableNowPaise).toBe(-400);
    // The entry is free again and comes off the next sales.
    await sold(u, 1000, { at: new Date('2026-12-08T06:00:00Z') });
    const next = await service.generate(admin, { unitId: u.toHexString(), periodTo: '2026-12-13' });
    expect(next.settlement!.netPaise).toBe(600);
    const fresh = await shop();
    await sold(fresh, 700);
    const all = await service.generateAll(admin, { periodTo: '2027-01-31' });
    expect(all.created).toBeGreaterThanOrEqual(1);
    expect(all.items.find((i) => i.unitId === fresh.toHexString())?.settlement?.netPaise).toBe(700);
  });

  it('paying is idempotent, needs a unique reference and is audited once', async () => {
    const [a, b] = [await shop(), await shop()];
    await sold(a, 1000);
    await sold(b, 1000);
    const sa = (await service.generate(admin, { unitId: a.toHexString(), periodTo: PERIOD }))
      .settlement!;
    const sb = (await service.generate(admin, { unitId: b.toHexString(), periodTo: PERIOD }))
      .settlement!;
    const before = audits.filter((x) => x.action === 'pharmacy.settlement_paid').length;
    const paid = await service.markPaid(admin, sa.id, { reference: 'UTR-2002' });
    expect(paid.status).toBe('paid');
    const again = await service.markPaid(admin, sa.id, { reference: 'UTR-2002' });
    expect(again.paidAt).toBe(paid.paidAt);
    expect(audits.filter((x) => x.action === 'pharmacy.settlement_paid')).toHaveLength(before + 1);
    await expect(service.markPaid(admin, sa.id, { reference: 'UTR-OTHER' })).rejects.toMatchObject({
      status: 409,
    });
    await expect(service.markPaid(admin, sb.id, { reference: 'UTR-2002' })).rejects.toMatchObject({
      status: 409,
    });
    await expect(service.markPaid(admin, sb.id, { reference: '=bad' })).rejects.toMatchObject({
      status: 400,
    });
    await expect(service.markPaid(admin, 'x', { reference: 'UTR-3003' })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('role matrix: owner only on the shop side, admin guard on the platform side', async () => {
    const u = await shop();
    await sold(u, 1000);
    const s = (await service.generate(admin, { unitId: u.toHexString(), periodTo: PERIOD }))
      .settlement!;
    const id = u.toHexString();
    expect((await service.shopList(OWNER, id, {})).items).toHaveLength(1);
    expect((await service.shopOne(OWNER, id, s.id)).lines.length).toBeGreaterThan(0);
    await expect(service.shopList(MANAGER, id, {})).rejects.toMatchObject({ status: 403 });
    await expect(service.shopOne(MANAGER, id, s.id)).rejects.toMatchObject({ status: 403 });
    await expect(service.shopCsv(STRANGER, id, s.id)).rejects.toMatchObject({ status: 403 });
    // Another shop's statement is not reachable through this shop.
    const other = await shop();
    await expect(service.shopOne(OWNER, other.toHexString(), s.id)).rejects.toMatchObject({
      status: 404,
    });
    // The platform routes sit behind the admin guard (401 signed out, 403 provider).
    const guards = Reflect.getMetadata(
      '__guards__',
      PharmacyAdminSettlementsController,
    ) as unknown[];
    expect(guards).toContain(PlatformAuthGuard);
    expect(Reflect.getMetadata('__guards__', PharmacyShopSettlementsController)).not.toContain(
      PlatformAuthGuard,
    );
  });

  it('CSV is formula-safe and holds no patient data', async () => {
    const u = await shop();
    await shops.updateOne({ unitId: u }, { $set: { name: '=HYPERLINK("x")' } });
    await sold(u, 2500);
    await service.generate(admin, { unitId: u.toHexString(), periodTo: PERIOD });
    const { csv } = await service.adminCsv({ unitId: u.toHexString() });
    expect(csv).toContain("'=HYPERLINK");
    expect(csv.split('\r\n')[0]).toBe(
      'Statement,Shop,Period from,Period to,Orders,Gross,Commission,Refunds,Net payable,Status,Reference',
    );
    expect(csv).toContain('25.00');
    expect(csv).not.toMatch(/phone|address|patient/i);
    const s = (await service.adminList({ unitId: u.toHexString() })).items[0]!;
    const shopCsv = await service.shopCsv(OWNER, u.toHexString(), s.id);
    expect(shopCsv.csv.split('\r\n')[0]).toBe('Order,Type,Amount,Date');
  });
});
