import { PHARMACY_INVOICE_NUMBER_REGEX } from '@doqto/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { parseCsv } from './pharmacy-csv';
import { PharmacyInvoice, PharmacyInvoiceSchema } from './pharmacy-invoice.schema';
import { pdfStrings } from './pharmacy-pdf';
import { PharmacyInvoicesService } from './pharmacy-invoices.service';
import { PharmacyOrder, PharmacyOrderSchema } from './pharmacy-order.schema';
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

/** Who may open which pharmacy, by account id. */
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
const STRANGER = 'd'.repeat(24);
const MANAGER_PERMS = [
  'orders',
  'products',
  'categories',
  'dispatch',
  'shopProfile',
  'shopSettings',
];
const PHARMACIST_PERMS = ['orders', 'products', 'categories'];

describe('PharmacyInvoicesService (PH-63)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let orders: Model<PharmacyOrder>;
  let shops: Model<PharmacyShop>;
  let products: Model<PharmacyProduct>;
  let invoices: Model<PharmacyInvoice>;
  let service: PharmacyInvoicesService;
  let seq = 0;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph63' }).asPromise();
    orders = conn.model(PharmacyOrder.name, PharmacyOrderSchema);
    shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    products = conn.model(PharmacyProduct.name, PharmacyProductSchema);
    invoices = conn.model(PharmacyInvoice.name, PharmacyInvoiceSchema);
    await Promise.all([orders.init(), shops.init(), products.init(), invoices.init()]);
    service = new PharmacyInvoicesService(invoices, orders, shops, products, workspaces as never);
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      orders.deleteMany({}),
      shops.deleteMany({}),
      products.deleteMany({}),
      invoices.deleteMany({}),
    ]);
    jest.restoreAllMocks();
    members.clear();
    members.set(OWNER, { role: 'owner', permissions: [] });
    members.set(MANAGER, { role: 'staff', permissions: MANAGER_PERMS });
    members.set(PHARMACIST, { role: 'staff', permissions: PHARMACIST_PERMS });
  });

  async function newShop(over: Record<string, unknown> = {}) {
    const unitId = new Types.ObjectId();
    await shops.create({
      unitId,
      slug: `shop-${++seq}`,
      name: 'Sharma Medical Store',
      phone: '+919876543210',
      addressLine: '12 Civil Lines',
      city: 'Bareilly',
      state: 'Uttar Pradesh',
      pincode: '243001',
      gstNumber: '09ABCDE1234F1Z5',
      licence: { number: 'UP-DL-1234', documentUrl: null },
      delivery: { enabled: true, area: { type: 'pincodes', pincodes: ['243001'] } },
      ...over,
    });
    return unitId;
  }

  interface Line {
    name?: string;
    price: number;
    qty: number;
    gst: number;
    hsn?: string;
  }
  /** A delivered order of `unitId` (delivered at `deliveredAt`), with the given lines. */
  async function deliveredOrder(
    unitId: Types.ObjectId,
    opts: {
      lines?: Line[];
      fee?: number;
      deliveredAt?: Date;
      userId?: Types.ObjectId;
      status?: 'delivered' | 'placed' | 'packed';
      state?: string;
      buyerName?: string;
      refunds?: { key: string; amountPaise: number; at: Date; status?: 'processed' | 'pending' }[];
    } = {},
  ) {
    const n = ++seq;
    const lines = opts.lines ?? [{ price: 11200, qty: 1, gst: 12, hsn: '3004' }];
    const itemDocs = [];
    for (const [i, l] of lines.entries()) {
      const product = await products.create({
        unitId,
        name: l.name ?? `Medicine ${i + 1}`,
        form: 'tablet',
        mrpPaise: l.price,
        pricePaise: l.price,
        gstPercent: l.gst,
        hsn: l.hsn ?? '3004',
        stock: 10,
      });
      itemDocs.push({
        productId: product._id,
        name: l.name ?? `Medicine ${i + 1}`,
        strength: '500 mg',
        packSize: 'Strip of 10',
        qty: l.qty,
        mrpPaise: l.price,
        pricePaise: l.price,
        gstPercent: l.gst,
        linePaise: l.price * l.qty,
        gstIncludedPaise: 0,
      });
    }
    const itemsPaise = itemDocs.reduce((s, i) => s + i.linePaise, 0);
    const gstPaise = itemDocs.reduce(
      (s, i) => s + Math.round((i.linePaise * i.gstPercent) / (100 + i.gstPercent)),
      0,
    );
    const fee = opts.fee ?? 3000;
    const at = opts.deliveredAt ?? new Date('2026-11-27T08:00:00Z');
    const status = opts.status ?? 'delivered';
    return orders.create({
      number: `PH-20261127-${String(1000 + n)}`,
      userId: opts.userId ?? new Types.ObjectId(),
      unitId,
      shop: { slug: 'x', name: 'x' },
      fulfilment: 'delivery',
      items: itemDocs,
      bill: {
        itemsPaise,
        deliveryFeePaise: fee,
        gstIncludedPaise: gstPaise,
        totalPaise: itemsPaise + fee,
      },
      address: {
        name: opts.buyerName ?? 'Anita Verma',
        phone: '+919811122233',
        line1: '5 Gandhi Road',
        city: 'Bareilly',
        state: opts.state ?? 'Uttar Pradesh',
        pincode: '243001',
      },
      phone: '+919811122233',
      payment: {
        method: 'online',
        status: 'paid',
        gateway: 'demo',
        gatewayOrderId: `order_${n}`,
        paymentId: `pay_${n}`,
        amountPaise: itemsPaise + fee,
        paidAt: at,
        refunds: (opts.refunds ?? []).map((r) => ({
          key: r.key,
          amountPaise: r.amountPaise,
          reason: 'x',
          status: r.status ?? 'processed',
          refundId: 'rf',
          at: r.at,
        })),
      },
      status,
      statusHistory:
        status === 'delivered'
          ? [{ status: 'delivered', at, actor: 'doqto_delivery', note: null }]
          : [],
      deliveryOtpHash: 'h',
      deliveryOtpSealed: 's',
      idempotencyKey: `key-${String(n).padStart(8, '0')}`,
      requestHash: 'r',
    });
  }

  describe('the invoice', () => {
    it('is made for a delivered order, with the shop, buyer, HSN and tax from the order', async () => {
      const unitId = await newShop();
      const order = await deliveredOrder(unitId, {
        lines: [
          { name: 'Paracetamol', price: 2799, qty: 3, gst: 12, hsn: '3004' },
          { name: 'Gloves', price: 3333, qty: 7, gst: 18, hsn: '4015' },
          { name: 'Salt', price: 101, qty: 1, gst: 0, hsn: '2501' },
        ],
      });
      const inv = await service.ensureInvoice(order);
      expect(inv.number).toMatch(PHARMACY_INVOICE_NUMBER_REGEX);
      expect(inv.number).toBe(`PH/${unitId.toHexString().slice(-6).toUpperCase()}/2026-27/000001`);
      expect(inv.orderNumber).toBe(order.number);
      const s = inv.snapshot;
      expect(s.shop).toMatchObject({
        name: 'Sharma Medical Store',
        gstNumber: '09ABCDE1234F1Z5',
        licenceNumber: 'UP-DL-1234',
        state: 'Uttar Pradesh',
      });
      expect(s.buyer).toMatchObject({ name: 'Anita Verma', state: 'Uttar Pradesh' });
      expect(s.deliveredOn).toBe('2026-11-27');
      expect(s.lines.map((l) => l.hsn)).toEqual(['3004', '4015', '2501']);
      // The tax is the sum of the line taxes and equals what the order says.
      expect(s.gstPaise).toBe(s.lines.reduce((n, l) => n + l.gstPaise, 0));
      expect(s.gstPaise).toBe(order.bill.gstIncludedPaise);
      expect(s.itemsPaise + s.deliveryFeePaise).toBe(order.bill.totalPaise);
      expect(s.totalPaise).toBe(order.bill.totalPaise);
      expect(s.intraState).toBe(true);
    });

    it('is IGST for a buyer in another state, and compares states without regard to case', async () => {
      const unitId = await newShop();
      const other = await service.ensureInvoice(await deliveredOrder(unitId, { state: 'Delhi' }));
      expect(other.snapshot.intraState).toBe(false);
      const same = await service.ensureInvoice(
        await deliveredOrder(unitId, { state: ' uttar pradesh ' }),
      );
      expect(same.snapshot.intraState).toBe(true);
    });

    it('is the same invoice when asked again, even after the product or the shop changed', async () => {
      const unitId = await newShop();
      const order = await deliveredOrder(unitId);
      const first = await service.ensureInvoice(order);
      await products.updateMany({}, { hsn: '9999' });
      await shops.updateOne({ unitId }, { name: 'Renamed', gstNumber: '09ZZZZZ9999Z1Z5' });
      const again = await service.ensureInvoice(
        await orders
          .findById(order._id)
          .exec()
          .then((o) => o!),
      );
      expect(again.number).toBe(first.number);
      expect(again.snapshot).toEqual(first.snapshot);
      expect(again.snapshot.lines[0]?.hsn).toBe('3004');
      expect(again.snapshot.shop.name).toBe('Sharma Medical Store');
      expect(await invoices.countDocuments()).toBe(1);
    });

    it('is refused until the order is delivered', async () => {
      const unitId = await newShop();
      for (const status of ['placed', 'packed'] as const) {
        const o = await deliveredOrder(unitId, { status });
        await expect(service.ensureInvoice(o)).rejects.toMatchObject({ status: 409 });
      }
      expect(await invoices.countDocuments()).toBe(0);
    });

    it('holds no delivery code or payment id', async () => {
      const unitId = await newShop();
      const inv = await service.ensureInvoice(await deliveredOrder(unitId));
      expect(JSON.stringify(inv)).not.toMatch(/otp|pay_|order_\d|razorpay/i);
    });
  });

  describe('numbering', () => {
    it('20 invoices made at the same moment get 20 different, consecutive numbers', async () => {
      const unitId = await newShop();
      const made = [];
      for (let i = 0; i < 20; i += 1) made.push(await deliveredOrder(unitId));
      const results = await Promise.all(made.map((o) => service.ensureInvoice(o)));
      const seqs = results.map((r) => r.seq).sort((a, b) => a - b);
      expect(seqs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
      expect(new Set(results.map((r) => r.number)).size).toBe(20);
      expect(await invoices.countDocuments()).toBe(20);
    });

    it('the same order asked for at the same moment gets one invoice and uses one number', async () => {
      const unitId = await newShop();
      const order = await deliveredOrder(unitId);
      const results = await Promise.all(
        Array.from({ length: 8 }, () => service.ensureInvoice(order)),
      );
      expect(new Set(results.map((r) => r.number)).size).toBe(1);
      expect(await invoices.countDocuments()).toBe(1);
      const next = await service.ensureInvoice(await deliveredOrder(unitId));
      expect(next.seq).toBe(2);
    });

    it('a failed attempt never uses up a number', async () => {
      const unitId = await newShop();
      const a = await deliveredOrder(unitId);
      const spy = jest
        .spyOn(invoices, 'create')
        .mockRejectedValueOnce(new Error('database down') as never);
      await expect(service.ensureInvoice(a)).rejects.toThrow('database down');
      expect(await invoices.countDocuments()).toBe(0);
      spy.mockRestore();
      expect((await service.ensureInvoice(a)).seq).toBe(1);
      expect((await service.ensureInvoice(await deliveredOrder(unitId))).seq).toBe(2);
    });

    it('counts per shop and per financial year, by the delivery date in IST', async () => {
      const a = await newShop();
      const b = await newShop();
      const inYear = await service.ensureInvoice(
        await deliveredOrder(a, { deliveredAt: new Date('2027-03-31T18:00:00Z') }),
      );
      const nextYear = await service.ensureInvoice(
        // 18:30 UTC on 31 March is 00:00 on 1 April in India.
        await deliveredOrder(a, { deliveredAt: new Date('2027-03-31T18:30:00Z') }),
      );
      const otherShop = await service.ensureInvoice(await deliveredOrder(b));
      expect([inYear.fy, inYear.seq]).toEqual(['2026-27', 1]);
      expect([nextYear.fy, nextYear.seq]).toEqual(['2027-28', 1]);
      expect(nextYear.number).toMatch(/\/2027-28\/000001$/);
      expect(otherShop.seq).toBe(1);
      expect(otherShop.number.split('/')[1]).not.toBe(inYear.number.split('/')[1]);
    });

    it('has a unique index on shop, year and serial, on number and on order', () => {
      const idx = PharmacyInvoiceSchema.indexes();
      const unique = (k: Record<string, unknown>) =>
        idx.find(([key]) => JSON.stringify(key) === JSON.stringify(k))?.[1]?.unique === true;
      expect(unique({ unitId: 1, fy: 1, seq: 1 })).toBe(true);
      expect(unique({ unitId: 1, number: 1 })).toBe(true);
      expect(unique({ orderId: 1 })).toBe(true);
    });
  });

  describe('who may download', () => {
    it('a patient gets their own delivered order, as a PDF with the right content', async () => {
      const unitId = await newShop();
      const userId = new Types.ObjectId();
      const order = await deliveredOrder(unitId, { userId });
      const file = await service.patientInvoice(userId.toHexString(), order._id.toHexString());
      expect(file.pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(file.filename).toMatch(/^invoice-PH-[A-Z0-9]{6}-2026-27-000001\.pdf$/);
      const text = pdfStrings(file.pdf).join('\n');
      expect(text).toContain('Sharma Medical Store');
      expect(text).toContain('Anita Verma');
      expect(text).toContain('3004');
      expect(file.pdf.toString('latin1')).not.toMatch(/otp|pay_|[a-f0-9]{24}/i);
      // The second download is byte for byte the same.
      const again = await service.patientInvoice(userId.toHexString(), order._id.toHexString());
      expect(again.pdf.equals(file.pdf)).toBe(true);
    });

    it('another patient, a bad id and an unknown order are 404; an undelivered order is 409', async () => {
      const unitId = await newShop();
      const userId = new Types.ObjectId();
      const order = await deliveredOrder(unitId, { userId });
      await expect(
        service.patientInvoice(new Types.ObjectId().toHexString(), order._id.toHexString()),
      ).rejects.toMatchObject({ status: 404 });
      await expect(service.patientInvoice(userId.toHexString(), 'nope')).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        service.patientInvoice(userId.toHexString(), new Types.ObjectId().toHexString()),
      ).rejects.toMatchObject({ status: 404 });
      const placed = await deliveredOrder(unitId, { userId, status: 'placed' });
      await expect(
        service.patientInvoice(userId.toHexString(), placed._id.toHexString()),
      ).rejects.toMatchObject({ status: 409 });
    });

    it('the shop: owner, manager and pharmacist (orders permission) may; a stranger and others may not', async () => {
      const unitId = await newShop();
      const order = await deliveredOrder(unitId);
      const u = unitId.toHexString();
      const o = order._id.toHexString();
      for (const who of [OWNER, MANAGER, PHARMACIST]) {
        expect((await service.shopInvoice(who, u, o)).pdf.length).toBeGreaterThan(500);
      }
      await expect(service.shopInvoice(STRANGER, u, o)).rejects.toMatchObject({ status: 403 });
      members.set(STRANGER, { role: 'staff', permissions: ['products'] });
      await expect(service.shopInvoice(STRANGER, u, o)).rejects.toMatchObject({ status: 403 });
    });

    it('the shop cannot reach another shop order, and an undelivered order is 409', async () => {
      const mine = await newShop();
      const theirs = await newShop();
      const theirOrder = await deliveredOrder(theirs);
      await expect(
        service.shopInvoice(OWNER, mine.toHexString(), theirOrder._id.toHexString()),
      ).rejects.toMatchObject({ status: 404 });
      const placed = await deliveredOrder(mine, { status: 'packed' });
      await expect(
        service.shopInvoice(OWNER, mine.toHexString(), placed._id.toHexString()),
      ).rejects.toMatchObject({ status: 409 });
    });
  });

  describe('the monthly GST export', () => {
    const rows = (csv: string) => parseCsv(csv);

    it('is for the owner and the manager, not for a pharmacist or a stranger', async () => {
      const unitId = await newShop();
      const u = unitId.toHexString();
      await expect(service.gstCsv(OWNER, u, { month: '2026-11' })).resolves.toBeDefined();
      await expect(service.gstCsv(MANAGER, u, { month: '2026-11' })).resolves.toBeDefined();
      await expect(service.gstCsv(PHARMACIST, u, { month: '2026-11' })).rejects.toMatchObject({
        status: 403,
      });
      await expect(service.gstCsv(STRANGER, u, { month: '2026-11' })).rejects.toMatchObject({
        status: 403,
      });
    });

    it('needs a real month', async () => {
      const u = (await newShop()).toHexString();
      for (const q of [{}, { month: '2026-13' }, { month: 'nov' }, { month: '2026-11', x: 1 }]) {
        await expect(service.gstCsv(OWNER, u, q)).rejects.toMatchObject({ status: 400 });
      }
    });

    it('has only the invoices delivered in the month, by the IST date, rate by rate', async () => {
      const unitId = await newShop();
      const u = unitId.toHexString();
      // 30 Nov 18:29 UTC is still 30 Nov in India; 18:30 UTC is 1 Dec.
      await deliveredOrder(unitId, {
        deliveredAt: new Date('2026-11-30T18:29:00Z'),
        lines: [
          { price: 11200, qty: 1, gst: 12 },
          { price: 2100, qty: 2, gst: 5 },
        ],
        fee: 3000,
      });
      await deliveredOrder(unitId, { deliveredAt: new Date('2026-11-30T18:30:00Z') });
      await deliveredOrder(unitId, { deliveredAt: new Date('2026-10-31T18:29:00Z') });

      const nov = rows((await service.gstCsv(OWNER, u, { month: '2026-11' })).csv);
      expect(nov[0]).toEqual([
        'Row type',
        'Invoice number',
        'Date',
        'Order number',
        'Shop GSTIN',
        'Buyer state',
        'GST rate %',
        'Taxable value',
        'CGST',
        'SGST',
        'IGST',
        'Total tax',
        'Invoice value',
      ]);
      const body = nov.slice(1).filter((r) => r.length > 1);
      // One invoice, three rows: the delivery fee has no GST, so it is the 0% row.
      expect(body.map((r) => [r[0], r[2], r[6]])).toEqual([
        ['Invoice', '2026-11-30', '0'],
        ['Invoice', '2026-11-30', '5'],
        ['Invoice', '2026-11-30', '12'],
      ]);
      expect(new Set(body.map((r) => r[1])).size).toBe(1);
      const dec = rows((await service.gstCsv(OWNER, u, { month: '2026-12' })).csv);
      expect(
        dec
          .slice(1)
          .filter((r) => r.length > 1)
          .map((r) => r[2]),
      ).toEqual(['2026-12-01', '2026-12-01']);
    });

    it('writes taxable value, CGST, SGST and total per rate, and the delivery fee in the 0% row', async () => {
      const unitId = await newShop();
      await deliveredOrder(unitId, {
        deliveredAt: new Date('2026-11-10T06:00:00Z'),
        lines: [{ price: 11200, qty: 1, gst: 12 }],
        fee: 3000,
      });
      const csv = rows(
        (await service.gstCsv(OWNER, unitId.toHexString(), { month: '2026-11' })).csv,
      );
      const data = csv.slice(1).filter((r) => r.length > 1);
      const twelve = data.find((r) => r[6] === '12')!;
      expect(twelve.slice(7)).toEqual(['100', '6', '6', '0', '12', '112']);
      const zero = data.find((r) => r[6] === '0')!;
      expect(zero.slice(7)).toEqual(['30', '0', '0', '0', '0', '30']);
      expect(twelve[1]).toMatch(PHARMACY_INVOICE_NUMBER_REGEX);
      expect(twelve[4]).toBe('09ABCDE1234F1Z5');
    });

    it('makes the missing invoices of the month, oldest delivery first', async () => {
      const unitId = await newShop();
      const late = await deliveredOrder(unitId, { deliveredAt: new Date('2026-11-20T06:00:00Z') });
      const early = await deliveredOrder(unitId, { deliveredAt: new Date('2026-11-02T06:00:00Z') });
      await service.gstCsv(OWNER, unitId.toHexString(), { month: '2026-11' });
      const a = await invoices.findOne({ orderId: early._id }).lean();
      const b = await invoices.findOne({ orderId: late._id }).lean();
      expect([a?.seq, b?.seq]).toEqual([1, 2]);
      // A second export changes nothing.
      await service.gstCsv(OWNER, unitId.toHexString(), { month: '2026-11' });
      expect(await invoices.countDocuments()).toBe(2);
    });

    it('writes a refund as a negative credit line in the month it was processed, not in the invoice month', async () => {
      const unitId = await newShop();
      const u = unitId.toHexString();
      await deliveredOrder(unitId, {
        deliveredAt: new Date('2026-11-10T06:00:00Z'),
        lines: [{ price: 11200, qty: 1, gst: 12 }],
        fee: 3000,
        refunds: [
          { key: 'part', amountPaise: 5600, at: new Date('2026-12-02T06:00:00Z') },
          {
            key: 'pending',
            amountPaise: 999,
            at: new Date('2026-12-02T06:00:00Z'),
            status: 'pending',
          },
        ],
      });
      const nov = rows((await service.gstCsv(OWNER, u, { month: '2026-11' })).csv);
      expect(nov.some((r) => r[0] === 'Credit')).toBe(false);
      const dec = rows((await service.gstCsv(OWNER, u, { month: '2026-12' })).csv);
      const credits = dec.filter((r) => r[0] === 'Credit');
      expect(credits).toHaveLength(1);
      const c = credits[0]!;
      expect(c[1]).toMatch(PHARMACY_INVOICE_NUMBER_REGEX);
      expect(c[2]).toBe('2026-12-02');
      // 56.00 of the invoice's 142.00 (items 112.00 and the 30.00 delivery fee) is refunded, so its share of the 12.00 tax is 4.73.
      expect(c[12]).toBe('-56');
      expect(Number(c[11])).toBeLessThan(0);
      expect(Number(c[7]) + Number(c[11])).toBeCloseTo(-56, 2);
      expect(Number(c[8]) + Number(c[9]) + Number(c[10])).toBeCloseTo(Number(c[11]), 2);
    });

    it('a refund of the whole order takes back all its tax', async () => {
      const unitId = await newShop();
      await deliveredOrder(unitId, {
        deliveredAt: new Date('2026-11-10T06:00:00Z'),
        lines: [{ price: 11200, qty: 1, gst: 12 }],
        fee: 3000,
        refunds: [{ key: 'full', amountPaise: 14200, at: new Date('2026-11-12T06:00:00Z') }],
      });
      const csv = rows(
        (await service.gstCsv(OWNER, unitId.toHexString(), { month: '2026-11' })).csv,
      );
      const data = csv.slice(1).filter((r) => r.length > 1);
      const inv = data.filter((r) => r[0] === 'Invoice');
      const credit = data.find((r) => r[0] === 'Credit')!;
      const taxIn = inv.reduce((n, r) => n + Number(r[11]), 0);
      const valueIn = inv.reduce((n, r) => n + Number(r[12]), 0);
      expect(Number(credit[11])).toBe(-taxIn);
      expect(Number(credit[12])).toBe(-valueIn);
    });

    it('is safe to open in a spreadsheet: text cells that start like a formula get a quote', async () => {
      const unitId = await newShop({ gstNumber: '09ABCDE1234F1Z5' });
      await deliveredOrder(unitId, {
        deliveredAt: new Date('2026-11-10T06:00:00Z'),
        state: '=HYPERLINK("http://evil","x")',
      });
      const { csv } = await service.gstCsv(OWNER, unitId.toHexString(), { month: '2026-11' });
      const cells = rows(csv).flat();
      expect(cells.some((c) => c.startsWith("'=HYPERLINK"))).toBe(true);
      expect(cells.some((c) => c.startsWith('='))).toBe(false);
      // Negative credit amounts are numbers, not text: they are left alone.
      expect(csv).not.toContain("'-");
    });

    it('does not mix shops', async () => {
      const mine = await newShop();
      const theirs = await newShop();
      await deliveredOrder(theirs, { deliveredAt: new Date('2026-11-10T06:00:00Z') });
      const csv = rows((await service.gstCsv(OWNER, mine.toHexString(), { month: '2026-11' })).csv);
      expect(csv.filter((r) => r.length > 1)).toHaveLength(1); // the header only
    });
  });
});
