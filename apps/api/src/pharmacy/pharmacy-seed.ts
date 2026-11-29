/**
 * Demo pharmacy (PH-11): one shop with the 8 default categories and 40 over-the-counter
 * products, all `isDemo: true`. Idempotent: running it again changes nothing. Data and rules
 * live here; the CLI is `src/scripts/seed-pharmacy.ts` (`pnpm seed:pharmacy`).
 */
import { PHARMACY_DEFAULT_CATEGORIES, type PharmacyProductForm } from '@doqto/shared';
import { Model, Types } from 'mongoose';
import { Organization, Unit } from '../console-auth/organization.schema';
import { assertSeedTarget } from '../scripts/demo-seed';
import { PharmacyCategory, PharmacyProduct, PharmacyShop, StockMovement } from './pharmacy.schema';

export const DEMO_PHARMACY = {
  orgName: 'Demo Pharmacy',
  name: 'Sharma Medical Store (demo)',
  slug: 'sharma-medical-store-demo',
  phone: '+919876500001',
  addressLine: '12 Main Road, Karol Bagh',
  area: 'Karol Bagh',
  city: 'Delhi',
  state: 'Delhi',
  pincode: '110005',
  coordinates: [77.19, 28.65] as [number, number],
  gstNumber: '07ABCDE1234F1Z5',
  licenceNumber: 'DL-DEMO-0001',
  pincodes: ['110005', '110006', '110007', '110008'],
};

type Gst = 0 | 5 | 12 | 18;

export interface SeedProduct {
  sku: string;
  name: string;
  brand: string;
  generic: string;
  strength: string;
  form: PharmacyProductForm;
  packSize: string;
  /** Index into `PHARMACY_DEFAULT_CATEGORIES`. */
  category: number;
  mrpPaise: number;
  pricePaise: number;
  gstPercent: Gst;
  stock: number;
}

// name, brand, generic, strength, form, packSize, mrp (rupees), price (rupees), gst
type Row = [string, string, string, string, PharmacyProductForm, string, number, number, Gst];

