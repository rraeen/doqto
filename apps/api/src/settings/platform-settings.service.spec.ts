import { PlatformSettingsSchema, SupportContactSchema } from '@doqto/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { AppConfig } from '../config/app-config.service';
import { PlatformSettingsReader } from './platform-settings.reader';
import {
  PlatformSettingsChange,
  PlatformSettingsChangeSchema,
  PlatformSettingsDoc,
  PlatformSettingsSchema as DocSchema,
} from './platform-settings.schema';
import { PlatformSettingsService } from './platform-settings.service';

describe('platform settings (AD-06)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let docs: Model<PlatformSettingsDoc>;
  let changes: Model<PlatformSettingsChange>;
  let reader: PlatformSettingsReader;
  let service: PlatformSettingsService;
  const audit = { record: jest.fn(async (_e: Record<string, unknown>) => undefined) };
  const admin = { id: new Types.ObjectId().toHexString(), name: 'Ann' } as never;
  const env: Record<string, unknown> = {
    PROVIDER_MODE: 'demo',
    JOBS_ENABLED: false,
    MONGODB_URI: 'mongodb://secret-host/db',
    JWT_ACCESS_SECRET: 'super-secret-value',
  };
  const config = {
    get: (k: string) => env[k],
    pharmacyEnabled: true,
    labReportsEnabled: false,
    labOnlinePaymentsEnabled: true,
    labInvoicesEnabled: false,
  } as unknown as AppConfig;
  const empty = {
    supportPhone: null,
    supportEmail: null,
    pharmacyPaymentWindowMinutes: null,
    labPaymentWindowMinutes: null,
  };

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ad06' }).asPromise();
    docs = conn.model(PlatformSettingsDoc.name, DocSchema);
    changes = conn.model(PlatformSettingsChange.name, PlatformSettingsChangeSchema);
    await docs.init();
    reader = new PlatformSettingsReader(docs);
    service = new PlatformSettingsService(docs, changes, reader, config, audit as never);
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await docs.deleteMany({});
    await changes.deleteMany({});
    audit.record.mockClear();
  });

  it('shows switches as on or off and nothing secret; nothing saved means no overrides', async () => {
    const out = await service.get();
    PlatformSettingsSchema.parse(out);
    expect(out.status.providerMode).toBe('demo');
    expect(out.status.features).toEqual([
      { key: 'backgroundJobs', on: false },
      { key: 'pharmacyOrdering', on: true },
      { key: 'labReports', on: false },
      { key: 'labOnlinePayments', on: true },
      { key: 'labInvoices', on: false },
    ]);
    expect(out.values).toEqual(empty);
    expect(out.defaults).toEqual({ pharmacyPaymentWindowMinutes: 15, labPaymentWindowMinutes: 15 });
    expect(out.history).toEqual([]);
    expect(JSON.stringify(out)).not.toMatch(/secret|mongodb/);
    expect(await reader.paymentWindow('pharmacy')).toBeUndefined();
    expect(await reader.paymentWindow('lab')).toBeUndefined();
    expect(await reader.supportContact()).toEqual({ phone: null, email: null });
  });

  it('saves values with a reason, keeps history newest first and writes the audit row', async () => {
    await service.save(admin, {
      ...empty,
      supportPhone: '+91 98765 43210',
      pharmacyPaymentWindowMinutes: 30,
      reason: 'New helpline',
    });
    const out = await service.save(admin, {
      ...empty,
      supportEmail: 'help@doqto.in',
      labPaymentWindowMinutes: 20,
      reason: 'Email only now',
    });
    expect(out.values).toEqual({
      ...empty,
      supportEmail: 'help@doqto.in',
      labPaymentWindowMinutes: 20,
    });
    expect(out.history.map((h) => h.reason)).toEqual(['Email only now', 'New helpline']);
    expect(out.history[0]?.before.pharmacyPaymentWindowMinutes).toBe(30);
    expect(out.history[0]?.by).toBe('Ann');
    expect(audit.record).toHaveBeenCalledTimes(2);
    expect(audit.record.mock.calls[1]?.[0]).toMatchObject({
      action: 'platform.settings',
      after: { labPaymentWindowMinutes: 20, reason: 'Email only now' },
    });
    expect(await reader.paymentWindow('lab')).toBe(20);
    expect(await reader.paymentWindow('pharmacy')).toBeUndefined();
    const contact = await reader.supportContact();
    SupportContactSchema.parse(contact);
    expect(contact).toEqual({ phone: null, email: 'help@doqto.in' });
  });

  it('refuses a missing reason, values outside the limits and unknown fields', async () => {
    const bad = [
      { ...empty, labPaymentWindowMinutes: 20 },
      { ...empty, labPaymentWindowMinutes: 4, reason: 'too short a window' },
      { ...empty, pharmacyPaymentWindowMinutes: 61, reason: 'too long a window' },
      { ...empty, supportEmail: 'nope', reason: 'bad email' },
      { ...empty, supportPhone: 'call us', reason: 'bad phone' },
      { ...empty, providerMode: 'live', reason: 'not editable' },
    ];
    for (const body of bad) {
      await expect(service.save(admin, body)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    expect(await docs.countDocuments()).toBe(0);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('records nothing when nothing changes', async () => {
    const out = await service.save(admin, { ...empty, reason: 'No change at all' });
    expect(out.history).toEqual([]);
    expect(audit.record).not.toHaveBeenCalled();
  });
});
