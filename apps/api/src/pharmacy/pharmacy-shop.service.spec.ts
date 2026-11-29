import type { PutPharmacyShopRequest, Workspace } from '@doqto/shared';
import { Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import type { WorkspacesService } from '../console-auth/workspaces.service';
import { PharmacyShopService } from './pharmacy-shop.service';

const unitId = new Types.ObjectId().toHexString();

const stored = () => ({
  _id: new Types.ObjectId(),
  unitId: new Types.ObjectId(unitId),
  slug: 'demo',
  name: 'Demo Pharmacy',
  logoUrl: null,
  phone: '+919876543210',
  about: null,
  addressLine: '12 Market Road',
  area: null,
  city: 'Lucknow',
  state: 'Uttar Pradesh',
  pincode: '226001',
  location: undefined,
  gstNumber: null,
  licence: { number: 'UP/1', documentUrl: null },
  hours: [{ day: 1, start: '09:00', end: '21:00' }],
  delivery: {
    enabled: true,
    area: { type: 'pincodes', pincodes: ['226001'] },
    feePaise: 3000,
    freeAbovePaise: null,
    minOrderPaise: 0,
    etaMinutes: 60,
    cutoffTime: null,
  },
  pickupEnabled: true,
  codEnabled: false,
  isOpen: false,
  commissionPercent: 5,
  isListed: true,
  isDemo: true,
  updatedAt: new Date('2026-11-26T10:00:00Z'),
});

const validBody = (): PutPharmacyShopRequest => ({
  name: 'New Name',
  logoUrl: null,
  phone: '+919876543210',
  about: null,
  addressLine: '12 Market Road',
  area: null,
  city: 'Lucknow',
  state: 'Uttar Pradesh',
  pincode: '226001',
  location: null,
  gstNumber: null,
  hours: [{ day: 1, start: '09:00', end: '21:00' }],
  delivery: {
    enabled: true,
    area: { type: 'pincodes', pincodes: ['226001'] },
    feePaise: 2000,
    freeAbovePaise: null,
    minOrderPaise: 0,
    etaMinutes: 45,
    cutoffTime: null,
  },
  pickupEnabled: true,
  codEnabled: true,
});

function setup(opts: { ws?: Partial<Workspace>; member?: boolean; shop?: boolean } = {}) {
  const calls: unknown[][] = [];
  const doc = opts.shop === false ? null : stored();
  const query = (v: unknown) => ({ exec: () => Promise.resolve(v) });
  const shops = {
    findOne: () => query(doc),
    findOneAndUpdate: (...args: unknown[]) => {
      calls.push(args);
      const update = args[1] as { $set: Record<string, unknown> };
      return query(doc && { ...doc, ...update.$set });
    },
  };
  const workspaces = {
    open: () =>
      opts.member === false
        ? Promise.reject(AppException.notFound('Service not found'))
        : Promise.resolve({
            id: unitId,
            kind: 'pharmacy',
            status: 'verified',
            role: 'owner',
            permissions: [],
            ...opts.ws,
          }),
  } as unknown as WorkspacesService;
  const service = new PharmacyShopService(shops as never, workspaces, {
    updateOne: () => ({ exec: async () => ({}) }),
  } as never);
  return { service, calls };
}

describe('PharmacyShopService', () => {
  it('reads the shop without isListed or isDemo', async () => {
    const shop = await setup().service.get('acc', unitId);
    expect(shop.name).toBe('Demo Pharmacy');
    expect(shop.updatedAt).toBe('2026-11-26T10:00:00.000Z');
    expect(shop).not.toHaveProperty('isListed');
    expect(shop).not.toHaveProperty('isDemo');
  });

  it('refuses a non-member with 403', async () => {
    const { service } = setup({ member: false });
    await expect(service.get('acc', unitId)).rejects.toMatchObject({ status: 403 });
    await expect(service.put('acc', unitId, validBody())).rejects.toMatchObject({ status: 403 });
    await expect(service.setOpen('acc', unitId, { isOpen: true })).rejects.toMatchObject({
      status: 403,
    });
  });

  it('refuses a service that is not approved, and a lab', async () => {
    await expect(
      setup({ ws: { status: 'pending' } }).service.get('acc', unitId),
    ).rejects.toMatchObject({ status: 403 });
    await expect(setup({ ws: { kind: 'lab' } }).service.get('acc', unitId)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('lets staff read, and change only what their permissions cover', async () => {
    const none = { ws: { role: 'staff' as const, permissions: [] } };
    await expect(setup(none).service.get('acc', unitId)).resolves.toBeDefined();
    await expect(setup(none).service.put('acc', unitId, validBody())).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      setup(none).service.setOpen('acc', unitId, { isOpen: true }),
    ).rejects.toMatchObject({ status: 403 });
    const open = { ws: { role: 'staff' as const, permissions: ['products'] } };
    await expect(
      setup(open).service.setOpen('acc', unitId, { isOpen: true }),
    ).resolves.toBeDefined();
  });

  it('checks each half of the shop: profile needs shopProfile, settings need shopSettings', async () => {
    const profileOnly = { ws: { role: 'staff' as const, permissions: ['shopProfile'] } };
    const settingsOnly = { ws: { role: 'staff' as const, permissions: ['shopSettings'] } };
    const same = {
      ...validBody(),
      name: 'Demo Pharmacy',
      delivery: stored().delivery,
      pickupEnabled: true,
      codEnabled: false,
    };
    const renamed = { ...same, name: 'New Name' };
    const cheaper = { ...same, delivery: { ...same.delivery, etaMinutes: 10 } };
    // Unchanged parts pass; changing the other half is refused.
    await expect(setup(profileOnly).service.put('acc', unitId, renamed)).resolves.toMatchObject({
      name: 'New Name',
    });
    await expect(setup(profileOnly).service.put('acc', unitId, cheaper)).rejects.toMatchObject({
      status: 403,
    });
    await expect(setup(settingsOnly).service.put('acc', unitId, cheaper)).resolves.toBeDefined();
    await expect(setup(settingsOnly).service.put('acc', unitId, renamed)).rejects.toMatchObject({
      status: 403,
    });
    const both = { ws: { role: 'staff' as const, permissions: ['shopProfile', 'shopSettings'] } };
    await expect(
      setup(both).service.put('acc', unitId, { ...renamed, ...cheaper, name: 'X Y' }),
    ).resolves.toBeDefined();
  });

  it('is 404 when the unit has no published shop', async () => {
    const { service } = setup({ shop: false });
    await expect(service.get('acc', unitId)).rejects.toMatchObject({ status: 404 });
    await expect(service.put('acc', unitId, validBody())).rejects.toMatchObject({ status: 404 });
    await expect(service.setOpen('acc', unitId, { isOpen: true })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('saves a valid profile and returns it', async () => {
    const { service, calls } = setup();
    const saved = await service.put('acc', unitId, validBody());
    expect(saved.name).toBe('New Name');
    // PH-100: the fee is set by Doqto by distance; the sent 2000 is ignored, the stored 3000 stays.
    expect(saved.delivery.feePaise).toBe(3000);
    const update = calls[0]![1] as { $set: { delivery: { feePaise: number } } };
    expect(update.$set.delivery.feePaise).toBe(3000);
    expect(calls).toHaveLength(1);
  });

  it('refuses invalid bodies with VALIDATION_FAILED and saves nothing', async () => {
    const { service, calls } = setup();
    const bad: unknown[] = [
      { ...validBody(), phone: '12345' },
      {
        ...validBody(),
        pickupEnabled: false,
        delivery: { ...validBody().delivery, enabled: false },
      },
      {
        ...validBody(),
        delivery: { ...validBody().delivery, area: { type: 'radius', radiusKm: 5 } },
      },
      {
        ...validBody(),
        hours: [
          { day: 1, start: '09:00', end: '13:00' },
          { day: 1, start: '12:00', end: '18:00' },
        ],
      },
      { ...validBody(), isOpen: true },
    ];
    for (const body of bad) {
      await expect(service.put('acc', unitId, body)).rejects.toMatchObject({
        status: 400,
        code: 'VALIDATION_FAILED',
      });
    }
    expect(calls).toHaveLength(0);
  });

  it('toggles open and closed, and rejects other bodies', async () => {
    const { service, calls } = setup();
    expect((await service.setOpen('acc', unitId, { isOpen: true })).isOpen).toBe(true);
    expect((calls[0]?.[1] as { $set: { isOpen: boolean } }).$set).toEqual({ isOpen: true });
    await expect(service.setOpen('acc', unitId, { isOpen: 'yes' })).rejects.toMatchObject({
      status: 400,
    });
    await expect(service.setOpen('acc', unitId, { isOpen: true, name: 'x' })).rejects.toMatchObject(
      {
        status: 400,
      },
    );
  });
});
