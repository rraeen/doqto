import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { Account, AccountSchema } from '../console-auth/account.schema';
import {
  Organization,
  OrganizationSchema,
  Unit,
  UnitSchema,
} from '../console-auth/organization.schema';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import type { EmailProvider } from '../integrations';
import { PharmacyAdminService } from './pharmacy-admin.service';
import { PharmacyPublishingService } from './pharmacy-publishing.service';
import {
  PharmacyCategory,
  PharmacyCategorySchema,
  PharmacyCommissionHistory,
  PharmacyCommissionHistorySchema,
  PharmacyProduct,
  PharmacyProductSchema,
  PharmacyShop,
  PharmacyShopSchema,
} from './pharmacy.schema';

describe('PharmacyAdminService commission and suspension (PH-64)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let shops: Model<PharmacyShop>;
  let units: Model<Unit>;
  let orgs: Model<Organization>;
  let accounts: Model<Account>;
  let categories: Model<PharmacyCategory>;
  let service: PharmacyAdminService;
  const send = jest.fn().mockResolvedValue(undefined);
  const record = jest.fn().mockResolvedValue(undefined);
  const admin: PlatformUser = { id: new Types.ObjectId().toHexString(), name: 'Dev Staff' };
  let unit: { _id: Types.ObjectId };

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ph64' }).asPromise();
    shops = conn.model(PharmacyShop.name, PharmacyShopSchema);
    units = conn.model(Unit.name, UnitSchema);
    orgs = conn.model(Organization.name, OrganizationSchema);
    accounts = conn.model(Account.name, AccountSchema);
    categories = conn.model(PharmacyCategory.name, PharmacyCategorySchema);
    const history = conn.model(PharmacyCommissionHistory.name, PharmacyCommissionHistorySchema);
    const products = conn.model(PharmacyProduct.name, PharmacyProductSchema);
    service = new PharmacyAdminService(
      units,
      orgs,
      accounts,
      shops,
      products,
      history,
      { record } as unknown as AuditService,
      { send } as unknown as EmailProvider,
    );
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    send.mockClear();
    record.mockClear();
    await Promise.all([shops.deleteMany({}), units.deleteMany({})]);
    const id = new Types.ObjectId();
    await units.collection.insertOne({
      _id: id,
      kind: 'pharmacy',
      status: 'verified',
      name: 'Shop',
      organizationId: new Types.ObjectId(),
    });
    await shops.collection.insertOne({
      unitId: id,
      slug: 's-1',
      name: 'Shop',
      city: 'Bareilly',
      addressLine: 'x',
      licence: { number: 'UP-DL-1', documentUrl: null },
      delivery: {
        enabled: false,
        area: { type: 'pincodes', pincodes: [] },
        feePaise: 0,
        minOrderPaise: 0,
        etaMinutes: 60,
      },
      isListed: true,
      commissionPercent: 0,
    });
    unit = { _id: id };
  });

  const uid = () => unit._id.toHexString();

  it('validates the percent (0..100, two decimals)', async () => {
    for (const percent of [-1, 100.5, 2.555, 'x']) {
      await expect(service.setCommission(admin, uid(), { percent })).rejects.toBeDefined();
    }
    await expect(service.setCommission(admin, uid(), { percent: 7.25 })).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      service.setCommission(admin, uid(), { percent: 7.25, reason: 'no' }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.setCommission(admin, uid(), { percent: 7.25, reason: 'Opening rate' }),
    ).resolves.toMatchObject({ percent: 7.25 });
  });

  it('records history, audits, and does not rewrite earlier ledger entries', async () => {
    const ledger = conn.collection('pharmacyLedgerEntries');
    await ledger.insertOne({ unitId: unit._id, commissionPercent: 0, commissionPaise: 0 });
    await service.setCommission(admin, uid(), {
      percent: 10,
      reason: 'New shop deal',
      note: 'new deal',
    });
    const res = await service.setCommission(admin, uid(), { percent: 12, reason: 'Winter rate' });
    expect(res.percent).toBe(12);
    expect(res.items.map((i) => [i.previousPercent, i.percent])).toEqual([
      [10, 12],
      [0, 10],
    ]);
    expect(res.items[1]!.note).toBe('new deal');
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[0]![0]).toMatchObject({
      action: 'pharmacy.commission_set',
      before: { percent: 0 },
      after: { percent: 10, reason: 'New shop deal' },
    });
    expect(await ledger.findOne({ unitId: unit._id })).toMatchObject({ commissionPercent: 0 });
    expect((await service.detail(uid())).commissionPercent).toBe(12);
  });

  it('emails the owner the percent only, and a repeat changes nothing', async () => {
    const owner = await accounts.collection.insertOne({ email: 'o@example.com', name: 'Owner' });
    const org = await orgs.collection.insertOne({ ownerAccountId: owner.insertedId, name: 'Org' });
    await units.collection.updateOne(
      { _id: unit._id },
      { $set: { organizationId: org.insertedId } },
    );
    await service.setCommission(admin, uid(), { percent: 5, reason: 'Opening rate' });
    await service.setCommission(admin, uid(), { percent: 5, reason: 'Opening rate' });
    expect((await service.commissionHistory(uid())).items).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({
      templateKey: 'pharmacy_commission_changed',
      params: ['5'],
    });
  });

  it('suspend needs a reason, hides the shop, is audited; reinstate restores it', async () => {
    await expect(service.suspend(admin, uid(), {})).rejects.toBeDefined();
    await expect(service.suspend(admin, uid(), { reason: 'abc' })).rejects.toBeDefined();
    const s = await service.suspend(admin, uid(), { reason: 'Licence check failed' });
    expect(s.listed).toBe(false);
    expect(s.suspended).toBe(true);
    expect(s.suspension?.reason).toBe('Licence check failed');
    expect(record.mock.calls[0]![0]).toMatchObject({ action: 'pharmacy.suspend' });
    const r = await service.reinstate(admin, uid());
    expect(r.listed).toBe(true);
    expect(r.suspension).toBeNull();
    expect(record.mock.calls[1]![0]).toMatchObject({ action: 'pharmacy.reinstate' });
  });

  it('publishing does not re-list a suspended shop', async () => {
    await service.suspend(admin, uid(), { reason: 'Licence check failed' });
    const publishing = new PharmacyPublishingService(
      shops,
      categories,
      accounts,
      { isDemo: true } as never,
      { geocode: jest.fn().mockResolvedValue([]) } as never,
    );
    const u = await units.findById(unit._id).exec();
    Object.assign(u!, {
      profile: {
        storeName: 'Shop',
        ownerName: 'o',
        city: 'Bareilly',
        address: '12 Civil Lines, Bareilly 243001',
        drugLicenceNumber: 'UP-DL-1',
        drugLicenceValidUntil: '2030-12-31',
        pharmacistName: 'A',
        pharmacistRegistrationNumber: 'P-1',
        homeDelivery: true,
      },
    });
    await publishing.publish(u!, new Types.ObjectId());
    expect((await shops.findOne({ unitId: unit._id }).lean())?.isListed).toBe(false);
  });
});
