import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { createTestApp } from './app';
import { login } from './helpers';

const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.55.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;

function cookieJar(res: request.Response): string[] {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
}

const form = {
  storeName: 'Invoice Test Pharmacy',
  ownerName: 'R Sharma',
  city: 'Bareilly',
  address: '12 Civil Lines, Bareilly 243001',
  drugLicenceNumber: 'UP-DL-7777',
  drugLicenceValidUntil: '2030-12-31',
  pharmacistName: 'A Sharma',
  pharmacistRegistrationNumber: 'PH-777',
  gstNumber: '09ABCDE1234F1Z5',
  homeDelivery: true,
};

/** Tax invoices and the GST export over HTTP (PH-63): content types, sign-in and who may. */
describe('pharmacy invoices', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);

  async function account(name: string, admin = false) {
    const identifier = nextEmail('inv');
    await post('console/auth/register', { name, identifier, password: PASSWORD }).expect(201);
    await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200);
    if (admin) {
      await db
        .collection('accounts')
        .updateOne({ email: identifier }, { $set: { platformRole: 'admin', totpConfirmedAt: new Date() } });
    }
    const res = await post('console/auth/login', { identifier, password: PASSWORD }).expect(200);
    return cookieJar(res);
  }

  let ownerJar: string[];
  let outsiderJar: string[];
  let unitId: string;
  let patient: Awaited<ReturnType<typeof login>>;
  let other: Awaited<ReturnType<typeof login>>;
  let deliveredId: string;
  let packedId: string;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    const adminJar = await account('Admin Person', true);
    ownerJar = await account('Shop Owner');
    outsiderJar = await account('Other Provider');
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', ownerJar)
      .send({ applications: [{ kind: 'pharmacy', profile: form }] })
      .expect(201);
    unitId = String((await db.collection('units').findOne({ name: form.storeName }))!._id);
    await http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);

    patient = await login(app);
    other = await login(app);
    const product = new Types.ObjectId();
    await db.collection('pharmacyProducts').insertOne({
      _id: product,
      unitId: new Types.ObjectId(unitId),
      name: 'Invoice item',
      form: 'tablet',
      mrpPaise: 11200,
      pricePaise: 11200,
      gstPercent: 12,
      hsn: '3004',
      stock: 5,
      lowStockAt: 1,
      images: [],
      batches: [],
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const base = (status: string, history: object[]) => ({
      _id: new Types.ObjectId(),
      number: `PH-20261127-${String(7000 + ++seq)}`,
      userId: new Types.ObjectId(patient.user.id),
      unitId: new Types.ObjectId(unitId),
      shop: { slug: 'x', name: 'x', phone: '', addressLine: '', city: '' },
      fulfilment: 'delivery',
      items: [
        {
          productId: product,
          name: 'Invoice item',
          brand: null,
          strength: null,
          packSize: null,
          image: null,
          qty: 1,
          mrpPaise: 11200,
          pricePaise: 11200,
          gstPercent: 12,
          linePaise: 11200,
          gstIncludedPaise: 1200,
        },
      ],
      bill: {
        itemsPaise: 11200,
        deliveryFeePaise: 3000,
        gstIncludedPaise: 1200,
        totalPaise: 14200,
      },
      address: {
        name: 'Anita Verma',
        line1: '5 Gandhi Road',
        city: 'Bareilly',
        state: 'Uttar Pradesh',
        pincode: '243001',
      },
      phone: '+919811122233',
      payment: {
        method: 'online',
        status: 'paid',
        gateway: 'demo',
        gatewayOrderId: `order_inv_${seq}`,
        paymentId: `pay_inv_${seq}`,
        amountPaise: 14200,
        paidAt: new Date(),
        refunds: [],
        previousGatewayOrderIds: [],
      },
      status,
      statusHistory: history,
      reason: null,
      deliveryOtpHash: 'h',
      deliveryOtpSealed: 's',
      idempotencyKey: `key-inv-${String(seq).padStart(8, '0')}`,
      requestHash: 'r',
      stockReleased: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const delivered = base('delivered', [
      {
        status: 'delivered',
        at: new Date('2026-11-27T08:00:00Z'),
        actor: 'doqto_delivery',
        note: null,
      },
    ]);
    const packed = base('packed', []);
    await db.collection('pharmacyOrders').insertMany([delivered, packed]);
    deliveredId = String(delivered._id);
    packedId = String(packed._id);
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  const mine = `/api/v1/me/pharmacy-orders`;
  const shopBase = () => `/api/v1/console/workspaces/${unitId}/pharmacy`;

  it('needs sign-in on every route', async () => {
    await http().get(`${mine}/${deliveredId}/invoice`).expect(401);
    await http().get(`${shopBase()}/orders/${deliveredId}/invoice`).expect(401);
    await http().get(`${shopBase()}/gst-export?month=2026-11`).expect(401);
  });

  it('the patient downloads their delivered order as a PDF, the same one each time', async () => {
    const res = await http()
      .get(`${mine}/${deliveredId}/invoice`)
      .set('Authorization', patient.auth)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename="invoice-PH-[A-Z0-9]{6}-2026-27-000001\.pdf"/,
    );
    expect(res.headers['cache-control']).toMatch(/no-store/);
    const body = res.body as Buffer;
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(body.toString('latin1')).not.toMatch(/otp|pay_inv/i);
    const again = await http()
      .get(`${mine}/${deliveredId}/invoice`)
      .set('Authorization', patient.auth)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((again.body as Buffer).equals(body)).toBe(true);
  });

  it('another patient gets 404, and an order not delivered yet is 409', async () => {
    await http().get(`${mine}/${deliveredId}/invoice`).set('Authorization', other.auth).expect(404);
    await http().get(`${mine}/${packedId}/invoice`).set('Authorization', patient.auth).expect(409);
    await http().get(`${mine}/not-an-id/invoice`).set('Authorization', patient.auth).expect(404);
  });

  it('the shop owner gets the PDF; another provider is refused; an undelivered order is 409', async () => {
    const ok = await http()
      .get(`${shopBase()}/orders/${deliveredId}/invoice`)
      .set('Cookie', ownerJar)
      .expect(200);
    expect(ok.headers['content-type']).toMatch(/application\/pdf/);
    await http()
      .get(`${shopBase()}/orders/${deliveredId}/invoice`)
      .set('Cookie', outsiderJar)
      .expect(403);
    await http()
      .get(`${shopBase()}/orders/${packedId}/invoice`)
      .set('Cookie', ownerJar)
      .expect(409);
  });

  it('the GST export is a CSV for the owner, refused to others, and needs a month', async () => {
    const res = await http()
      .get(`${shopBase()}/gst-export?month=2026-11`)
      .set('Cookie', ownerJar)
      .expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toContain('gst-sales-2026-11.csv');
    expect(res.text.split('\r\n')[0]).toBe(
      'Row type,Invoice number,Date,Order number,Shop GSTIN,Buyer state,GST rate %,Taxable value,CGST,SGST,IGST,Total tax,Invoice value',
    );
    expect(res.text).toContain('Invoice,PH/');
    await http()
      .get(`${shopBase()}/gst-export?month=2026-11`)
      .set('Cookie', outsiderJar)
      .expect(403);
    await http().get(`${shopBase()}/gst-export`).set('Cookie', ownerJar).expect(400);
    await http().get(`${shopBase()}/gst-export?month=2026-13`).set('Cookie', ownerJar).expect(400);
  });
});