// One list per default category, in the same order as `PHARMACY_DEFAULT_CATEGORIES`.
const ROWS: readonly (readonly Row[])[] = [
  [
    ['Paracetamol 500', 'Calpol', 'Paracetamol', '500 mg', 'tablet', 'Strip of 15', 30, 28, 12],
    ['Ibuprofen 400', 'Brufen', 'Ibuprofen', '400 mg', 'tablet', 'Strip of 15', 40, 36, 12],
    ['Pain relief gel', 'Volini', 'Diclofenac', '1%', 'gel', 'Tube of 30 g', 135, 120, 12],
    ['Pain relief spray', 'Moov', 'Menthol', '', 'ointment', 'Can of 80 g', 180, 165, 12],
    ['Muscle balm', 'Amrutanjan', 'Menthol', '', 'ointment', 'Jar of 25 g', 55, 52, 12],
  ],
  [
    ['Cough syrup', 'Benadryl', 'Diphenhydramine', '', 'syrup', 'Bottle of 100 ml', 125, 112, 12],
    ['Honey cough syrup', 'Dabur Honitus', 'Herbal', '', 'syrup', 'Bottle of 100 ml', 98, 90, 12],
    ['Cetirizine 10', 'Cetzine', 'Cetirizine', '10 mg', 'tablet', 'Strip of 10', 32, 30, 12],
    ['Throat lozenges', 'Strepsils', 'Amylmetacresol', '', 'tablet', 'Strip of 8', 45, 42, 12],
    ['Nasal drops', 'Otrivin', 'Xylometazoline', '0.1%', 'drops', 'Bottle of 10 ml', 90, 84, 12],
  ],
  [
    ['Vitamin C 500', 'Limcee', 'Ascorbic acid', '500 mg', 'tablet', 'Strip of 15', 25, 23, 12],
    [
      'Vitamin D3 60K',
      'Calcirol',
      'Cholecalciferol',
      '60000 IU',
      'capsule',
      'Strip of 4',
      120,
      110,
      12,
    ],
    ['Multivitamin', 'Revital H', 'Multivitamin', '', 'capsule', 'Bottle of 30', 320, 295, 18],
    ['Iron and folic acid', 'Autrin', 'Iron', '', 'capsule', 'Strip of 10', 78, 72, 12],
    [
      'Calcium 500',
      'Shelcal',
      'Calcium carbonate',
      '500 mg',
      'tablet',
      'Strip of 15',
      130,
      120,
      12,
    ],
  ],
  [
    ['Glucometer strips', 'Accu-Chek', '', '', 'device', 'Box of 50', 950, 880, 12],
    ['Glucometer', 'OneTouch Select', '', '', 'device', 'Single kit', 1100, 999, 12],
    ['Lancets', 'Dr Morepen', '', '', 'device', 'Box of 100', 150, 135, 12],
    [
      'Sugar-free sweetener',
      'Sugar Free Gold',
      'Aspartame',
      '',
      'tablet',
      'Bottle of 100',
      130,
      122,
      18,
    ],
    [
      'ORS powder',
      'Electral',
      'Oral rehydration salts',
      '',
      'powder',
      'Sachet of 21.8 g',
      22,
      21,
      5,
    ],
  ],
  [
    ['Baby diaper pants M', 'Pampers', '', '', 'other', 'Pack of 20', 399, 360, 12],
    ['Baby powder', 'Johnsons', 'Talc', '', 'powder', 'Bottle of 200 g', 175, 160, 18],
    ['Baby lotion', 'Himalaya', '', '', 'cream', 'Bottle of 200 ml', 190, 175, 18],
    ['Gripe water', 'Woodwards', 'Herbal', '', 'syrup', 'Bottle of 130 ml', 75, 70, 12],
    ['Baby wipes', 'Sebamed', '', '', 'other', 'Pack of 72', 349, 320, 18],
  ],
  [
    ['Hand sanitiser', 'Dettol', 'Alcohol', '', 'gel', 'Bottle of 200 ml', 110, 99, 18],
    ['Antiseptic liquid', 'Savlon', 'Chlorhexidine', '', 'drops', 'Bottle of 100 ml', 75, 70, 12],
    ['Toothpaste', 'Sensodyne', 'Potassium nitrate', '', 'cream', 'Tube of 100 g', 215, 198, 18],
    ['Moisturising cream', 'Nivea', '', '', 'cream', 'Jar of 100 ml', 199, 180, 18],
    ['Sunscreen SPF 50', 'Lotus', '', '', 'cream', 'Tube of 50 g', 450, 410, 18],
  ],
  [
    ['Digital thermometer', 'Omron', '', '', 'device', 'Single', 250, 225, 12],
    ['BP monitor', 'Omron HEM-7120', '', '', 'device', 'Single', 1950, 1790, 12],
    ['Pulse oximeter', 'Dr Trust', '', '', 'device', 'Single', 1499, 1299, 12],
    ['Steam vaporiser', 'Easycare', '', '', 'device', 'Single', 499, 449, 18],
    ['Crepe bandage', 'Tynor', '', '', 'device', 'Roll of 6 cm', 85, 78, 12],
  ],
  [
    ['Chyawanprash', 'Dabur', 'Herbal', '', 'other', 'Jar of 500 g', 245, 225, 5],
    ['Ashwagandha', 'Himalaya', 'Ashwagandha', '250 mg', 'tablet', 'Bottle of 60', 210, 192, 12],
    ['Triphala', 'Patanjali', 'Herbal', '', 'tablet', 'Bottle of 60', 95, 88, 12],
    ['Tulsi drops', 'Organic India', 'Tulsi', '', 'drops', 'Bottle of 30 ml', 185, 170, 12],
    ['Aloe vera juice', 'Patanjali', 'Aloe vera', '', 'syrup', 'Bottle of 1 L', 220, 199, 12],
  ],
];

export const SEED_PRODUCTS: readonly SeedProduct[] = ROWS.flatMap((rows, category) =>
  rows.map(([name, brand, generic, strength, form, packSize, mrp, price, gst], i): SeedProduct => ({
    sku: `DEMO-${String(category + 1)}${String(i + 1).padStart(2, '0')}`,
    name,
    brand,
    generic,
    strength,
    form,
    packSize,
    category,
    mrpPaise: mrp * 100,
    pricePaise: price * 100,
    gstPercent: gst,
    // A spread of in-stock, low and (one) out-of-stock items so the console badges show.
    stock: category === 7 && i === 4 ? 0 : i === 3 ? 4 : 20 + category * 5 + i,
  })),
);

export interface PharmacySeedModels {
  organizations: Model<Organization>;
  units: Model<Unit>;
  shops: Model<PharmacyShop>;
  categories: Model<PharmacyCategory>;
  products: Model<PharmacyProduct>;
  movements: Model<StockMovement>;
}

