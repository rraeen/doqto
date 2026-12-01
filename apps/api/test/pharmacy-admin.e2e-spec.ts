import {
  AdminPharmacyDetailSchema,
  AdminPharmacyListSchema,
  AdminPharmacyProductPageSchema,
  AdminPharmacyProductSchema,
  ApplicationDetailSchema,
  PharmacyDeliveryFeesSchema,
  PharmacyProductCardPageSchema,
} from '@doqto/shared';
import { type INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { createTestApp } from './app';

const DEMO_CODE = '123456';
const PASSWORD = 'Sunrise2026x';
let seq = 0;
const nextEmail = (p: string) => `${p}${++seq}@example.com`;
const nextIp = () => `10.44.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;

function cookieJar(res: request.Response): string[] {
  const raw = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  return raw.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('='));
}

const pharmacyForm = {
  storeName: 'Sharma Medical Store',
  ownerName: 'R Sharma',
  city: 'Bareilly',
  address: '12 Civil Lines, Bareilly 243001',
  drugLicenceNumber: 'UP-DL-1234',
  drugLicenceValidUntil: '2030-12-31',
  pharmacistName: 'A Sharma',
  pharmacistRegistrationNumber: 'PH-555',
  gstNumber: '09ABCDE1234F1Z5',
  homeDelivery: true,
};

/** The Doqto team and pharmacies (PH-23): review, takedown with a reason, restore, and who may. */
describe('pharmacy admin', () => {
  let app: INestApplication;
  let db: Connection;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set('X-Forwarded-For', nextIp()).send(body);

  async function account(name: string, admin = false) {
    const identifier = nextEmail('ph');
    await post('console/auth/register', { name, identifier, password: PASSWORD }).expect(201);
    await post('console/auth/verify', { identifier, code: DEMO_CODE }).expect(200);
    if (admin) {
      await db
        .collection('accounts')
        .updateOne({ email: identifier }, { $set: { platformRole: 'admin', totpConfirmedAt: new Date() } });
    }
    const res = await post('console/auth/login', { identifier, password: PASSWORD }).expect(200);
    return { identifier, jar: cookieJar(res) };
  }

  let adminJar: string[];
  let ownerJar: string[];
  let outsiderJar: string[];
  let unitId: string;
  let productId: string;
  let otherProductId: string;
  const A = '/api/v1/platform/pharmacies';
  const FEES = '/api/v1/platform/pharmacy-delivery-fees';

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Connection>(getConnectionToken());
    adminJar = (await account('Admin Person', true)).jar;
    const owner = await account('Shop Owner');
    ownerJar = owner.jar;
    outsiderJar = (await account('Other Provider')).jar;

    await http()
      .post('/api/v1/console/applications')
      .set('Cookie', ownerJar)
      .send({ applications: [{ kind: 'pharmacy', profile: pharmacyForm }] })
      .expect(201);
    const unit = await db.collection('units').findOne({ name: 'Sharma Medical Store' });
    unitId = String(unit!._id);

    // The reviewer sees what ADR 0011 asks for, then approves: the shop is published (PH-12).
    const detail = ApplicationDetailSchema.parse(
      (
        await http()
          .get(`/api/v1/platform/applications/${unitId}`)
          .set('Cookie', adminJar)
          .expect(200)
      ).body,
    );
    expect(detail.profile).toMatchObject({
      drugLicenceNumber: 'UP-DL-1234',
      pharmacistRegistrationNumber: 'PH-555',
      gstNumber: '09ABCDE1234F1Z5',
      address: '12 Civil Lines, Bareilly 243001',
    });
    await http()
      .post(`/api/v1/platform/applications/${unitId}/decision`)
      .set('Cookie', adminJar)
      .send({ decision: 'approve' })
      .expect(200);

    const base = {
      unitId: new Types.ObjectId(unitId),
      form: 'tablet',
      mrpPaise: 3000,
      pricePaise: 2800,
      gstPercent: 12,
      stock: 20,
      lowStockAt: 5,
      images: [],
      batches: [],
      prescriptionRequired: false,
      active: true,
      isDemo: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const a = new Types.ObjectId();
    const b = new Types.ObjectId();
    await db.collection('pharmacyProducts').insertMany([
      { ...base, _id: a, name: 'Takedown item' },
      { ...base, _id: b, name: 'Untouched item' },
    ]);
    productId = a.toHexString();
    otherProductId = b.toHexString();
  });
  afterAll(async () => {
    await db.dropDatabase();
    await app.close();
  });

  const hideUrl = (pid = productId) => `${A}/${unitId}/products/${pid}/hide`;
  const publicList = async () =>
    PharmacyProductCardPageSchema.safeParse(
      (await http().get('/api/v1/pharmacies/sharma-medical-store-bareilly/products').expect(200))
        .body,
    );

  it('only the Doqto team: signed out 401, a provider 403, on every route', async () => {
    for (const [method, url] of [
      ['get', A],
      ['get', `${A}/${unitId}`],
      ['get', `${A}/${unitId}/products`],
      ['post', hideUrl()],
      ['delete', hideUrl()],
      ['get', FEES],
      ['put', FEES],
    ] as const) {
      await http()[method](url).expect(401);
      await http()[method](url).set('Cookie', ownerJar).send({ reason: 'trying it' }).expect(403);
      await http()
        [method](url)
        .set('Cookie', outsiderJar)
        .send({ reason: 'trying it' })
        .expect(403);
    }
  });

  it('delivery fee slabs (PH-100): default, admin saves, invalid refused, audited', async () => {
    const before = PharmacyDeliveryFeesSchema.parse(
      (await http().get(FEES).set('Cookie', adminJar).expect(200)).body,
    );
    expect(before.updatedAt).toBeNull();
    const slabs = [
      { upToKm: 3, feePaise: 2500 },
      { upToKm: 8, feePaise: 6000 },
    ];
    await http()
      .put(FEES)
      .set('Cookie', adminJar)
      .send({ slabs: [slabs[1], slabs[0]] })
      .expect(400);
    const saved = PharmacyDeliveryFeesSchema.parse(
      (
        await http()
          .put(FEES)
          .set('Cookie', adminJar)
          .send({ slabs, reason: 'City rate change' })
          .expect(200)
      ).body,
    );
    expect(saved.slabs).toEqual(slabs);
    expect(saved.updatedAt).not.toBeNull();
    expect(
      await db.collection('auditLogs').countDocuments({ action: 'pharmacy.delivery_fees_set' }),
    ).toBe(1);
  });

  it('lists the pharmacy with its licence and pharmacist details', async () => {
    const list = AdminPharmacyListSchema.parse(
      (await http().get(A).set('Cookie', adminJar).expect(200)).body,
    );
    expect(list.items.find((i) => i.unitId === unitId)).toMatchObject({
      name: 'Sharma Medical Store',
      status: 'verified',
      listed: true,
      licenceNumber: 'UP-DL-1234',
      productCount: 2,
      hiddenCount: 0,
    });
    await http().get(`${A}?status=weird`).set('Cookie', adminJar).expect(400);
    const d = AdminPharmacyDetailSchema.parse(
      (await http().get(`${A}/${unitId}`).set('Cookie', adminJar).expect(200)).body,
    );
    expect(d).toMatchObject({
      pharmacistName: 'A Sharma',
      pharmacistRegistrationNumber: 'PH-555',
      licenceValidUntil: '2030-12-31',
      gstNumber: '09ABCDE1234F1Z5',
      pincode: '243001',
    });
    await http()
      .get(`${A}/${new Types.ObjectId().toHexString()}`)
      .set('Cookie', adminJar)
      .expect(404);
  });

  it('a reason is required to hide a product', async () => {
    for (const body of [
      {},
      { reason: '' },
      { reason: 'no' },
      { reason: 'valid reason', other: 1 },
    ]) {
      await http().post(hideUrl()).set('Cookie', adminJar).send(body).expect(400);
    }
    await http()
      .post(hideUrl('nope'))
      .set('Cookie', adminJar)
      .send({ reason: 'valid reason' })
      .expect(404);
    await http()
      .post(hideUrl(new Types.ObjectId().toHexString()))
      .set('Cookie', adminJar)
      .send({ reason: 'valid reason' })
      .expect(404);
    expect((await publicList()).success).toBe(true);
  });

  it('hiding takes it off the public site, tells the shop why, blocks re-activation and is audited', async () => {
    const before = await publicList();
    expect(before.success && before.data.items.map((p) => p.name).sort()).toEqual([
      'Takedown item',
      'Untouched item',
    ]);

    const hidden = AdminPharmacyProductSchema.parse(
      (
        await http()
          .post(hideUrl())
          .set('Cookie', adminJar)
          .send({ reason: 'Not allowed to be sold online' })
          .expect(200)
      ).body,
    );
    expect(hidden).toMatchObject({
      visible: false,
      hidden: { reason: 'Not allowed to be sold online', byName: 'Admin Person' },
    });

    // The public side stops returning it.
    const after = await publicList();
    expect(after.success && after.data.items.map((p) => p.name)).toEqual(['Untouched item']);
    await http().get(`/api/v1/pharmacy-products/${productId}`).expect(404);
    await http().get(`/api/v1/pharmacy-products/${otherProductId}`).expect(200);

    // The shop sees the reason in its own product list, and cannot turn it back on.
    const shopList = await http()
      .get(`/api/v1/console/workspaces/${unitId}/pharmacy/products`)
      .set('Cookie', ownerJar)
      .expect(200);
    const mine = (
      shopList.body.items as { id: string; active: boolean; adminHidden: unknown }[]
    ).find((p) => p.id === productId);
    expect(mine).toMatchObject({
      active: false,
      adminHidden: { reason: 'Not allowed to be sold online' },
    });
    const patch = await http()
      .patch(`/api/v1/console/workspaces/${unitId}/pharmacy/products/${productId}`)
      .set('Cookie', ownerJar)
      .send({ active: true });
    expect(patch.status).toBe(409);
    // Other edits stay possible.
    await http()
      .patch(`/api/v1/console/workspaces/${unitId}/pharmacy/products/${productId}`)
      .set('Cookie', ownerJar)
      .send({ description: 'Updated text' })
      .expect(200);

    // Audit entry with who did it and the reason.
    const logs = await db
      .collection('auditLogs')
      .find({ action: 'pharmacy.product_hide', entityId: new Types.ObjectId(productId) })
      .toArray();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      entity: 'pharmacyProduct',
      after: { reason: 'Not allowed to be sold online' },
    });
    expect(String(logs[0]!.actorUserId)).toMatch(/^[a-f0-9]{24}$/);

    // The admin product list shows it with hidden state.
    const page = AdminPharmacyProductPageSchema.parse(
      (await http().get(`${A}/${unitId}/products?hidden=true`).set('Cookie', adminJar).expect(200))
        .body,
    );
    expect(page.items.map((p) => p.name)).toEqual(['Takedown item']);
    expect(page.total).toBe(1);
    const list = AdminPharmacyListSchema.parse(
      (await http().get(A).set('Cookie', adminJar).expect(200)).body,
    );
    expect(list.items.find((i) => i.unitId === unitId)?.hiddenCount).toBe(1);
  });

  it('hiding again replaces the reason, and restoring puts the product back as it was', async () => {
    await http()
      .post(hideUrl())
      .set('Cookie', adminJar)
      .send({ reason: 'A better explanation' })
      .expect(200);
    const restored = AdminPharmacyProductSchema.parse(
      (await http().delete(hideUrl()).set('Cookie', adminJar).expect(200)).body,
    );
    expect(restored).toMatchObject({ visible: true, hidden: null });
    // Repeating it is safe.
    await http().delete(hideUrl()).set('Cookie', adminJar).expect(200);

    const list = await publicList();
    expect(list.success && list.data.items.map((p) => p.name).sort()).toEqual([
      'Takedown item',
      'Untouched item',
    ]);
    await http().get(`/api/v1/pharmacy-products/${productId}`).expect(200);
    const row = await db
      .collection('pharmacyProducts')
      .findOne({ _id: new Types.ObjectId(productId) });
    expect(row).toMatchObject({ active: true });
    expect(row).not.toHaveProperty('adminHiddenAt');
    expect(
      await db.collection('auditLogs').countDocuments({ action: 'pharmacy.product_restore' }),
    ).toBe(1);
  });

  it('a product the shop had already deactivated stays deactivated after a restore', async () => {
    await http()
      .patch(`/api/v1/console/workspaces/${unitId}/pharmacy/products/${otherProductId}`)
      .set('Cookie', ownerJar)
      .send({ active: false })
      .expect(200);
    await http()
      .post(hideUrl(otherProductId))
      .set('Cookie', adminJar)
      .send({ reason: 'Listed twice by mistake' })
      .expect(200);
    await http().delete(hideUrl(otherProductId)).set('Cookie', adminJar).expect(200);
    const row = await db
      .collection('pharmacyProducts')
      .findOne({ _id: new Types.ObjectId(otherProductId) });
    expect(row).toMatchObject({ active: false });
  });

  it('a hidden product cannot be bought: it shows as unavailable in a cart', async () => {
    // Fresh product, added to a patient cart, then hidden.
    const id = new Types.ObjectId();
    await db.collection('pharmacyProducts').insertOne({
      _id: id,
      unitId: new Types.ObjectId(unitId),
      name: 'Cart item',
      form: 'tablet',
      mrpPaise: 1000,
      pricePaise: 900,
      gstPercent: 12,
      stock: 5,
      lowStockAt: 1,
      images: [],
      batches: [],
      prescriptionRequired: false,
      active: true,
      isDemo: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const patient = await (async () => {
      const phone = `+9199${String(10_000_000 + ++seq).slice(-8)}`;
      await http()
        .post('/api/v1/auth/otp/request')
        .set('X-Forwarded-For', nextIp())
        .send({ phone })
        .expect(200);
      const r = await http()
        .post('/api/v1/auth/otp/verify')
        .set('X-Forwarded-For', nextIp())
        .set('X-Doqto-Client', 'mobile')
        .send({ phone, code: DEMO_CODE })
        .expect(200);
      return `Bearer ${r.body.accessToken as string}`;
    })();
    await http()
      .post('/api/v1/me/pharmacy-cart/items')
      .set('Authorization', patient)
      .send({ productId: id.toHexString() })
      .expect(201);
    await http()
      .post(hideUrl(id.toHexString()))
      .set('Cookie', adminJar)
      .send({ reason: 'Sold without permission' })
      .expect(200);
    const cart = await http()
      .get('/api/v1/me/pharmacy-cart')
      .set('Authorization', patient)
      .expect(200);
    expect(cart.body.lines[0]).toMatchObject({ issue: 'unavailable' });
    expect(cart.body.canCheckout).toBe(false);
    await http()
      .post('/api/v1/me/pharmacy-cart/items')
      .set('Authorization', patient)
      .send({ productId: id.toHexString() })
      .expect(404);
  });
});
