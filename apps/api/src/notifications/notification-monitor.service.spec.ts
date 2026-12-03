import { NotificationProblemPageSchema, NotificationSummarySchema } from '@doqto/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { User, UserSchema } from '../users/user.schema';
import { NotificationMonitorService } from './notification-monitor.service';
import { NotificationSender } from './notification-sender.service';
import { Notification, NotificationSchema } from './notification.schema';

describe('notifications monitor (AD-05)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let rows: Model<Notification>;
  let users: Model<User>;
  let service: NotificationMonitorService;
  const audit = { record: jest.fn(async (_e: Record<string, unknown>) => undefined) };
  const admin = { id: new Types.ObjectId().toHexString(), name: 'Ann', roles: ['super_admin'] };
  const now = new Date('2026-12-03T10:00:00.000Z');
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const userId = new Types.ObjectId();
  let seq = 0;

  const add = (over: Record<string, unknown> = {}) =>
    rows.create({
      userId,
      phone: '+919812345678',
      channel: 'sms',
      template: 'doctor_running_late',
      language: 'en',
      params: ['Asha Verma', '20'],
      dedupeKey: `k${++seq}`,
      status: 'failed',
      attempts: 4,
      lastError: 'Error: gateway said Asha Verma is unknown',
      sendAfter: ago(60),
      ...over,
    });

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ad05' }).asPromise();
    rows = conn.model(Notification.name, NotificationSchema);
    users = conn.model(User.name, UserSchema);
    await rows.init();
    service = new NotificationMonitorService(rows, users, audit as never);
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all([rows.deleteMany({}), users.deleteMany({})]);
    await users.collection.insertOne({ _id: userId, status: 'active' });
    audit.record.mockClear();
  });

  it('counts by status and channel, and counts stuck messages', async () => {
    await add();
    await add();
    await add({ channel: 'whatsapp', status: 'sent' });
    await add({ status: 'queued', sendAfter: ago(11) });
    await add({ status: 'queued', sendAfter: ago(2) });
    await add({ status: 'queued', sendAfter: ago(-30) });
    await add({ status: 'sending', lockedUntil: ago(11) });
    await add({ status: 'sending', lockedUntil: ago(-1) });
    const summary = NotificationSummarySchema.parse(await service.summary(now));
    expect(summary.stuck).toBe(2);
    expect(summary.counts).toContainEqual({ status: 'failed', channel: 'sms', count: 2 });
    expect(summary.counts).toContainEqual({ status: 'sent', channel: 'whatsapp', count: 1 });
    expect(summary.counts).toContainEqual({ status: 'queued', channel: 'sms', count: 3 });
  });

  it('lists failed rows newest first, with no phone, parameters, sealed content or error text', async () => {
    const first = await add({ sealed: 'SEALEDBLOB', params: ['Asha Verma', ''] });
    const second = await add({ lastError: 'ProviderInputError: bad key for Asha Verma' });
    await add({ status: 'sent' });
    const raw = await service.list({}, now);
    const page = NotificationProblemPageSchema.parse(raw);
    expect(page.items.map((i) => i.id)).toEqual([second.id, first.id]);
    expect(page.items[0]).toMatchObject({
      phoneMasked: '••••5678',
      template: 'doctor_running_late',
      attempts: 4,
      errorKind: 'rejected_input',
      canRetry: true,
      retryBlock: null,
    });
    expect(page.items[1]!.errorKind).toBe('provider_error');
    const text = JSON.stringify(raw);
    for (const secret of ['9812345678', 'Asha', 'SEALEDBLOB', 'gateway', 'bad key'])
      expect(text).not.toContain(secret);
  });

  it('pages and filters by channel; the stuck view shows only overdue rows', async () => {
    await add();
    await add({ channel: 'whatsapp' });
    const stuck = await add({ status: 'queued', sendAfter: ago(30) });
    const one = await service.list({ limit: '1' }, now);
    const two = await service.list({ limit: '1', cursor: one.nextCursor! }, now);
    expect(two.items[0]!.id).not.toBe(one.items[0]!.id);
    expect(two.nextCursor).toBeNull();
    expect((await service.list({ channel: 'whatsapp' }, now)).items).toHaveLength(1);
    const view = await service.list({ view: 'stuck' }, now);
    expect(view.items.map((i) => i.id)).toEqual([stuck.id]);
    expect(view.items[0]!.canRetry).toBe(false);
    await expect(service.list({ view: 'all' }, now)).rejects.toMatchObject({ status: 400 });
  });

  it('retry requeues the same row once and writes one audit row with the reason', async () => {
    const row = await add();
    const results = await Promise.allSettled([
      service.retry(admin, row.id, { reason: 'Gateway is back, call 9812345678' }, now),
      service.retry(admin, row.id, { reason: 'Gateway is back, call 9812345678' }, now),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { status: 409 },
    });
    expect(await rows.countDocuments()).toBe(1);
    const saved = (await rows.findById(row._id).lean())!;
    expect(saved).toMatchObject({ status: 'queued', attempts: 4, sendAfter: now, retriedAt: now });
    expect(saved.lastError).toBeUndefined();
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record.mock.calls[0]![0]).toMatchObject({
      actorUserId: admin.id,
      action: 'platform.notification_retry',
      entity: 'notifications',
      before: { status: 'failed', attempts: 4 },
      after: { status: 'queued', reason: 'Gateway is back, call [redacted]' },
    });
  });

  it('one press is one attempt: a retried row that fails again is not rescheduled', async () => {
    const row = await add({ attempts: 1 });
    await service.retry(admin, row.id, { reason: 'Try it again' }, now);
    const sms = { send: jest.fn(async () => Promise.reject(new Error('down'))) };
    const sender = new NotificationSender(
      rows,
      users,
      {} as never,
      sms as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await sender.sendDue();
    expect(sms.send).toHaveBeenCalledTimes(1);
    expect(await rows.findById(row._id).lean()).toMatchObject({ status: 'failed', attempts: 2 });
  });

  it('needs a reason', async () => {
    const row = await add();
    await expect(service.retry(admin, row.id, { reason: ' no ' }, now)).rejects.toMatchObject({
      status: 400,
    });
    expect((await rows.findById(row._id).lean())!.status).toBe('failed');
  });

  it('refuses a message whose secret was removed, but allows its push copy', async () => {
    const gone = await add({ params: ['Asha Verma', ''] });
    const push = await add({ channel: 'webpush', params: ['Asha Verma', ''] });
    const items = (await service.list({}, now)).items;
    expect(items.find((i) => i.id === gone.id)).toMatchObject({
      canRetry: false,
      retryBlock: 'secret_removed',
    });
    expect(items.find((i) => i.id === push.id)!.canRetry).toBe(true);
    await expect(
      service.retry(admin, gone.id, { reason: 'Try it again' }, now),
    ).rejects.toMatchObject({ status: 409 });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('refuses an inactive account, a message that has not failed, and an unknown id', async () => {
    const sent = await add({ status: 'sent' });
    const body = { reason: 'Try it again' };
    await expect(service.retry(admin, sent.id, body, now)).rejects.toMatchObject({ status: 409 });
    for (const id of [new Types.ObjectId().toHexString(), 'nope'])
      await expect(service.retry(admin, id, body, now)).rejects.toMatchObject({ status: 404 });
    const row = await add();
    await users.collection.updateOne({ _id: userId }, { $set: { status: 'blocked' } });
    expect((await service.list({}, now)).items[0]!.retryBlock).toBe('account_inactive');
    await expect(service.retry(admin, row.id, body, now)).rejects.toMatchObject({ status: 409 });
  });
});
