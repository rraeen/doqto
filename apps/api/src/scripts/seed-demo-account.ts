/**
 * One demo account that shows every part of Doqto: patient app, doctor, clinic, lab, pharmacy and
 * admin consoles, with the data behind them. Everything goes through the real services (applications
 * are approved with the platform review service, so slugs, listings, shops and default categories
 * are made exactly as in production). Idempotent: running it twice changes nothing. Refuses unless
 * PROVIDER_MODE is demo and the database name starts with `doqto_demo` (same guard as the other
 * seeds). Sign in: patient app phone below with the demo OTP 123456; consoles with the email below
 * and the password below. See docs/demo/demo-account.md.
 *
 *   pnpm --filter @doqto/api seed:demo-account
 */
import './script-env';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AppModule } from '../app.module';
import { Appointment } from '../appointments/appointment.schema';
import { AppConfig } from '../config/app-config.service';
import { validateEnv } from '../config/env';
import { Account } from '../console-auth/account.schema';
import { AffiliationDoc as Affiliation } from '../console-auth/affiliation.schema';
import { AffiliationsService } from '../console-auth/affiliations.service';
import { Organization, Unit } from '../console-auth/organization.schema';
import { PasswordService } from '../console-auth/password.service';
import { PlatformApplicationsService } from '../console-auth/platform-applications.service';
import { UnitScheduleService } from '../console-auth/unit-schedule.service';
import { WorkspacesService } from '../console-auth/workspaces.service';
import { Doctor } from '../doctors/doctor.schema';
import { Facility } from '../facilities/facility.schema';
import { ConsoleLabService } from '../labs/console-lab.service';
import { LabCategory, LabTest } from '../labs/lab.schema';
import { PharmacyAddressesService } from '../pharmacy/pharmacy-addresses.service';
import { PharmacyAdminOrdersService } from '../pharmacy/pharmacy-admin-orders.service';
import { PharmacyCartService } from '../pharmacy/pharmacy-cart.service';
import { PharmacyDeliveryFeeService } from '../pharmacy/pharmacy-delivery-fee.service';
import { PharmacyInvoicesService } from '../pharmacy/pharmacy-invoices.service';
import { PharmacyLedgerService } from '../pharmacy/pharmacy-ledger.service';
import { PharmacyOrder } from '../pharmacy/pharmacy-order.schema';
import { PharmacyOrdersService } from '../pharmacy/pharmacy-orders.service';
import { seedPharmacy } from '../pharmacy/pharmacy-seed';
import { PharmacyShopOrdersService } from '../pharmacy/pharmacy-shop-orders.service';
import { PharmacyShopService } from '../pharmacy/pharmacy-shop.service';
import {
  PharmacyCategory,
  PharmacyProduct,
  PharmacyShop,
  StockMovement,
} from '../pharmacy/pharmacy.schema';
import { User } from '../users/user.schema';
import { assertSeedTarget, SEED } from './demo-seed';

export const DEMO_ACCOUNT = {
  name: 'Dr. Arjun Mehta',
  phone: '+919000000001',
  email: 'arjun.mehta@doqto.test',
  password: 'DemoArjun2026',
  orgName: 'Arjun Mehta Care',
} as const;

const CITY = 'Bareilly';
const PIN: [number, number] = [79.4304, 28.367]; // lng, lat
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

// name, category, price (paise), sample, turnaround hours, home collection
const LAB_TESTS: [string, string, number, string, number, boolean][] = [
  ['Complete Blood Count (CBC)', 'Blood tests', 30000, 'Blood', 12, true],
  ['Blood Sugar Fasting', 'Blood tests', 10000, 'Blood', 6, true],
  ['HbA1c', 'Blood tests', 45000, 'Blood', 12, true],
  ['Lipid Profile', 'Heart and kidney', 60000, 'Blood', 24, true],
  ['Kidney Function Test', 'Heart and kidney', 70000, 'Blood', 24, false],
  ['Liver Function Test', 'Heart and kidney', 75000, 'Blood', 24, false],
  ['Thyroid Profile (T3, T4, TSH)', 'Thyroid and vitamins', 50000, 'Blood', 24, true],
  ['Vitamin D (25-OH)', 'Thyroid and vitamins', 95000, 'Blood', 48, true],
  ['Vitamin B12', 'Thyroid and vitamins', 80000, 'Blood', 48, true],
  ['Urine Routine', 'Urine and stool', 15000, 'Urine', 6, false],
];

