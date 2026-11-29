import {
  PHARMACY_IMAGE_MAX_BYTES,
  PHARMACY_PRODUCT_IMAGES_MAX,
  type Workspace,
} from '@doqto/shared';
import { Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import type { UploadedBlob } from '../common/http/upload';
import type { WorkspacesService } from '../console-auth/workspaces.service';
import { ProviderInputError } from '../integrations';
import { PharmacyProductsService } from './pharmacy-products.service';
import { isRestrictedDrug, RESTRICTED_DRUG_MESSAGE } from './restricted-drugs';

const unitId = new Types.ObjectId().toHexString();
const accountId = new Types.ObjectId().toHexString();

interface Row {
  _id: Types.ObjectId;
  unitId: Types.ObjectId;
  categoryId?: Types.ObjectId;
  sku?: string;
  name: string;
  brand?: string;
  generic?: string;
  form: string;
  images: string[];
  mrpPaise: number;
  pricePaise: number;
  gstPercent: number;
  prescriptionRequired: boolean;
  stock: number;
  lowStockAt: number;
  batches: never[];
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  [k: string]: unknown;
}

const validBody = (extra: Record<string, unknown> = {}) => ({
  name: 'Vitamin C 500',
  form: 'tablet',
  mrpPaise: 20000,
  pricePaise: 18000,
  ...extra,
});

function setup(opts: { ws?: Partial<Workspace>; member?: boolean; storageFails?: boolean } = {}) {
  const rows: Row[] = [];
  const movements: Record<string, unknown>[] = [];
  const ownCategory = new Types.ObjectId();
  const otherCategory = new Types.ObjectId();
  const q = <T>(v: T) => ({ exec: () => Promise.resolve(v) });
  const products = {
    create: (d: Partial<Row>) => {
      if (d.sku && rows.some((r) => r.sku === d.sku)) {
        return Promise.reject(Object.assign(new Error('dup'), { code: 11000 }));
      }
      const row = {
        images: [],
        batches: [],
        createdAt: new Date('2026-11-26T10:00:00Z'),
        updatedAt: new Date('2026-11-26T10:00:00Z'),
        ...d,
        _id: new Types.ObjectId(),
      } as Row;
      rows.push(row);
      return Promise.resolve(row);
    },
    findOne: (f: { _id: Types.ObjectId }) => q(rows.find((r) => r._id.equals(f._id)) ?? null),
    findOneAndUpdate: (
      f: { _id: Types.ObjectId; [k: string]: unknown },
      u: {
        $set?: Record<string, unknown>;
        $unset?: Record<string, ''>;
        $push?: { images: string };
      },
    ) => {
      const row = rows.find((r) => r._id.equals(f._id));
      if (!row) return q(null);
      const roomKey = `images.${PHARMACY_PRODUCT_IMAGES_MAX - 1}`;
      if (roomKey in f && row.images.length >= PHARMACY_PRODUCT_IMAGES_MAX) return q(null);
      Object.assign(row, u.$set);
      for (const k of Object.keys(u.$unset ?? {})) delete row[k];
      if (u.$push) row.images.push(u.$push.images);
      return q(row);
    },
    updateOne: (f: { _id: Types.ObjectId }, u: { $set: Record<string, unknown> }) => {
      Object.assign(rows.find((r) => r._id.equals(f._id)) ?? {}, u.$set);
      return q({});
    },
    deleteOne: (f: { _id: Types.ObjectId }) => {
      const i = rows.findIndex((r) => r._id.equals(f._id));
      if (i >= 0) rows.splice(i, 1);
      return q({});
    },
  };
  const categories = {
    findOne: (f: { _id: Types.ObjectId }) =>
      q(f._id.equals(ownCategory) ? { _id: ownCategory, name: 'Vitamins' } : null),
    find: () => q([{ _id: ownCategory, name: 'Vitamins' }]),
  };
  const movementModel = {
    create: (d: Record<string, unknown>) => {
      movements.push(d);
      return Promise.resolve(d);
    },
  };
  const storage = {
    putPublic: () =>
      opts.storageFails
        ? Promise.reject(new ProviderInputError('bad bytes'))
        : Promise.resolve({
            key: 'k',
            size: 1,
            contentType: 'image/png',
            url: 'https://img/x.png',
          }),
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
  const service = new PharmacyProductsService(
    products as never,
    categories as never,
    movementModel as never,
    storage as never,
    workspaces,
  );
  return { service, rows, movements, ownCategory, otherCategory };
}

const png = (size = 100, mimetype = 'image/png'): UploadedBlob => ({
  buffer: Buffer.alloc(size, 1),
  mimetype,
  size,
  originalname: 'a.png',
});

describe('PharmacyProductsService', () => {
  it('refuses a non-member with 403 on every route', async () => {
    const { service } = setup({ member: false });
    const id = new Types.ObjectId().toHexString();
    const calls = [
      service.list(accountId, unitId, {}),
      service.create(accountId, unitId, validBody()),
      service.get(accountId, unitId, id),
      service.update(accountId, unitId, id, { active: false }),
      service.hide(accountId, unitId, id),
      service.addImage(accountId, unitId, id, png()),
      service.removeImage(accountId, unitId, id, '0'),
    ];
    for (const c of calls) await expect(c).rejects.toMatchObject({ status: 403 });
  });

  it('lets staff read but not change', async () => {
    const { service } = setup({ ws: { role: 'staff' } });
    await expect(service.create(accountId, unitId, validBody())).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      service.hide(accountId, unitId, new Types.ObjectId().toHexString()),
    ).rejects.toMatchObject({
      status: 403,
    });
  });

  describe('price', () => {
    it('refuses a price above the MRP on create', async () => {
      const { service } = setup();
      await expect(
        service.create(accountId, unitId, validBody({ pricePaise: 25000 })),
      ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    });

    it('checks a lone price against the stored MRP, and a lone MRP against the stored price', async () => {
      const { service } = setup();
      const p = await service.create(accountId, unitId, validBody());
      await expect(
        service.update(accountId, unitId, p.id, { pricePaise: 20001 }),
      ).rejects.toMatchObject({
        status: 400,
      });
      await expect(
        service.update(accountId, unitId, p.id, { mrpPaise: 17999 }),
      ).rejects.toMatchObject({
        status: 400,
      });
      const ok = await service.update(accountId, unitId, p.id, { pricePaise: 20000 });
      expect(ok.pricePaise).toBe(20000);
    });
  });

  describe('category', () => {
    it("accepts the shop's own category and shows its name", async () => {
      const { service, ownCategory } = setup();
      const p = await service.create(
        accountId,
        unitId,
        validBody({ categoryId: ownCategory.toHexString() }),
      );
      expect(p).toMatchObject({ categoryId: ownCategory.toHexString(), categoryName: 'Vitamins' });
    });

    it('refuses a category of another shop, on create and on update', async () => {
      const { service, otherCategory } = setup();
      await expect(
        service.create(accountId, unitId, validBody({ categoryId: otherCategory.toHexString() })),
      ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      const p = await service.create(accountId, unitId, validBody());
      await expect(
        service.update(accountId, unitId, p.id, { categoryId: otherCategory.toHexString() }),
      ).rejects.toMatchObject({ status: 400 });
    });

    it('clears the category with null', async () => {
      const { service, ownCategory } = setup();
      const p = await service.create(
        accountId,
        unitId,
        validBody({ categoryId: ownCategory.toHexString() }),
      );
      const cleared = await service.update(accountId, unitId, p.id, { categoryId: null });
      expect(cleared.categoryId).toBeNull();
    });
  });

  describe('SKU', () => {
    it('is unique in the shop', async () => {
      const { service } = setup();
      await service.create(accountId, unitId, validBody({ sku: 'VC-1' }));
      await expect(
        service.create(accountId, unitId, validBody({ sku: 'VC-1' })),
      ).rejects.toMatchObject({
        status: 409,
        code: 'CONFLICT',
      });
    });
  });

  describe('restricted drugs', () => {
    it('matches names, brands and generics, in any case, and does not name the drug', () => {
      expect(isRestrictedDrug({ name: 'Tramadol 50 mg' })).toBe(true);
      expect(isRestrictedDrug({ name: 'TRAMADOL' })).toBe(true);
      expect(isRestrictedDrug({ name: 'Paracetamol + Tramadol' })).toBe(true);
      expect(isRestrictedDrug({ name: 'Metformin500' })).toBe(true);
      expect(isRestrictedDrug({ name: 'Calpol', generic: 'Amoxicillin' })).toBe(true);
      expect(isRestrictedDrug({ name: 'Cough syrup', brand: 'Codeine Plus' })).toBe(true);
      expect(isRestrictedDrug({ name: 'Vitamin C 500' })).toBe(false);
      expect(isRestrictedDrug({ name: 'Paracetamol 500', generic: null })).toBe(false);
      expect(isRestrictedDrug({ name: 'Insulinoma guide book' })).toBe(false);
      expect(RESTRICTED_DRUG_MESSAGE).not.toMatch(/tramadol|amoxicillin/i);
    });

    it('rejects create and update with a clear VALIDATION_FAILED message', async () => {
      const { service } = setup();
      const rejected = { status: 400, code: 'VALIDATION_FAILED' };
      await expect(
        service.create(accountId, unitId, validBody({ name: 'alprazolam 0.5' })),
      ).rejects.toMatchObject(rejected);
      await expect(
        service.create(accountId, unitId, validBody({ generic: 'Zolpidem' })),
      ).rejects.toMatchObject(rejected);
      await expect(
        service.create(accountId, unitId, validBody({ brand: 'MORPHINE' })),
      ).rejects.toMatchObject(rejected);
      const p = await service.create(accountId, unitId, validBody());
      await expect(
        service.update(accountId, unitId, p.id, { name: 'Diazepam' }),
      ).rejects.toMatchObject(rejected);
      await expect(
        service.update(accountId, unitId, p.id, { generic: 'Ketamine' }),
      ).rejects.toMatchObject(rejected);
      const err: unknown = await service
        .create(accountId, unitId, validBody({ name: 'Tramadol' }))
        .catch((e: unknown) => e);
      expect(JSON.stringify((err as AppException).getResponse())).toContain('prescription-only');
      expect(JSON.stringify((err as AppException).getResponse())).not.toMatch(/tramadol/i);
    });

    it('keeps the stored brand and generic in mind when only the name changes', async () => {
      const { service, rows } = setup();
      const p = await service.create(accountId, unitId, validBody({ name: 'Plain tonic' }));
      const row = rows.find((r) => r._id.toHexString() === p.id);
      if (row) row.generic = 'Clonazepam';
      await expect(
        service.update(accountId, unitId, p.id, { name: 'Other tonic' }),
      ).rejects.toMatchObject({
        status: 400,
      });
    });
  });

  describe('create', () => {
    it('stores prescriptionRequired and defaults, and writes an opening movement for the stock', async () => {
      const { service, movements } = setup();
      const p = await service.create(
        accountId,
        unitId,
        validBody({ prescriptionRequired: true, stock: 12 }),
      );
      expect(p).toMatchObject({
        prescriptionRequired: true,
        stock: 12,
        gstPercent: 12,
        active: true,
        outOfStock: false,
        lowStock: false,
      });
      expect(movements).toHaveLength(1);
      expect(movements[0]).toMatchObject({ delta: 12, stockAfter: 12, reason: 'received' });
    });

    it('writes no movement for an empty shelf and marks it out of stock', async () => {
      const { service, movements } = setup();
      const p = await service.create(accountId, unitId, validBody());
      expect(p.outOfStock).toBe(true);
      expect(movements).toHaveLength(0);
    });

    it('refuses unknown or invalid fields, and a stock sent on update', async () => {
      const { service } = setup();
      await expect(
        service.create(accountId, unitId, validBody({ isDemo: true })),
      ).rejects.toMatchObject({
        status: 400,
      });
      const p = await service.create(accountId, unitId, validBody());
      await expect(service.update(accountId, unitId, p.id, { stock: 5 })).rejects.toMatchObject({
        status: 400,
      });
      await expect(service.update(accountId, unitId, p.id, {})).rejects.toMatchObject({
        status: 400,
      });
    });
  });

  it('hides a product instead of deleting it, and 404s on another id', async () => {
    const { service, rows } = setup();
    const p = await service.create(accountId, unitId, validBody());
    await service.hide(accountId, unitId, p.id);
    expect(rows[0]?.active).toBe(false);
    await expect(
      service.get(accountId, unitId, new Types.ObjectId().toHexString()),
    ).rejects.toMatchObject({ status: 404 });
    await expect(service.get(accountId, unitId, 'nope')).rejects.toMatchObject({ status: 404 });
  });

  describe('images', () => {
    it('adds pictures up to the limit, then refuses with CONFLICT', async () => {
      const { service } = setup();
      const p = await service.create(accountId, unitId, validBody());
      let last = p;
      for (let i = 0; i < PHARMACY_PRODUCT_IMAGES_MAX; i += 1) {
        last = await service.addImage(accountId, unitId, p.id, png());
      }
      expect(last.images).toHaveLength(PHARMACY_PRODUCT_IMAGES_MAX);
      await expect(service.addImage(accountId, unitId, p.id, png())).rejects.toMatchObject({
        status: 409,
        code: 'CONFLICT',
      });
    });

    it('refuses a wrong type, a file over the size, and bytes the storage rejects', async () => {
      const { service } = setup();
      const p = await service.create(accountId, unitId, validBody());
      await expect(
        service.addImage(accountId, unitId, p.id, png(100, 'application/pdf')),
      ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      await expect(
        service.addImage(accountId, unitId, p.id, png(PHARMACY_IMAGE_MAX_BYTES + 1)),
      ).rejects.toMatchObject({ status: 400 });
      const failing = setup({ storageFails: true });
      const q = await failing.service.create(accountId, unitId, validBody());
      await expect(failing.service.addImage(accountId, unitId, q.id, png())).rejects.toMatchObject({
        status: 400,
      });
    });

    it('removes a picture by position and 404s on a missing one', async () => {
      const { service } = setup();
      const p = await service.create(accountId, unitId, validBody());
      await service.addImage(accountId, unitId, p.id, png());
      await service.addImage(accountId, unitId, p.id, png());
      const after = await service.removeImage(accountId, unitId, p.id, '0');
      expect(after.images).toHaveLength(1);
      await expect(service.removeImage(accountId, unitId, p.id, '5')).rejects.toMatchObject({
        status: 404,
      });
      await expect(service.removeImage(accountId, unitId, p.id, 'x')).rejects.toMatchObject({
        status: 404,
      });
    });
  });
});