export const slugify = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Seeds into the pharmacy unit `unitId` when given, else into a placeholder demo unit. */
export async function seedPharmacy(
  m: PharmacySeedModels,
  options: { mode: string | undefined; unitId?: string },
): Promise<{ unitId: string; categories: number; products: number }> {
  assertSeedTarget({ mode: options.mode, dbName: m.units.db.name });
  let unit: { _id: Types.ObjectId } | null;
  if (options.unitId) {
    unit = await m.units.findOne({ _id: options.unitId, kind: 'pharmacy' }).lean().exec();
    if (!unit) throw new Error(`No pharmacy unit with id ${options.unitId}`);
  } else {
    // The owner is a fixed placeholder id: this demo pharmacy has no console login.
    const ownerAccountId = new Types.ObjectId('0000000000000000000000d1');
    const org = await m.organizations
      .findOneAndUpdate(
        { ownerAccountId, name: DEMO_PHARMACY.orgName },
        { $setOnInsert: { ownerAccountId, name: DEMO_PHARMACY.orgName } },
        { upsert: true, new: true },
      )
      .exec();
    unit = await m.units
      .findOneAndUpdate(
        { organizationId: org._id, kind: 'pharmacy' },
        {
          $setOnInsert: {
            organizationId: org._id,
            kind: 'pharmacy',
            name: DEMO_PHARMACY.name,
            status: 'verified',
            profile: {},
          },
        },
        { upsert: true, new: true },
      )
      .exec();
  }
  const unitId = unit._id;

  await m.shops
    .updateOne(
      { unitId },
      {
        $setOnInsert: {
          unitId,
          slug: DEMO_PHARMACY.slug,
          name: DEMO_PHARMACY.name,
          phone: DEMO_PHARMACY.phone,
          addressLine: DEMO_PHARMACY.addressLine,
          area: DEMO_PHARMACY.area,
          city: DEMO_PHARMACY.city,
          state: DEMO_PHARMACY.state,
          pincode: DEMO_PHARMACY.pincode,
          location: { type: 'Point', coordinates: DEMO_PHARMACY.coordinates },
          gstNumber: DEMO_PHARMACY.gstNumber,
          licence: { number: DEMO_PHARMACY.licenceNumber, documentUrl: null },
          hours: [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '09:00', end: '21:00' })),
          delivery: {
            enabled: true,
            area: { type: 'pincodes', pincodes: [...DEMO_PHARMACY.pincodes] },
            feePaise: 3000,
            freeAbovePaise: 50000,
            minOrderPaise: 10000,
            etaMinutes: 60,
            cutoffTime: '20:00',
          },
          pickupEnabled: true,
          // Owner decisions: cash on delivery is on (Doqto staff collect the cash) and the
          // default commission is 0 percent (admin sets a per-shop percentage later).
          codEnabled: true,
          commissionPercent: 0,
          isOpen: true,
          isListed: true,
          isDemo: true,
        },
      },
      { upsert: true },
    )
    .exec();

  const categoryIds: Types.ObjectId[] = [];
  for (const [order, name] of PHARMACY_DEFAULT_CATEGORIES.entries()) {
    const slug = slugify(name);
    const c = await m.categories
      .findOneAndUpdate(
        { unitId, slug },
        { $setOnInsert: { unitId, slug, name, order, active: true } },
        { upsert: true, new: true },
      )
      .exec();
    categoryIds.push(c._id);
  }

  for (const p of SEED_PRODUCTS) {
    if (await m.products.exists({ unitId, sku: p.sku })) continue;
    const doc = await m.products.create({
      unitId,
      categoryId: categoryIds[p.category],
      sku: p.sku,
      name: p.name,
      ...(p.brand ? { brand: p.brand } : {}),
      ...(p.generic ? { generic: p.generic } : {}),
      ...(p.strength ? { strength: p.strength } : {}),
      form: p.form,
      packSize: p.packSize,
      mrpPaise: p.mrpPaise,
      pricePaise: p.pricePaise,
      gstPercent: p.gstPercent,
      prescriptionRequired: false,
      stock: p.stock,
      lowStockAt: 5,
      active: true,
      isDemo: true,
    });
    if (p.stock > 0) {
      await m.movements.create({
        productId: doc._id,
        unitId,
        delta: p.stock,
        stockAfter: p.stock,
        reason: 'received',
        note: 'Opening stock (demo seed)',
      });
    }
  }
  return {
    unitId: String(unitId),
    categories: categoryIds.length,
    products: await m.products.countDocuments({ unitId }),
  };
}
