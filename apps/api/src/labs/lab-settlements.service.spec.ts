import {
  AdminLabSettlementDetailSchema,
  LabCommissionSchema,
  LabSettlementListSchema,
} from '@doqto/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { Account, AccountSchema } from '../console-auth/account.schema';
import {
  LabCommissionChange,
  LabCommissionChangeSchema,
  LabLedgerEntry,
  LabLedgerSchema,
  LabSettlementRecord,
  LabSettlementSchema,
} from './lab-ledger.schema';
import { LabLedgerService } from './lab-ledger.service';
import { LabRefundService } from './lab-refund.service';
import { LabSettlementsService } from './lab-settlements.service';
import { Lab, LabBooking, LabBookingSchema, LabSchema } from './lab.schema';

describe('lab commission, ledger and settlements (LB-37)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let bookings: Model<LabBooking>;
  let labs: Model<Lab>;
  let ledger: Model<LabLedgerEntry>;
  let statements: Model<LabSettlementRecord>;
  let commissions: Model<LabCommissionChange>;
  let ledgerService: LabLedgerService;
  let service: LabSettlementsService;
  let refunds: LabRefundService;
  const audit = { record: jest.fn(async (_e: { action: string }) => undefined) };
  let role: 'owner' | 'staff' = 'owner';
  const workspaces = { open: jest.fn(async () => ({ kind: 'lab', role, status: 'verified' })) };
  const admin = { id: new Types.ObjectId().toHexString(), name: 'Fin', roles: ['finance'], permissions: [] };
  let seq = 0;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'lb37' }).asPromise();
    bookings = conn.model(LabBooking.name, LabBookingSchema);
    labs = conn.model(Lab.name, LabSchema);
    ledger = conn.model(LabLedgerEntry.name, LabLedgerSchema);
    statements = conn.model(LabSettlementRecord.name, LabSettlementSchema);
    commissions = conn.model(LabCommissionChange.name, LabCommissionChangeSchema);
    const accounts = conn.model(Account.name, AccountSchema);
    await Promise.all([ledger.init(), statements.init()]);
    ledgerService = new LabLedgerService(ledger, bookings, commissions);
    service = new LabSettlementsService(
      statements,
      ledger,
      commissions,
      labs,
      accounts,
      ledgerService,
      workspaces as never,
      audit as never,
    );
    const provider = {
      refund: jest.fn(async () => ({ refundId: `rf_${++seq}`, status: 'processed' as const })),
    };
    refunds = new LabRefundService(bookings, provider as never, audit as never, ledgerService);
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      bookings.deleteMany({}),
      labs.deleteMany({}),
      ledger.deleteMany({}),
      statements.deleteMany({}),
      commissions.deleteMany({}),
    ]);
    audit.record.mockClear();
    role = 'owner';
  });

  async function newLab(pin = '226001') {
    const n = ++seq;
    const unitId = new Types.ObjectId();
    await labs.create({
      unitId,
      name: `Lab ${n}`,
      slug: `lab-${n}`,
      city: 'lucknow',
      cityLabel: 'Lucknow',
      address: `1 Road, Lucknow ${pin}`,
    });
    return unitId;
  }

  /** A booking paid online on `paidAt`, in `status`. Written straight to the database (no ledger). */
  async function paidBooking(
    unitId: Types.ObjectId,
    opts: { amount?: number; paidAt?: Date; status?: string; online?: boolean } = {},
  ) {
    const amount = opts.amount ?? 100_000;
    const paidAt = opts.paidAt ?? new Date('2026-11-10T05:00:00Z');
    const status = opts.status ?? 'requested';
    const online = opts.online ?? true;
    return bookings.create({
      patientUserId: new Types.ObjectId(),
      labId: new Types.ObjectId(),
      unitId,
      code: `C${String(++seq).padStart(5, '0')}`,
      patientName: 'Secret Patient',
      patientPhone: '+919811122233',
      items: [{ testId: new Types.ObjectId(), name: 'Secret Test', pricePaise: amount }],
      totalPaise: amount,
      mode: 'lab',
      date: '2026-11-11',
      window: 'morning',
      status,
      statusHistory: [{ status: 'requested', at: paidAt }],
      paymentMethod: online ? 'online' : 'at_lab',
      ...(online
        ? {
            onlinePayment: {
              status: 'paid',
              gateway: 'demo',
              gatewayOrderId: `order_${seq}`,
              amountPaise: amount,
              paymentId: `pay_${seq}`,
              paidAt,
            },
          }
        : {
            payment: { amountPaise: amount, mode: 'cash', paidAt, recordedBy: new Types.ObjectId() },
          }),
    });
  }

  async function reportReady(id: Types.ObjectId, at = new Date('2026-11-12T05:00:00Z')) {
    await bookings.updateOne(
      { _id: id },
      { $set: { status: 'report_ready' }, $push: { statusHistory: { status: 'report_ready', at } } },
    );
    await ledgerService.syncBooking(id);
  }

  it('writes one entry per online payment, once, at the percent in force when paid', async () => {
    const unitId = await newLab();
    await service.setCommission(admin, unitId.toHexString(), { percent: 10, reason: 'Agreed rate' });
    const b = await paidBooking(unitId, { paidAt: new Date() });
    await ledgerService.syncBooking(b._id);
    await ledgerService.syncBooking(b._id);
    await Promise.all([ledgerService.syncBooking(b._id), ledgerService.syncBooking(b._id)]);
    // A later change does not rewrite it.
    await service.setCommission(admin, unitId.toHexString(), { percent: 20, reason: 'New rate' });
    await ledgerService.syncBooking(b._id);
    const rows = await ledger.find({ bookingId: b._id }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: 'payment',
      amountPaise: 100_000,
      commissionPaise: 10_000,
      labPaise: 90_000,
      percent: 10,
      eligibleAt: null,
    });
    expect(JSON.stringify(rows)).not.toMatch(/Secret|pay_|9811/);
  });

  it('defaults to 0%, and setting it is audited and scoped', async () => {
    const unitId = await newLab();
    const before = LabCommissionSchema.parse(await service.commission(admin, unitId.toHexString()));
    expect(before).toMatchObject({ percent: 0, items: [] });
    const after = await service.setCommission(admin, unitId.toHexString(), {
      percent: 7.5,
      reason: 'Agreed rate',
    });
    expect(after.percent).toBe(7.5);
    expect(after.items[0]).toMatchObject({ percent: 7.5, previousPercent: 0, reason: 'Agreed rate' });
    // The same value again changes nothing and writes no audit row.
    await service.setCommission(admin, unitId.toHexString(), { percent: 7.5, reason: 'Agreed rate' });
    expect(audit.record.mock.calls.filter((c) => c[0].action === 'lab.commission_set')).toHaveLength(1);
    await expect(
      service.setCommission(admin, unitId.toHexString(), { percent: 101, reason: 'Too much' }),
    ).rejects.toMatchObject({ status: 400 });
    const scoped = { ...admin, scope: { mode: 'scoped' as const, zoneIds: [], shopUnitIds: [] } };
    await expect(service.commission(scoped, unitId.toHexString())).rejects.toMatchObject({ status: 404 });
  });

  it('never writes pay-at-lab bookings, and the sweep backfills older online payments', async () => {
    const unitId = await newLab();
    await paidBooking(unitId, { online: false, status: 'report_ready' });
    const old = await paidBooking(unitId, { status: 'completed' });
    await bookings.updateOne(
      { _id: old._id },
      { $push: { statusHistory: { status: 'report_ready', at: new Date('2026-11-12T05:00:00Z') } } },
    );
    expect(await ledger.countDocuments()).toBe(0);
    expect(await ledgerService.sweep()).toBe(1);
    const rows = await ledger.find().lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.bookingId.equals(old._id)).toBe(true);
    expect(rows[0]!.eligibleAt?.toISOString()).toBe('2026-11-12T05:00:00.000Z');
  });

  it('is payable once the report is ready; a statement, a payout file and a payment', async () => {
    const unitId = await newLab();
    await service.setCommission(admin, unitId.toHexString(), { percent: 10, reason: 'Agreed rate' });
    await commissions.updateMany({}, { $set: { at: new Date('2026-01-01T00:00:00Z') } });
    const b = await paidBooking(unitId);
    await ledgerService.syncBooking(b._id);
    const waiting = await service.labList('owner', unitId.toHexString(), {});
    expect(waiting).toMatchObject({ payableNowPaise: 0, awaitingPaise: 90_000, commissionPercent: 10 });
    expect(
      (await service.generate(admin, { unitId: unitId.toHexString(), periodTo: '2026-11-30' })).status,
    ).toBe('nothing');

    await reportReady(b._id);
    const first = await service.generate(admin, { unitId: unitId.toHexString(), periodTo: '2026-11-30' });
    expect(first.status).toBe('created');
    expect(first.settlement).toMatchObject({
      grossPaise: 100_000,
      commissionPaise: 10_000,
      refundsPaise: 0,
      netPaise: 90_000,
      bookingCount: 1,
      periodFrom: '2026-11-12',
      status: 'pending',
    });
    expect(
      (await service.generate(admin, { unitId: unitId.toHexString(), periodTo: '2026-11-30' })).status,
    ).toBe('exists');
    expect((await service.generateAll(admin, { periodTo: '2026-12-01' })).created).toBe(0);

    const csv = await service.adminCsv({}, admin);
    expect(csv.csv).toContain('Net payable');
    expect(csv.csv).toContain('900.00');
    expect(csv.csv).not.toMatch(/Secret|9811/);

    const id = first.settlement!.id;
    const paid = AdminLabSettlementDetailSchema.parse(
      await service.markPaid(admin, id, { reference: 'UTR 1234' }),
    );
    expect(paid).toMatchObject({ status: 'paid', reference: 'UTR 1234' });
    expect(paid.lines).toEqual([
      expect.objectContaining({ type: 'payment', amountPaise: 100_000, labPaise: 90_000 }),
    ]);
    await service.markPaid(admin, id, { reference: 'UTR 1234' });
    await expect(service.markPaid(admin, id, { reference: 'UTR 9999' })).rejects.toMatchObject({
      status: 409,
    });

    const own = LabSettlementListSchema.parse(await service.labList('owner', unitId.toHexString(), {}));
    expect(own.items).toHaveLength(1);
    expect(own.payableNowPaise).toBe(0);
    expect((await service.labOne('owner', unitId.toHexString(), id)).lines).toHaveLength(1);
    role = 'staff';
    await expect(service.labList('staff', unitId.toHexString(), {})).rejects.toMatchObject({
      status: 403,
    });
  });

  it('a refund is its own entry; a booking refunded before its report is never paid out', async () => {
    const unitId = await newLab();
    const b = await paidBooking(unitId);
    await ledgerService.syncBooking(b._id);
    await bookings.updateOne({ _id: b._id }, { $set: { status: 'rejected' } });
    await refunds.refundWhole(b._id, 'rejected');
    await refunds.refundWhole(b._id, 'rejected');
    const rows = await ledger.find({ bookingId: b._id }).sort({ type: 1 }).lean();
    expect(rows.map((r) => [r.type, r.amountPaise, r.eligibleAt])).toEqual([
      ['payment', 100_000, null],
      ['refund', -100_000, null],
    ]);
    expect(await ledgerService.balances(unitId)).toEqual({ payableNowPaise: 0, awaitingPaise: 0 });
    expect(
      (await service.generate(admin, { unitId: unitId.toHexString(), periodTo: '2026-11-30' })).status,
    ).toBe('nothing');
  });

  it('a refund after the report is netted in the next statement, commission given back', async () => {
    const unitId = await newLab();
    await commissions.create({
      unitId,
      percent: 10,
      previousPercent: 0,
      at: new Date('2026-01-01T00:00:00Z'),
      changedBy: new Types.ObjectId(),
      reason: 'Agreed rate',
    });
    const a = await paidBooking(unitId);
    const b = await paidBooking(unitId, { amount: 50_000 });
    await reportReady(a._id);
    await reportReady(b._id);
    await service.generate(admin, { unitId: unitId.toHexString(), periodTo: '2026-11-15' });
    // A refund of the second booking arrives later (for example a person refunded it).
    await bookings.updateOne(
      { _id: b._id },
      {
        $set: {
          'onlinePayment.status': 'refunded',
          'onlinePayment.refunds': [
            {
              key: 'full',
              amountPaise: 50_000,
              reason: 'rejected',
              status: 'processed',
              refundId: 'rf_x',
              at: new Date('2026-11-20T05:00:00Z'),
              processedAt: new Date('2026-11-20T05:00:00Z'),
            },
          ],
        },
      },
    );
    await ledgerService.syncBooking(b._id);
    expect((await ledgerService.balances(unitId)).payableNowPaise).toBe(-45_000);
    const next = await service.generate(admin, { unitId: unitId.toHexString(), periodTo: '2026-11-30' });
    expect(next).toMatchObject({ status: 'carried_forward', netPaise: -45_000 });
    // New sales cover it.
    const c = await paidBooking(unitId, { amount: 100_000, paidAt: new Date('2026-11-25T05:00:00Z') });
    await reportReady(c._id, new Date('2026-11-26T05:00:00Z'));
    const after = await service.generate(admin, { unitId: unitId.toHexString(), periodTo: '2026-11-30' });
    expect(after.settlement).toMatchObject({
      grossPaise: 100_000,
      refundsPaise: 50_000,
      commissionPaise: 5_000,
      netPaise: 45_000,
      periodFrom: '2026-11-16',
    });
  });

  it('a person limited to zones sees and settles only labs in them', async () => {
    const mine = await newLab('226001');
    const other = await newLab('110001');
    for (const unitId of [mine, other]) {
      const b = await paidBooking(unitId);
      await reportReady(b._id);
    }
    const zoneId = new Types.ObjectId().toHexString();
    const scope = { areas: jest.fn(async () => [{ id: zoneId, city: 'Lucknow', pincodes: ['226001'] }]) };
    const scoped = new LabSettlementsService(
      statements,
      ledger,
      commissions,
      labs,
      conn.model(Account.name) as never,
      ledgerService,
      workspaces as never,
      audit as never,
      scope as never,
    );
    const viewer = { ...admin, scope: { mode: 'scoped' as const, zoneIds: [zoneId], shopUnitIds: [] } };
    const run = await scoped.generateAll(viewer, { periodTo: '2026-11-30' });
    expect(run.items.map((i) => i.unitId)).toEqual([mine.toHexString()]);
    expect((await scoped.adminLabs(viewer)).items.map((i) => i.unitId)).toEqual([mine.toHexString()]);
    const all = await service.generateAll(admin, { periodTo: '2026-11-30' });
    expect(all).toMatchObject({ created: 1, exists: 1 });
    const otherStatement = all.items.find((i) => i.unitId === other.toHexString())!.settlement!;
    await expect(scoped.adminOne(otherStatement.id, viewer)).rejects.toMatchObject({ status: 404 });
    expect((await scoped.adminList({}, viewer)).items).toHaveLength(1);
  });
});
