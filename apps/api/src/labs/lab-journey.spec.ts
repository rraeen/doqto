import { Types } from 'mongoose';
import { RecordsService } from '../records/records.service';
import { ConsoleLabService } from './console-lab.service';
import { LabsService } from './labs.service';

const unitId = new Types.ObjectId();
const labId = new Types.ObjectId();
const patientId = new Types.ObjectId();
const accountId = new Types.ObjectId().toHexString();

function idOf(value: unknown): string {
  if (value && typeof value === 'object' && 'toHexString' in value) {
    return (value as { toHexString: () => string }).toHexString();
  }
  return String(value ?? '');
}

function matches(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    const value = doc[key];
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date) &&
      !Array.isArray(expected) &&
      !('toHexString' in (expected as object))
    ) {
      const op = expected as { $in?: unknown[]; $lt?: Date };
      if (op.$in && !op.$in.some((item) => idOf(item) === idOf(value))) return false;
      if (op.$lt && (!(value instanceof Date) || !(value < op.$lt))) return false;
      continue;
    }
    if (idOf(value) !== idOf(expected)) return false;
  }
  return true;
}

function apply(
  row: Record<string, unknown>,
  update: { $set?: Record<string, unknown>; $push?: Record<string, unknown> },
) {
  Object.assign(row, update.$set);
  for (const [key, value] of Object.entries(update.$push ?? {})) {
    const list = (row[key] as unknown[]) ?? [];
    list.push(value);
    row[key] = list;
  }
}

type Row = Record<string, unknown> & { _id: Types.ObjectId };

function collection(rows: Row[]) {
  const exec = <T>(value: T) => ({ exec: async () => value });
  return {
    rows,
  find: (filter: Record<string, unknown> = {}) => {
    const hits = () => rows.filter((r) => matches(r, filter));
    const chain = {
      exec: async () => hits(),
      sort: () => chain,
      limit: () => chain,
      lean: () => ({ exec: async () => hits().map((r) => ({ _id: r._id })) }),
    };
    return chain;
  },
    findOne: (filter: Record<string, unknown>) =>
      exec(rows.find((r) => matches(r, filter)) ?? null),
    findById: (id: unknown, _fields?: unknown) =>
      exec(rows.find((r) => idOf(r._id) === idOf(id)) ?? null),
    countDocuments: (filter: Record<string, unknown> = {}) =>
      exec(rows.filter((r) => matches(r, filter)).length),
    updateMany: (filter: Record<string, unknown>, update: { $set?: Record<string, unknown> }) =>
      exec({
        modifiedCount: rows.filter((r) => matches(r, filter)).map((r) => apply(r, update)).length,
      }),
    updateOne: (filter: Record<string, unknown>, update: { $set?: Record<string, unknown> }) => {
      const row = rows.find((r) => matches(r, filter));
      if (row) apply(row, update);
      return exec({ modifiedCount: row ? 1 : 0 });
    },
    findOneAndUpdate: (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown>; $push?: Record<string, unknown> },
    ) => {
      const row = rows.find((r) => matches(r, filter));
      if (!row) return exec(null);
      apply(row, update);
      return exec(row);
    },
    create: async (doc: Record<string, unknown>) => {
      const row = { _id: new Types.ObjectId(), createdAt: new Date(), save: async () => row, ...doc };
      rows.push(row as Row);
      return row;
    },
  };
}

function booking(status: string, extra: Record<string, unknown> = {}): Row {
  const _id = new Types.ObjectId();
  return {
    _id,
    labId,
    unitId,
    patientUserId: patientId,
    code: 'ABC234',
    status,
    patientName: 'Asha Rao',
    patientPhone: '+919800000000',
    items: [{ testId: new Types.ObjectId(), name: 'CBC', pricePaise: 20000 }],
    totalPaise: 20000,
    mode: 'lab',
    date: '2026-12-02',
    window: 'morning',
    statusHistory: [{ status, at: new Date('2026-12-01T00:00:00Z') }],
    createdAt: new Date('2026-12-01T00:00:00Z'),
    save: async function save(this: Row) {
      return this;
    },
    ...extra,
  };
}

