import { CreatePharmacyOrderResponseSchema } from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { EMAIL_PROVIDER } from '../src/integrations';
import { DemoEmailProvider } from '../src/integrations/email/demo-email.provider';
import { PharmacyNotificationsService } from '../src/pharmacy/pharmacy-notifications.service';
import { PharmacyPartialFillService } from '../src/pharmacy/pharmacy-partial-fill.service';
import { createTestApp } from './app';
import { login } from './helpers';

const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.88.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;

function cookieJar(res: request.Response): string[] {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
}

interface InboxItem {
  template: string;
  text: string;
  channel: string;
}

/** The order messages over HTTP: the Demo inbox for the patient, an email for the shop (PH-54). */
describe('pharmacy order notifications', () => {
  let app: INestApplication;
  let db: Connection;
  let email: DemoEmailProvider;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);

  let adminJar: string[];
  let ownerJar: string[];
  let ownerEmail: string;
  let unitId: string;
  let itemA: Types.ObjectId;
  let itemB: Types.ObjectId;
  let patient: Awaited<ReturnType<typeof login>>;
  let addressId: string;
  let keySeq = 0;
  const ORDERS = '/api/v1/me/pharmacy-orders';
  const CART = '/api/v1/me/pharmacy-cart';
  const P = '/api/v1/platform/pharmacy-orders';
  const shopUrl = (tail: string) => `/api/v1/console/workspaces/${unitId}/pharmacy/orders${tail}`;

  async function account(name: string, admin = false) {
    const identifier = nextEmail('not');
    await post('console/auth/register', { name, identifier, password: PASSWORD }).expect(201);
    await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200);
    if (admin) {
      await db
        .collection('accounts')
        .updateOne({ email: identifier }, { $set: { platformRole: 'admin', totpConfirmedAt: new Date() } });
    }
    const jar = cookieJar(
      await post('console/auth/login', { identifier, password: PASSWORD }).expect(200),
    );
    return { jar, identifier };
  }

  const medicine = (unit: string, name: string, pricePaise: number) => ({
    _id: new Types.ObjectId(),
    unitId: new Types.ObjectId(unit),
    name,
    form: 'tablet',
    mrpPaise: pricePaise + 1000,
    pricePaise,
    gstPercent: 12,
    stock: 50,
    lowStockAt: 2,
    images: [],
    batches: [],
    prescriptionRequired: false,
    active: true,
    isDemo: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    email = app.get<DemoEmailProvider>(EMAIL_PROVIDER);
    adminJar = (await account('Admin Person', true)).jar;
    const owner = await account('Notify Owner');
    ownerJar = owner.jar;
    ownerEmail = owner.identifier;
    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', ownerJar)
      .send({
        applications: [
          {
            kind: 'pharmacy',
            profile: {
              storeName: 'Notify Pharmacy',
              ownerName: 'R Sharma',
              city: 'Notifyville',
              address: '12 Civil Lines, Notifyville 226001',
              drugLicenceNumber: 'UP-DL-1234',
              drugLicenceValidUntil: '2030-12-31',
              pharmacistName: 'A Sharma',
              pharmacistRegistrationNumber: 'PH-555',
              gstNumber: '09ABCDE1234F1Z5',
              homeDelivery: true,
            },
          },
        ],
      })
      .expect(201);
    unitId = String((await db.collection('units').findOne({ name: 'Notify Pharmacy' }))!._id);
    await http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);
    await db.collection('pharmacyShops').updateOne(
      { unitId: new Types.ObjectId(unitId) },
      {
        $set: {
          isOpen: true,
          isListed: true,
          pickupEnabled: true,
          phone: '+919876543210',
          hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '23:59' })),
          delivery: {
            enabled: true,
            area: { type: 'pincodes', pincodes: ['226001'] },
            feePaise: 3000,
            freeAbovePaise: null,
            minOrderPaise: 0,
            etaMinutes: 30,
            cutoffTime: null,
          },
        },
      },
    );
    const a = medicine(unitId, 'Paracetamol 500 notify', 4000);
    const b = medicine(unitId, 'Metformin notify', 2000);
    itemA = a._id;
    itemB = b._id;
    await db.collection('pharmacyProducts').insertMany([a, b]);
    patient = await login(app);
    addressId = (
      (
        await http()
          .post('/api/v1/me/addresses')
          .set('Authorization', patient.auth)
          .send({
            label: 'Home',
            name: 'Asha Rao',
            phone: '+919876543210',
            line1: '12 Lake Road',
            city: 'Notifyville',
            state: 'UP',
            pincode: '226001',
          })
          .expect(201)
      ).body as { id: string }
    ).id;
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  /** A paid delivery order of one A (4000) and two B (2000 each): total 11000. */
  async function paid(): Promise<{ id: string; number: string }> {
    for (const [id, qty] of [
      [itemA, 1],
      [itemB, 2],
    ] as const) {
      await http()
        .post(`${CART}/items`)
        .set('Authorization', patient.auth)
        .send({ productId: id.toHexString(), qty })
        .expect(201);
    }
    keySeq += 1;
    const order = CreatePharmacyOrderResponseSchema.parse(
      (
        await http()
          .post(ORDERS)
          .set('Authorization', patient.auth)
          .set('Idempotency-Key', `notify-key-${keySeq}-${Date.now()}`)
          .send({
            fulfilment: 'delivery',
            addressId,
            phone: '+919876543210',
            expectedTotalPaise: 11000,
          })
          .expect(201)
      ).body,
    ).order;
    await http()
      .post(`${ORDERS}/${order.id}/pay/demo`)
      .set('Authorization', patient.auth)
      .expect(200);
    return { id: order.id, number: order.number };
  }
  const rowsFor = (number: string) =>
    db
      .collection('notifications')
      .find({ userId: new Types.ObjectId(patient.user.id), channel: { $ne: 'webpush' } })
      .toArray()
      .then((rows) => rows.filter((r) => (r['params'] as string[]).includes(number)));
  const templatesFor = async (number: string) =>
    (await rowsFor(number)).map((r) => String(r['template'])).sort();
  const inbox = async (): Promise<InboxItem[]> =>
    (
      (
        await http()
          .get('/api/v1/me/notifications?limit=50')
          .set('Authorization', patient.auth)
          .expect(200)
      ).body as {
        items: InboxItem[];
      }
    ).items;

  it('tells the shop about a new paid order once, with the number and item count only', async () => {
    const before = email.recorded.length;
    const { id, number } = await paid();
    const sent = email.recorded.slice(before).filter((m) => m.templateKey === 'pharmacy_new_order');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: ownerEmail, params: [number, '3'] });
    expect(JSON.stringify(sent)).not.toMatch(/Paracetamol|Metformin|Lake Road|9876543210|Asha/);
    // A repeat of the same change (a retried webhook) sends nothing more.
    const service = app.get(PharmacyNotificationsService);
    const doc = await db.collection('pharmacyOrders').findOne({ _id: new Types.ObjectId(id) });
    expect(doc?.['shopNotifiedAt']).toBeInstanceOf(Date);
    await http().post(`${ORDERS}/${id}/pay/demo`).set('Authorization', patient.auth).expect(200);
    expect(
      email.recorded.slice(before).filter((m) => m.templateKey === 'pharmacy_new_order'),
    ).toHaveLength(1);
    expect(service).toBeDefined();
  });

  it('walks the lifecycle: accepted, packed, out for delivery (no code in the text), delivered', async () => {
    const { id, number } = await paid();
    expect(await templatesFor(number)).toEqual([]);
    await http()
      .post(shopUrl(`/${id}/accept`))
      .set('Cookie', ownerJar)
      .expect(200);
    await http()
      .post(shopUrl(`/${id}/pack`))
      .set('Cookie', ownerJar)
      .expect(200);
    await http()
      .post(shopUrl(`/${id}/dispatch`))
      .set('Cookie', ownerJar)
      .expect(200);
    await http().post(`${P}/${id}/out-for-delivery`).set('Cookie', adminJar).expect(200);
    const otp = (
      (await http().get(`${ORDERS}/${id}`).set('Authorization', patient.auth).expect(200)).body as {
        deliveryOtp: string;
      }
    ).deliveryOtp;
    await http().post(`${P}/${id}/deliver`).set('Cookie', adminJar).send({ otp }).expect(200);

    expect(await templatesFor(number)).toEqual(
      [
        'pharmacy_order_accepted',
        'pharmacy_order_delivered',
        'pharmacy_order_out_for_delivery',
        'pharmacy_order_packed',
      ].sort(),
    );
    // The Demo inbox shows them, in words, with nothing private in them.
    const mine = (await inbox()).filter((n) => n.text.includes(number));
    expect(mine).toHaveLength(4);
    for (const n of mine) {
      expect(n.text).not.toMatch(/Paracetamol|Metformin|Lake Road|9876543210|Asha/);
      expect(n.text).not.toContain(otp);
    }
    expect(mine.find((n) => n.template === 'pharmacy_order_out_for_delivery')?.text).toContain(
      'Open the Doqto app',
    );
    // Running the same transitions' messages again changes nothing.
    const doc = await db.collection('pharmacyOrders').findOne({ _id: new Types.ObjectId(id) });
    const service = app.get(PharmacyNotificationsService);
    await service
      .onOrderChange('dispatched', {
        ...doc,
        _id: doc!['_id'],
        status: 'out_for_delivery',
      } as never)
      .catch(() => undefined);
    expect(await templatesFor(number)).toHaveLength(4);
  });

  it('tells about a rejection with the amount, and gives a paid cancel one refund message', async () => {
    const rejected = await paid();
    await http()
      .post(shopUrl(`/${rejected.id}/reject`))
      .set('Cookie', ownerJar)
      .send({ reason: 'Out of stock today' })
      .expect(200);
    expect(await templatesFor(rejected.number)).toEqual(['pharmacy_order_rejected']);
    const text = (await inbox()).find(
      (n) => n.template === 'pharmacy_order_rejected' && n.text.includes(rejected.number),
    )?.text;
    expect(text).toContain('Rs 110 will be refunded');

    const cancelled = await paid();
    await http()
      .post(`${ORDERS}/${cancelled.id}/cancel`)
      .set('Authorization', patient.auth)
      .send({})
      .expect(200);
    expect(await templatesFor(cancelled.number)).toEqual(['pharmacy_order_refunded']);
  });

  it('partial fill: asks the patient once, refunds the difference; a timeout says so and refunds once', async () => {
    const one = await paid();
    await http()
      .post(shopUrl(`/${one.id}/accept`))
      .set('Cookie', ownerJar)
      .expect(200);
    await http()
      .post(shopUrl(`/${one.id}/unavailable`))
      .set('Cookie', ownerJar)
      .send({ productId: itemB.toHexString() })
      .expect(200);
    expect(await templatesFor(one.number)).toEqual([
      'pharmacy_items_unavailable',
      'pharmacy_order_accepted',
    ]);
    await http()
      .post(`${ORDERS}/${one.id}/partial-fill/accept`)
      .set('Authorization', patient.auth)
      .expect(200);
    const afterAccept = await templatesFor(one.number);
    expect(afterAccept).toEqual([
      'pharmacy_items_unavailable',
      'pharmacy_order_accepted',
      'pharmacy_order_refunded',
    ]);
    const refunded = (await inbox()).find(
      (n) => n.template === 'pharmacy_order_refunded' && n.text.includes(one.number),
    );
    expect(refunded?.text).toContain('Rs 40 is being returned');

    const late = await paid();
    await http()
      .post(shopUrl(`/${late.id}/accept`))
      .set('Cookie', ownerJar)
      .expect(200);
    await http()
      .post(shopUrl(`/${late.id}/unavailable`))
      .set('Cookie', ownerJar)
      .send({ productId: itemB.toHexString() })
      .expect(200);
    await db
      .collection('pharmacyOrders')
      .updateOne(
        { _id: new Types.ObjectId(late.id) },
        { $set: { 'partialFill.requestedAt': new Date(Date.now() - 20 * 60_000) } },
      );
    expect(
      await app.get(PharmacyPartialFillService).expireStale(new Date()),
    ).toBeGreaterThanOrEqual(1);
    expect(await templatesFor(late.number)).toEqual(
      [
        'pharmacy_items_unavailable',
        'pharmacy_order_accepted',
        'pharmacy_partial_fill_timed_out',
      ].sort(),
    );
  });

  it('tells the patient when Doqto support closes a problem report, and refunds once', async () => {
    const { id, number } = await paid();
    for (const step of ['accept', 'pack', 'dispatch'])
      await http()
        .post(shopUrl(`/${id}/${step}`))
        .set('Cookie', ownerJar)
        .expect(200);
    await http().post(`${P}/${id}/out-for-delivery`).set('Cookie', adminJar).expect(200);
    const otp = (
      (await http().get(`${ORDERS}/${id}`).set('Authorization', patient.auth).expect(200)).body as {
        deliveryOtp: string;
      }
    ).deliveryOtp;
    await http().post(`${P}/${id}/deliver`).set('Cookie', adminJar).send({ otp }).expect(200);
    await http()
      .post(`${ORDERS}/${id}/report-problem`)
      .set('Authorization', patient.auth)
      .send({ kind: 'damaged_item', note: 'Box was crushed' })
      .expect(200);
    const disputeId = String(
      (await db.collection('pharmacyDisputes').findOne({ orderId: new Types.ObjectId(id) }))!._id,
    );
    await http()
      .post(`/api/v1/platform/pharmacy-disputes/${disputeId}/resolve`)
      .set('Cookie', adminJar)
      .send({ outcome: 'refunded', note: 'Refund for the box', refundPaise: 1500 })
      .expect(200);
    const templates = await templatesFor(number);
    expect(templates).toContain('pharmacy_dispute_resolved');
    expect(templates.filter((t) => t === 'pharmacy_order_refunded')).toHaveLength(1);
    const text = (await inbox()).find(
      (n) => n.template === 'pharmacy_order_refunded' && n.text.includes(number),
    )?.text;
    expect(text).toContain('Rs 15 is being returned');
  });
});