type Kind = 'doctor' | 'facility' | 'lab' | 'pharmacy';

async function main(): Promise<void> {
  const env = validateEnv(process.env);
  assertSeedTarget({ mode: env.PROVIDER_MODE, dbName: env.MONGODB_DB_NAME, uri: env.MONGODB_URI });
  const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true });
  try {
    const get = <T>(t: abstract new (...a: never[]) => T): T => app.get(t, { strict: false });
    const model = <T>(c: { name: string }): Model<T> => app.get(getModelToken(c.name));
    const dbName = app.get(AppConfig).get('MONGODB_DB_NAME');
    assertSeedTarget({ mode: env.PROVIDER_MODE, dbName });
    const accounts = model<Account>(Account);
    const users = model<User>(User);
    const orgs = model<Organization>(Organization);
    const units = model<Unit>(Unit);
    const now = new Date();

    // ---- The console login and the patient-app login of the same person ----------------------
    let account = await accounts.findOne({ email: DEMO_ACCOUNT.email }).exec();
    if (!account) {
      account = await accounts.create({
        name: DEMO_ACCOUNT.name,
        email: DEMO_ACCOUNT.email,
        phone: DEMO_ACCOUNT.phone,
        passwordHash: await get(PasswordService).hash(DEMO_ACCOUNT.password),
        language: 'en',
        status: 'active',
        contactVerifiedAt: now,
        passwordChangedAt: now,
        platformRole: 'admin',
        mustChangePassword: false,
        failedLogins: 0,
      });
    }
    const accountId = account.id as string;
    const user = (await users
      .findOneAndUpdate(
        { phone: DEMO_ACCOUNT.phone },
        {
          $addToSet: { roles: { $each: ['patient', 'doctor', 'clinic_staff', 'admin'] } },
          $setOnInsert: {
            phone: DEMO_ACCOUNT.phone,
            name: DEMO_ACCOUNT.name,
            phoneVerifiedAt: now,
            language: 'en',
            whatsappOptIn: false,
            status: 'active',
          },
          $set: { isDemo: true },
        },
        { upsert: true, new: true },
      )
      .exec())!;
    const userId = user.id as string;

    // ---- Organization and the four services, approved like a real application ---------------
    const org =
      (await orgs.findOne({ ownerAccountId: account._id }).exec()) ??
      (await orgs.create({ name: DEMO_ACCOUNT.orgName, ownerAccountId: account._id }));
    const have = new Set((await units.find({ organizationId: org._id }).exec()).map((u) => u.kind));
    const apply: { kind: Kind; profile: Record<string, unknown> }[] = [];
    if (!have.has('doctor')) {
      apply.push({
        kind: 'doctor',
        profile: {
          displayName: DEMO_ACCOUNT.name,
          specialty: 'general_physician',
          qualifications: 'MBBS, MD (Medicine)',
          registrationNumber: 'UPMC-DEMO-10001',
          registrationCouncil: 'Uttar Pradesh Medical Council',
          registrationYear: 2008,
          experienceYears: 16,
          city: CITY,
          state: 'Uttar Pradesh',
          pincode: '243001',
          address: '14 Station Road, Civil Lines, Bareilly 243001',
          consultationFeeRupees: 500,
          languages: 'Hindi, English',
          about: 'General physician with 16 years of practice in Bareilly (demo profile).',
        },
      });
    }
    if (!have.has('facility')) {
      apply.push({
        kind: 'facility',
        profile: {
          facilityName: 'Arjun Mehta Clinic',
          facilityType: 'clinic',
          registrationNumber: 'UP-CEA-DEMO-2001',
          registrationAuthority: 'Chief Medical Officer, Bareilly',
          address: '14 Station Road, Civil Lines, Bareilly 243001',
          area: 'Civil Lines',
          city: CITY,
          state: 'Uttar Pradesh',
          pincode: '243001',
          phone: DEMO_ACCOUNT.phone,
          about: 'Family clinic with consultation, a lab counter and a medical store (demo).',
        },
      });
    }
    if (!have.has('lab')) {
      apply.push({
        kind: 'lab',
        profile: {
          labName: 'Arjun Diagnostics',
          ownerName: DEMO_ACCOUNT.name,
          city: CITY,
          address: '16 Station Road, Civil Lines, Bareilly 243001',
          registrationNumber: 'UP-LAB-DEMO-3001',
          nablAccredited: true,
          homeCollection: true,
          testsOffered: 'Blood, urine, thyroid, vitamins, sugar, lipid, kidney and liver tests.',
          turnaroundHours: 24,
        },
      });
    }
    if (!have.has('pharmacy')) {
      apply.push({
        kind: 'pharmacy',
        profile: {
          storeName: 'Arjun Medical Store',
          ownerName: DEMO_ACCOUNT.name,
          city: CITY,
          address: '18 Station Road, Civil Lines, Bareilly 243001',
          drugLicenceNumber: 'UP-DL-DEMO-4001',
          drugLicenceValidUntil: '2030-12-31',
          pharmacistName: 'Arjun Mehta',
          pharmacistRegistrationNumber: 'UPPC-DEMO-5001',
          gstNumber: '09ABCDE1234F1Z5',
          homeDelivery: true,
        },
      });
    }
    if (apply.length) await get(WorkspacesService).apply(accountId, apply);

    const reviewer = get(PlatformApplicationsService);
    for (const u of await units.find({ organizationId: org._id, status: 'pending' }).exec()) {
      await reviewer.decide({ id: accountId }, u.id as string, { decision: 'approve' });
    }
    const unit = async (kind: Kind) =>
      (await units.findOne({ organizationId: org._id, kind }).exec())!;
    const doctorUnit = await unit('doctor');
    const facilityUnit = await unit('facility');
    const labUnit = await unit('lab');
    const pharmacyUnit = await unit('pharmacy');
    for (const u of [doctorUnit, facilityUnit, labUnit, pharmacyUnit]) {
      if (u.status !== 'verified') throw new Error(`${u.kind} unit is ${u.status}, not verified`);
    }
    const doctorUnitId = doctorUnit.id as string;
    const pharmacyUnitId = pharmacyUnit.id as string;

    // ---- Doctor: schedule at own place, link to the clinic, schedule there --------------------
    const doctor = (await model<Doctor>(Doctor).findOne({ unitId: doctorUnit._id }).exec())!;
    const facility = (await model<Facility>(Facility).findOne({ unitId: facilityUnit._id }).exec())!;
    const schedule = get(UnitScheduleService);
    const weekly = SEED.weekly.map((b) => ({ ...b }));
    await schedule.put(accountId, doctorUnitId, { weekly });
    const links = model<Affiliation>(Affiliation);
    const linked = await links
      .exists({ doctorId: doctor._id, facilityUnitId: facilityUnit._id, status: 'active' })
      .exec();
    if (!linked) {
      const aff = get(AffiliationsService);
      const made = await aff.create(accountId, doctorUnitId, { facility: facility.slug });
      await aff.respond(accountId, facilityUnit.id as string, made.id, { decision: 'accept' });
    }
    const placeId = facility.placeIds[0]!;
    await schedule.put(accountId, doctorUnitId, { weekly }, placeId.toHexString());
    await users.updateOne({ _id: user._id }, { $addToSet: { clinicIds: placeId } }).exec();

    // ---- Lab catalogue ----------------------------------------------------------------------
    const lab = get(ConsoleLabService);
    const cats = model<LabCategory>(LabCategory);
    const tests = model<LabTest>(LabTest);
    const catId = new Map<string, string>();
    for (const name of new Set(LAB_TESTS.map((t) => t[1]))) {
      const found = await cats.findOne({ unitId: labUnit._id, name }).exec();
      catId.set(
        name,
        found ? (found.id as string) : (await lab.createCategory(accountId, labUnit.id as string, { name })).id,
      );
    }
    for (const [name, cat, pricePaise, sampleType, turnaroundHours, homeCollection] of LAB_TESTS) {
      if (await tests.exists({ unitId: labUnit._id, name })) continue;
      await lab.createTest(accountId, labUnit.id as string, {
        name,
        categoryId: catId.get(cat),
        pricePaise,
        sampleType,
        turnaroundHours,
        homeCollection,
        preparation: pricePaise <= 10000 && sampleType === 'Blood' ? 'Fast for 8 to 10 hours' : null,
      });
    }

    // ---- Pharmacy: shop settings, categories and products, platform delivery fees -------------
    const shopSvc = get(PharmacyShopService);
    const putShop = (start: string, end: string) =>
      shopSvc.put(accountId, pharmacyUnitId, {
        name: 'Arjun Medical Store',
        logoUrl: null,
        phone: DEMO_ACCOUNT.phone,
        about: 'Medicines, health devices and home delivery in Civil Lines, Bareilly.',
        addressLine: '18 Station Road, Civil Lines, Bareilly 243001',
        area: 'Civil Lines',
        city: CITY,
        state: 'Uttar Pradesh',
        pincode: '243001',
        location: { type: 'Point', coordinates: PIN },
        gstNumber: '09ABCDE1234F1Z5',
        hours: ALL_DAYS.map((day) => ({ day, start, end })),
        delivery: {
          enabled: true,
          area: { type: 'pincodes', pincodes: ['243001'] },
          feePaise: 2000,
          freeAbovePaise: 50000,
          minOrderPaise: 10000,
          etaMinutes: 45,
          cutoffTime: null,
        },
        pickupEnabled: true,
        codEnabled: true,
      });
    // Open all day while seeding: the demo order below needs an open shop, and the seed must work
    // at any hour. The shop gets its usual hours once the order is in.
    await putShop('00:00', '23:59');
    await shopSvc.setOpen(accountId, pharmacyUnitId, { isOpen: true });
    const shops = model<PharmacyShop>(PharmacyShop);
    await shops
      .updateOne(
        { unitId: pharmacyUnit._id },
        { $set: { commissionPercent: 0, isListed: true, isDemo: true } },
      )
      .exec();

    const products = model<PharmacyProduct>(PharmacyProduct);
    const categories = model<PharmacyCategory>(PharmacyCategory);
    const seeded = await seedPharmacy(
      {
        organizations: orgs,
        units,
        shops,
        categories,
        products,
        movements: model<StockMovement>(StockMovement),
      },
      { mode: env.PROVIDER_MODE, unitId: pharmacyUnitId },
    );
    // One prescription-only item (the 40 seeded products are all over the counter).
    const rxCat = await categories
      .findOne({ unitId: pharmacyUnit._id, slug: 'cold-and-cough' })
      .exec();
    if (rxCat && !(await products.exists({ unitId: pharmacyUnit._id, sku: 'DEMO-RX-AMOX500' }))) {
      await products.create({
        unitId: pharmacyUnit._id,
        categoryId: rxCat._id,
        sku: 'DEMO-RX-AMOX500',
        name: 'Amoxicillin 500',
        brand: 'Novamox',
        generic: 'Amoxicillin',
        strength: '500 mg',
        form: 'capsule',
        packSize: 'Strip of 10',
        mrpPaise: 9500,
        pricePaise: 8800,
        gstPercent: 12,
        prescriptionRequired: true,
        stock: 15,
        lowStockAt: 5,
        active: true,
        isDemo: true,
      });
    }
    await get(PharmacyDeliveryFeeService).set(
      { id: accountId, name: DEMO_ACCOUNT.name },
      {
        slabs: [
          { upToKm: 3, feePaise: 2000 },
          { upToKm: 6, feePaise: 4000 },
          { upToKm: 10, feePaise: 6000 },
        ],
        reason: 'Demo account seed',
      },
    );

    // ---- Patient activity -----------------------------------------------------------------------
    const addresses = get(PharmacyAddressesService);
    let addressId = (await addresses.list(userId)).items[0]?.id;
    if (!addressId) {
      addressId = (
        await addresses.create(userId, {
          label: 'Home',
          name: DEMO_ACCOUNT.name,
          phone: DEMO_ACCOUNT.phone,
          line1: '22 Rajendra Nagar, Civil Lines',
          city: CITY,
          state: 'Uttar Pradesh',
          pincode: '243001',
          location: { type: 'Point', coordinates: [79.4338, 28.3702] },
          isDefault: true,
        })
      ).id;
    }

    const appointments = model<Appointment>(Appointment);
    if (!(await appointments.exists({ patientUserId: user._id }))) {
      const start = new Date(Date.now() - 7 * 86_400_000);
      start.setUTCHours(5, 0, 0, 0); // 10:30 IST
      const end = new Date(start.getTime() + 10 * 60_000);
      await appointments.create({
        doctorId: doctor._id,
        clinicId: placeId,
        patientUserId: user._id,
        patientName: DEMO_ACCOUNT.name,
        patientPhone: DEMO_ACCOUNT.phone,
        date: new Date(start.getTime() + 330 * 60_000).toISOString().slice(0, 10),
        slotStart: start,
        slotEnd: end,
        source: 'online',
        status: 'completed',
        bookingFee: doctor.bookingFee,
        visitReason: 'checkup',
        checkInAt: start,
        consultStartAt: start,
        consultEndAt: end,
        visitVerifiedAt: start,
        reviewUnlockAt: end,
        statusHistory: [
          { status: 'confirmed', at: new Date(start.getTime() - 86_400_000) },
          { status: 'completed', at: end },
        ],
        isDemo: true,
      });
    }

    const orders = model<PharmacyOrder>(PharmacyOrder);
    let orderCount = await orders.countDocuments({ userId: user._id }).exec();
    if (orderCount === 0) {
      const para = (await products
        .findOne({ unitId: pharmacyUnit._id, name: 'Paracetamol 500' })
        .exec())!;
      await get(PharmacyCartService).clear(userId);
      const view = await get(PharmacyCartService).add(userId, {
        productId: para.id as string,
        qty: 4,
      });
      const total = (view as unknown as { bill: { totalPaise: number } }).bill.totalPaise;
      const ordersSvc = get(PharmacyOrdersService);
      const placed = await ordersSvc.checkout(
        userId,
        {
          fulfilment: 'delivery',
          addressId,
          phone: DEMO_ACCOUNT.phone,
          paymentMethod: 'cod',
          expectedTotalPaise: total,
        },
        `demo-account-order-${org.id as string}`,
      );
      const orderId = placed.order.id;
      const shopOrders = get(PharmacyShopOrdersService);
      await shopOrders.accept(accountId, pharmacyUnitId, orderId);
      await shopOrders.pack(accountId, pharmacyUnitId, orderId);
      await shopOrders.dispatch(accountId, pharmacyUnitId, orderId);
      const admin = get(PharmacyAdminOrdersService);
      const platformUser = { id: accountId, name: DEMO_ACCOUNT.name };
      await admin.outForDelivery(platformUser, orderId);
      const mine = await ordersSvc.getMine(userId, orderId);
      await admin.deliver(platformUser, orderId, {
        otp: mine.deliveryOtp,
        cashCollectedPaise: total,
      });
      const doc = await ordersSvc.byId(orderId);
      await get(PharmacyLedgerService).syncOrder(doc);
      await get(PharmacyInvoicesService).ensureInvoice(doc);
      orderCount = 1;
    }
    await putShop('09:00', '21:00');

    console.warn(
      `Demo account ready in ${dbName}: ${DEMO_ACCOUNT.name} (${DEMO_ACCOUNT.phone}, console ` +
        `${DEMO_ACCOUNT.email}); pharmacy unit ${seeded.unitId} with ${seeded.categories} ` +
        `categories and ${seeded.products} products; ${orderCount} order(s).`,
    );
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