function workspace(permissions: string[], role: 'owner' | 'staff' = 'staff') {
  return {
    id: unitId.toHexString(),
    organizationId: new Types.ObjectId().toHexString(),
    kind: 'lab' as const,
    name: 'City Lab',
    status: 'verified' as const,
    role,
    permissions,
  };
}

const file = {
  buffer: Buffer.from('%PDF-1.4'),
  mimetype: 'application/pdf',
  size: 8,
  originalname: 'report.pdf',
};

describe('lab booking rules', () => {
  const bookings = collection([]);
  const labs = collection([{ _id: labId, slug: 'city-lab', name: 'City Lab', cityLabel: 'Pune' }]);
  const patient = new LabsService(
    labs as never,
    {} as never,
    {} as never,
    bookings as never,
    {} as never,
    {} as never,
    { record: async () => undefined } as never,
    { isDemo: true, labReportsEnabled: true } as never,
    {} as never,
    {
      expired: jest.fn(),
      requestReceived: jest.fn(),
      cancelled: jest.fn(),
    } as never,
    { record: async () => undefined } as never,
  );

  beforeEach(() => {
    bookings.rows.length = 0;
  });

  it('expires only unanswered requests older than a day', async () => {
    const stale = booking('requested', { createdAt: new Date('2026-11-29T00:00:00Z') });
    const fresh = booking('requested', { createdAt: new Date('2026-11-30T12:00:00Z') });
    const accepted = booking('accepted', { createdAt: new Date('2026-11-29T00:00:00Z') });
    bookings.rows.push(stale, fresh, accepted);
    await patient.expireStale(new Date('2026-11-30T01:00:00Z'));
    expect(stale.status).toBe('expired');
    expect(fresh.status).toBe('requested');
    expect(accepted.status).toBe('accepted');
  });

  it.each(['requested', 'accepted'])('lets the patient cancel a %s booking', async (status) => {
    const row = booking(status);
    bookings.rows.push(row);
    const dto = await patient.cancel(patientId.toHexString(), row._id.toHexString());
    expect(dto.status).toBe('cancelled_by_patient');
  });

  it('refuses a cancel once the sample is collected', async () => {
    const row = booking('sample_collected');
    bookings.rows.push(row);
    await expect(
      patient.cancel(patientId.toHexString(), row._id.toHexString()),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(row.status).toBe('sample_collected');
  });

  it('moves an accepted booking back to a new request and keeps the old time', async () => {
    const row = booking('accepted', { date: '2026-12-02', window: 'morning' });
    bookings.rows.push(row);
    const moved = await patient.reschedule(
      patientId.toHexString(),
      row._id.toHexString(),
      { date: '2026-12-05', window: 'evening' },
      new Date('2026-12-01T04:00:00Z'),
    );
    expect(moved.status).toBe('requested');
    expect(moved.collection).toMatchObject({ date: '2026-12-05', window: 'evening' });
    expect(moved.history.at(-1)).toMatchObject({
      status: 'requested',
      date: '2026-12-02',
      window: 'morning',
    });
  });
});

describe('lab console steps and permissions', () => {
  const bookings = collection([]);
  const labs = collection([{ _id: labId, name: 'City Lab', cityLabel: 'Pune' }]);
  const categories = collection([]);
  const tests = collection([]);
  const alerts = {
    accepted: jest.fn(),
    rejected: jest.fn(),
    sampleCollected: jest.fn(),
    reportReady: jest.fn(),
    reportUpdated: jest.fn(),
    missed: jest.fn(),
  };
  const deleted: string[] = [];
  const copied: unknown[] = [];
  let permissions: string[] = ['bookings', 'collection', 'reports', 'catalogue'];

  const svc = new ConsoleLabService(
    categories as never,
    tests as never,
    bookings as never,
    labs as never,
    { find: () => ({ exec: async () => [] }) } as never,
    {} as never,
    {
      putPrivate: async (req: { key: string }) => ({
        key: req.key,
        size: 8,
        contentType: 'application/pdf',
      }),
      deletePrivate: async (key: string) => {
        deleted.push(key);
      },
    } as never,
    { open: async () => workspace(permissions) } as never,
    { expireStale: async () => undefined } as never,
    { saveLabReport: async (input: unknown) => void copied.push(input) } as never,
    { record: async () => undefined } as never,
    { labReportsEnabled: true, isDemo: true } as never,
    alerts as never,
    { record: async () => undefined } as never,
  );

  beforeEach(() => {
    bookings.rows.length = 0;
    deleted.length = 0;
    copied.length = 0;
    alerts.accepted.mockClear();
    alerts.rejected.mockClear();
    alerts.sampleCollected.mockClear();
    alerts.reportReady.mockClear();
    alerts.reportUpdated.mockClear();
    alerts.missed.mockClear();
    permissions = ['bookings', 'collection', 'reports', 'catalogue'];
  });

  const uid = unitId.toHexString();

  it('accepts or rejects only a request, and only with the bookings permission', async () => {
    const open = booking('requested');
    const already = booking('accepted');
    bookings.rows.push(open, already);
    expect((await svc.decide(accountId, uid, open._id.toHexString(), { decision: 'accept' })).status).toBe(
      'accepted',
    );
    expect(alerts.accepted).toHaveBeenCalledTimes(1);
    permissions = ['collection'];
    await expect(
      svc.decide(accountId, uid, already._id.toHexString(), { decision: 'reject', reason: 'Full' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    permissions = ['bookings'];
    await expect(
      svc.decide(accountId, uid, already._id.toHexString(), { decision: 'reject', reason: 'Full' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('rejects a request when the lab gives a reason', async () => {
    const row = booking('requested');
    bookings.rows.push(row);
    const out = await svc.decide(accountId, uid, row._id.toHexString(), {
      decision: 'reject',
      reason: 'Not available that day',
    });
    expect(out.status).toBe('rejected');
    expect(alerts.rejected).toHaveBeenCalledTimes(1);
  });

  it('marks a no-show only from an accepted booking', async () => {
    const row = booking('accepted', { assignedToAccountId: new Types.ObjectId(accountId) });
    bookings.rows.push(row);
    permissions = ['collection'];
    const out = await svc.progress(accountId, uid, row._id.toHexString(), {
      step: 'no_show',
      reason: 'Nobody was home',
    });
    expect(out.status).toBe('no_show');
  });

  it('moves collection steps only with the collection permission', async () => {
    const row = booking('accepted', { assignedToAccountId: new Types.ObjectId(accountId) });
    bookings.rows.push(row);
    permissions = ['bookings'];
    await expect(
      svc.progress(accountId, uid, row._id.toHexString(), { step: 'collected' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    permissions = ['collection'];
    expect(
      (await svc.progress(accountId, uid, row._id.toHexString(), { step: 'collected' })).status,
    ).toBe('sample_collected');
    expect(alerts.sampleCollected).toHaveBeenCalledTimes(1);
    await expect(
      svc.progress(accountId, uid, row._id.toHexString(), { step: 'no_show', reason: 'Away' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('moves a collected sample to processing only with the reports permission', async () => {
    const row = booking('sample_collected');
    bookings.rows.push(row);
    permissions = ['collection'];
    await expect(
      svc.progress(accountId, uid, row._id.toHexString(), { step: 'processing' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    permissions = ['reports'];
    expect(
      (await svc.progress(accountId, uid, row._id.toHexString(), { step: 'processing' })).status,
    ).toBe('processing');
  });

  it('closes a ready report only with the bookings permission', async () => {
    const row = booking('report_ready');
    bookings.rows.push(row);
    permissions = ['reports'];
    await expect(
      svc.progress(accountId, uid, row._id.toHexString(), { step: 'completed' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    permissions = ['bookings'];
    expect(
      (await svc.progress(accountId, uid, row._id.toHexString(), { step: 'completed' })).status,
    ).toBe('completed');
  });

  it('opens the catalogue only with the catalogue permission', async () => {
    permissions = ['bookings'];
    await expect(svc.catalogue(accountId, uid)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    permissions = ['catalogue'];
    await expect(svc.catalogue(accountId, uid)).resolves.toEqual({ categories: [], tests: [] });
  });

  it('stores a report after collection and replaces one that is already ready', async () => {
    const early = booking('accepted');
    const ready = booking('sample_collected');
    bookings.rows.push(early, ready);
    permissions = ['bookings'];
    await expect(svc.uploadReport(accountId, uid, ready._id.toHexString(), file)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    permissions = ['reports'];
    await expect(svc.uploadReport(accountId, uid, early._id.toHexString(), file)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    const first = await svc.uploadReport(accountId, uid, ready._id.toHexString(), file);
    expect(first.status).toBe('report_ready');
    expect(alerts.reportReady).toHaveBeenCalledTimes(1);
    expect(copied).toHaveLength(1);
    await expect(svc.uploadReport(accountId, uid, ready._id.toHexString(), file)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    const again = await svc.uploadReport(
      accountId,
      uid,
      ready._id.toHexString(),
      file,
      'Wrong file uploaded',
    );
    expect(again.status).toBe('report_ready');
    expect(again.history.some((h) => h.note === 'Wrong file uploaded')).toBe(true);
    expect(alerts.reportReady).toHaveBeenCalledTimes(1);
    expect(alerts.reportUpdated).toHaveBeenCalledTimes(1);
    expect(deleted).toHaveLength(0);
    expect((ready.retiredReports as unknown[]).length).toBe(1);
    expect(copied).toHaveLength(2);
  });
});

describe('lab report copy into Records', () => {
  const userId = new Types.ObjectId();
  const bookingId = new Types.ObjectId();
  const records = collection([]);
  const created: unknown[] = [];
  records.create = (async (doc: Record<string, unknown>) => {
    created.push(doc);
    const row = { ...doc, createdAt: new Date(), id: idOf(doc._id) };
    records.rows.push(row as unknown as Row);
    return row as unknown as Row;
  }) as typeof records.create;
  let count = 0;
  records.countDocuments = () => ({ exec: async () => count });

  const svc = new RecordsService(
    records as never,
    {} as never,
    {
      findById: () => ({ exec: async () => ({ recordOptOut: false }) }),
      updateOne: () => ({ exec: async () => ({ modifiedCount: 1 }) }),
    } as never,
    {
      putPrivate: async (req: { key: string; contentType: string; body: Buffer }) => ({
        key: req.key,
        size: req.body.length,
        contentType: req.contentType,
      }),
      deletePrivate: async () => undefined,
    } as never,
    { isDemo: true } as never,
  );

  const input = {
    userId,
    labBookingId: bookingId,
    labName: 'City Lab',
    labCity: 'Pune',
    testNames: ['CBC'],
    date: '2026-12-02',
    file,
  };

  beforeEach(() => {
    records.rows.length = 0;
    created.length = 0;
    count = 0;
  });

  it('skips a copy when the patient already has 500 records, and says so when they ask', async () => {
    count = 500;
    await expect(svc.saveLabReport(input)).resolves.toBeUndefined();
    expect(created).toHaveLength(0);
    await expect(svc.saveLabReportOnRequest(input)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('keeps a copy when there is still room', async () => {
    count = 499;
    await svc.saveLabReport(input);
    expect(created).toHaveLength(1);
  });
});
