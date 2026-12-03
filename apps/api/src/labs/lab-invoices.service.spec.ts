import { LabInvoiceSchema, LabRevenueSchema } from '@doqto/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { LabInvoiceRecord, LabInvoiceSchema as LabInvoiceDbSchema } from './lab-invoice.schema';
import { LabInvoicesService } from './lab-invoices.service';
import {
  LabCommissionChange,
  LabCommissionChangeSchema,
  LabLedgerEntry,
  LabLedgerSchema,
} from './lab-ledger.schema';
import { LabLedgerService } from './lab-ledger.service';
import {
  Lab,
  LabBooking,
  LabBookingSchema,
  LabCategory,
  LabCategorySchema,
  LabSchema,
  LabTest,
  LabTestSchema,
} from './lab.schema';

describe('lab invoices and revenue (LB-38)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let bookings: Model<LabBooking>;
  let labs: Model<Lab>;
  let tests: Model<LabTest>;
  let categories: Model<LabCategory>;
  let invoices: Model<LabInvoiceRecord>;
  let ledger: Model<LabLedgerEntry>;
  let commissions: Model<LabCommissionChange>;
  let ledgerService: LabLedgerService;
  let service: LabInvoicesService;
  const config = { labInvoicesEnabled: true, labInvoiceTaxPercent: 0 };
  let role: 'owner' | 'staff' = 'owner';
  let permissions: string[] = [];
  const workspaces = {
    open: jest.fn(async () => ({ kind: 'lab', role, status: 'verified', permissions })),
  };
  const patient = new Types.ObjectId();
  let seq = 0;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'lb38' }).asPromise();
    bookings = conn.model(LabBooking.name, LabBookingSchema);
    labs = conn.model(Lab.name, LabSchema);
    tests = conn.model(LabTest.name, LabTestSchema);
    categories = conn.model(LabCategory.name, LabCategorySchema);
    invoices = conn.model(LabInvoiceRecord.name, LabInvoiceDbSchema);
    ledger = conn.model(LabLedgerEntry.name, LabLedgerSchema);
    commissions = conn.model(LabCommissionChange.name, LabCommissionChangeSchema);
    await Promise.all([invoices.init(), ledger.init()]);
    ledgerService = new LabLedgerService(ledger, bookings, commissions);
    service = new LabInvoicesService(
      invoices,
      bookings,
      labs,
      tests,
      categories,
      ledger,
      workspaces as never,
      config as never,
    );
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all(
      [bookings, labs, tests, categories, invoices, ledger, commissions].map((m) =>
        (m as Model<unknown>).deleteMany({}),
      ),
    );
    config.labInvoicesEnabled = true;
    config.labInvoiceTaxPercent = 0;
    role = 'owner';
    permissions = [];
  });

  async function newLab() {
    const n = ++seq;
    const unitId = new Types.ObjectId();
    await labs.create({
      unitId,
      name: `Lab ${n}`,
      slug: `lab-${n}`,
      city: 'lucknow',
      cityLabel: 'Lucknow',
      address: '1 Road',
    });
    return unitId;
  }

  async function booking(
    unitId: Types.ObjectId,
    opts: {
      online?: boolean;
      paidAt?: Date;
      status?: string;
      items?: { testId?: Types.ObjectId; name: string; pricePaise: number }[];
      paid?: number;
      refund?: { status: 'requested' | 'processed'; at: Date };
    } = {},
  ) {
    const items = (opts.items ?? [{ name: 'CBC', pricePaise: 40_000 }]).map((i) => ({
      testId: i.testId ?? new Types.ObjectId(),
      name: i.name,
      pricePaise: i.pricePaise,
    }));
    const total = items.reduce((n, i) => n + i.pricePaise, 0);
    const paid = opts.paid ?? total;
    const paidAt = opts.paidAt ?? new Date('2026-11-10T05:00:00Z');
    const online = opts.online ?? true;
    const r = opts.refund;
    return bookings.create({
      patientUserId: patient,
      labId: new Types.ObjectId(),
      unitId,
      code: `C${String(++seq).padStart(5, '0')}`,
      patientName: 'Asha Verma',
      patientPhone: '+919811122233',
      items,
      totalPaise: total,
      mode: 'lab',
      date: '2026-11-11',
      window: 'morning',
      status: opts.status ?? 'sample_collected',
      statusHistory: [{ status: 'requested', at: paidAt }],
      paymentMethod: online ? 'online' : 'at_lab',
      ...(online
        ? {
            onlinePayment: {
              status: r?.status === 'processed' ? 'refunded' : 'paid',
              gateway: 'demo',
              gatewayOrderId: `order_${seq}`,
              amountPaise: paid,
              paymentId: `pay_${seq}`,
              paidAt,
              refundRequestedPaise: r ? paid : 0,
              refundedPaise: r?.status === 'processed' ? paid : 0,
              refunds: r
                ? [
                    {
                      key: `rf_${seq}`,
                      amountPaise: paid,
                      reason: 'lab_rejected',
                      status: r.status,
                      at: r.at,
                      processedAt: r.status === 'processed' ? r.at : null,
                    },
                  ]
                : [],
            },
          }
        : {
            payment: {
              amountPaise: paid,
              mode: 'upi',
              ...(paid !== total ? { reason: 'Senior discount' } : {}),
              paidAt,
              recordedBy: new Types.ObjectId(),
            },
          }),
    });
  }

  const owner = (unitId: Types.ObjectId) => ['acc', unitId.toHexString()] as const;

  describe('invoices', () => {
    it('gives gap-free numbers per lab, the same invoice when asked again', async () => {
      const unitId = await newLab();
      const a = await booking(unitId);
      const b = await booking(unitId, { online: false });
      const first = await service.labInvoice(...owner(unitId), a._id.toHexString());
      const again = await service.labInvoice(...owner(unitId), a._id.toHexString());
      const second = await service.labInvoice(...owner(unitId), b._id.toHexString());
      const code = unitId.toHexString().slice(-6).toUpperCase();
      expect(first.number).toBe(`LI/${code}/2026-27/000001`);
      expect(again.number).toBe(first.number);
      expect(second.number).toBe(`LI/${code}/2026-27/000002`);
      expect(LabInvoiceSchema.parse(first)).toEqual(first);
      expect(await invoices.countDocuments({})).toBe(2);
    });

    it('never skips or repeats a number when many ask at once', async () => {
      const unitId = await newLab();
      const list = await Promise.all(Array.from({ length: 8 }, () => booking(unitId)));
      const made = await Promise.all(
        [...list, ...list].map((b) => service.labInvoice(...owner(unitId), b._id.toHexString())),
      );
      const numbers = [...new Set(made.map((m) => m.number))].sort();
      expect(numbers).toHaveLength(8);
      const seqs = (await invoices.find({ unitId }).lean()).map((i) => i.seq).sort((x, y) => x - y);
      expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('charges no tax by default and says the tax is pending an accountant', async () => {
      const unitId = await newLab();
      const b = await booking(unitId, {
        online: false,
        items: [
          { name: 'CBC', pricePaise: 40_000 },
          { name: 'TSH', pricePaise: 60_000 },
        ],
        paid: 90_000,
      });
      const inv = await service.labInvoice(...owner(unitId), b._id.toHexString());
      expect(inv).toMatchObject({
        patientName: 'Asha Verma',
        totalPaise: 90_000,
        adjustmentPaise: -10_000,
        paymentMethod: 'at_lab',
        paymentMode: 'upi',
        taxPercent: 0,
        taxPaise: 0,
        taxablePaise: 90_000,
        taxStatus: 'pending_accountant',
        refund: null,
      });
      expect(JSON.stringify(inv)).not.toContain('9811122233');
    });

    it('takes a configured percent as included in the price, and keeps it on the invoice', async () => {
      const unitId = await newLab();
      config.labInvoiceTaxPercent = 18;
      const b = await booking(unitId, { items: [{ name: 'CBC', pricePaise: 11_800 }] });
      const inv = await service.labInvoice(...owner(unitId), b._id.toHexString());
      expect(inv).toMatchObject({ taxPercent: 18, taxPaise: 1800, taxablePaise: 10_000 });
      config.labInvoiceTaxPercent = 0;
      const again = await service.labInvoice(...owner(unitId), b._id.toHexString());
      expect(again.taxPaise).toBe(1800);
    });

    it('none before the sample is collected, none unpaid, none once refunded first', async () => {
      const unitId = await newLab();
      const early = await booking(unitId, { status: 'accepted' });
      const refunded = await booking(unitId, {
        refund: { status: 'processed', at: new Date('2026-11-10T06:00:00Z') },
      });
      const unpaid = await bookings.create({
        ...(await booking(unitId, { online: false })).toObject(),
        _id: new Types.ObjectId(),
        code: 'UNPAID',
        payment: undefined,
      });
      for (const b of [early, refunded, unpaid]) {
        await expect(
          service.labInvoice(...owner(unitId), b._id.toHexString()),
        ).rejects.toMatchObject({ status: 409 });
      }
      expect(await invoices.countDocuments({})).toBe(0);
    });

    it('a refund after the invoice keeps it and its number, and shows on it', async () => {
      const unitId = await newLab();
      const b = await booking(unitId);
      const inv = await service.labInvoice(...owner(unitId), b._id.toHexString());
      await bookings.updateOne(
        { _id: b._id },
        {
          $set: {
            'onlinePayment.status': 'refunded',
            'onlinePayment.refundRequestedPaise': 40_000,
            'onlinePayment.refundedPaise': 40_000,
            'onlinePayment.refunds': [
              {
                key: 'rf',
                amountPaise: 40_000,
                reason: 'lab_rejected',
                status: 'processed',
                at: new Date('2026-11-20T05:00:00Z'),
                processedAt: new Date('2026-11-20T05:00:00Z'),
              },
            ],
          },
        },
      );
      const after = await service.labInvoice(...owner(unitId), b._id.toHexString());
      expect(after.number).toBe(inv.number);
      expect(after.refund).toEqual({ amountPaise: 40_000, on: '2026-11-20' });
    });

    it("the patient sees only their own; another lab's booking is 404", async () => {
      const unitId = await newLab();
      const other = await newLab();
      const b = await booking(unitId);
      const mine = await service.patientInvoice(patient.toHexString(), b._id.toHexString());
      expect(mine.bookingCode).toBe(b.code);
      await expect(
        service.patientInvoice(new Types.ObjectId().toHexString(), b._id.toHexString()),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        service.labInvoice('acc', other.toHexString(), b._id.toHexString()),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('is 404 everywhere while invoices are switched off', async () => {
      const unitId = await newLab();
      const b = await booking(unitId);
      config.labInvoicesEnabled = false;
      await expect(
        service.patientInvoice(patient.toHexString(), b._id.toHexString()),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        service.labInvoice(...owner(unitId), b._id.toHexString()),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('staff need the bookings permission', async () => {
      const unitId = await newLab();
      const b = await booking(unitId);
      role = 'staff';
      await expect(
        service.labInvoice(...owner(unitId), b._id.toHexString()),
      ).rejects.toMatchObject({ status: 403 });
      permissions = ['bookings'];
      await expect(service.labInvoice(...owner(unitId), b._id.toHexString())).resolves.toBeTruthy();
    });
  });

  describe('revenue', () => {
    it('adds up by IST day and by test group, online less commission and refunds', async () => {
      const unitId = await newLab();
      const blood = await categories.create({ unitId, name: 'Blood' });
      const cbc = await tests.create({
        unitId,
        name: 'CBC',
        categoryId: blood._id,
        pricePaise: 40_000,
      });
      const tsh = await tests.create({ unitId, name: 'TSH', pricePaise: 60_000 });
      await commissions.create({
        unitId,
        percent: 10,
        previousPercent: 0,
        at: new Date('2026-01-01'),
        changedBy: new Types.ObjectId(),
        reason: 'Agreed',
      });
      // 2026-11-10 IST: one online, one at the lab. 23:00 IST on the 10th is still the 10th.
      const online = await booking(unitId, {
        items: [{ testId: cbc._id, name: 'CBC', pricePaise: 40_000 }],
        paidAt: new Date('2026-11-10T17:30:00Z'),
      });
      await booking(unitId, {
        online: false,
        items: [
          { testId: cbc._id, name: 'CBC', pricePaise: 40_000 },
          { testId: tsh._id, name: 'TSH', pricePaise: 60_000 },
        ],
        paidAt: new Date('2026-11-10T05:00:00Z'),
      });
      // Paid on the 11th, refunded on the 12th: counted then taken off, not in the groups.
      const back = await booking(unitId, {
        items: [{ testId: tsh._id, name: 'TSH', pricePaise: 60_000 }],
        paidAt: new Date('2026-11-11T05:00:00Z'),
        status: 'rejected',
        refund: { status: 'processed', at: new Date('2026-11-12T05:00:00Z') },
      });
      await ledgerService.syncBooking(online._id);
      await ledgerService.syncBooking(back._id);

      const r = await service.revenue(...owner(unitId), { from: '2026-11-10', to: '2026-11-12' });
      expect(LabRevenueSchema.parse(r)).toEqual(r);
      expect(r.days.map((d) => d.day)).toEqual(['2026-11-10', '2026-11-11', '2026-11-12']);
      expect(r.days[0]).toMatchObject({
        bookings: 2,
        onlinePaise: 40_000,
        atLabPaise: 100_000,
        refundsPaise: 0,
        commissionPaise: 4000,
        netPaise: 136_000,
      });
      expect(r.days[1]).toMatchObject({ bookings: 1, onlinePaise: 60_000, commissionPaise: 6000 });
      expect(r.days[2]).toMatchObject({ refundsPaise: 60_000, commissionPaise: -6000, netPaise: -54_000 });
      expect(r.totals).toMatchObject({
        bookings: 3,
        onlinePaise: 100_000,
        atLabPaise: 100_000,
        refundsPaise: 60_000,
        commissionPaise: 4000,
        netPaise: 136_000,
      });
      expect(r.groups).toEqual([
        { categoryId: blood._id.toHexString(), name: 'Blood', tests: 2, amountPaise: 80_000 },
        { categoryId: null, name: null, tests: 1, amountPaise: 60_000 },
      ]);
      // Invoices for the two that qualify, oldest payment first; none for the refunded one.
      expect(r.invoicesEnabled).toBe(true);
      expect(r.invoices.map((i) => i.number.slice(-6))).toEqual(['000001', '000002']);
      expect(r.invoices[0]!.issuedOn).toBe('2026-11-10');
      expect(JSON.stringify(r)).not.toContain('Asha');
    });

    it('lists no invoices and makes none while switched off', async () => {
      const unitId = await newLab();
      await booking(unitId);
      config.labInvoicesEnabled = false;
      const r = await service.revenue(...owner(unitId), { from: '2026-11-01', to: '2026-11-30' });
      expect(r.invoicesEnabled).toBe(false);
      expect(r.invoices).toEqual([]);
      expect(r.totals.onlinePaise).toBe(40_000);
      expect(await invoices.countDocuments({})).toBe(0);
    });

    it('is the owner only, and refuses a bad or over-long range', async () => {
      const unitId = await newLab();
      role = 'staff';
      permissions = ['bookings'];
      await expect(service.revenue(...owner(unitId), {})).rejects.toMatchObject({ status: 403 });
      role = 'owner';
      await expect(
        service.revenue(...owner(unitId), { from: '2026-01-01', to: '2026-12-01' }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        service.revenue(...owner(unitId), {}, new Date('2026-11-30T12:00:00Z')),
      ).resolves.toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    });
  });
});
