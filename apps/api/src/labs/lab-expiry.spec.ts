import { Types } from 'mongoose';
import { LabExpiryJobs } from './lab-expiry-jobs.service';
import { LabNotificationsService } from './lab-notifications.service';
import { LAB_EXPIRY_BATCH, LabsService } from './labs.service';

const labId = new Types.ObjectId();

function idOf(value: unknown): string {
  if (value && typeof value === 'object' && 'toHexString' in value) {
    return (value as { toHexString: () => string }).toHexString();
  }
  return String(value ?? '');
}

type Row = Record<string, unknown> & { _id: Types.ObjectId };

function matches(doc: Row, filter: Record<string, unknown>): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    const value = doc[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !('toHexString' in expected)) {
      const op = expected as { $lt?: Date };
      if (op.$lt && (!(value instanceof Date) || !(value < op.$lt))) return false;
      continue;
    }
    if (idOf(value) !== idOf(expected)) return false;
  }
  return true;
}

function rows() {
  const all: Row[] = [];
  return {
    all,
    find(filter: Record<string, unknown>) {
      const hits = () => all.filter((r) => matches(r, filter));
      return {
        sort: () => ({
          limit: (n: number) => ({
            lean: () => ({
              exec: async () =>
                hits()
                  .slice()
                  .sort(
                    (a, b) =>
                      (a.createdAt as Date).getTime() - (b.createdAt as Date).getTime(),
                  )
                  .slice(0, n)
                  .map((r) => ({ _id: r._id })),
            }),
          }),
        }),
      };
    },
    findOneAndUpdate(
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown>; $push?: Record<string, unknown> },
    ) {
      const row = all.find((r) => matches(r, filter));
      if (row) {
        Object.assign(row, update.$set);
        for (const [key, value] of Object.entries(update.$push ?? {})) {
          const list = (row[key] as unknown[]) ?? [];
          list.push(value);
          row[key] = list;
        }
      }
      return { exec: async () => row ?? null };
    },
  };
}

function request(createdAt: Date, status = 'requested'): Row {
  return {
    _id: new Types.ObjectId(),
    labId,
    patientUserId: new Types.ObjectId(),
    code: 'K7Q2MX',
    status,
    createdAt,
    statusHistory: [],
  };
}

describe('LabsService.expireDue', () => {
  const bookings = rows();
  const expired = jest.fn();
  const service = new LabsService(
    {} as never,
    {} as never,
    {} as never,
    bookings as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { expired } as never,
    { record: async () => undefined } as never,
  );
  const now = new Date('2026-12-02T00:00:00Z');

  beforeEach(() => {
    bookings.all.length = 0;
    expired.mockClear();
  });

  it('expires only requests older than 24 hours, oldest first, and a second run finds nothing', async () => {
    const stale = request(new Date('2026-11-30T00:00:00Z'));
    const newer = request(new Date('2026-11-30T12:00:00Z'));
    const fresh = request(new Date('2026-12-01T12:00:00Z'));
    const accepted = request(new Date('2026-11-30T00:00:00Z'), 'accepted');
    bookings.all.push(newer, fresh, accepted, stale);

    const first = await service.expireDue(now);
    expect(first.map((b) => b._id)).toEqual([stale._id, newer._id]);
    expect(stale.status).toBe('expired');
    expect(newer.status).toBe('expired');
    expect(fresh.status).toBe('requested');
    expect(accepted.status).toBe('accepted');
    expect(expired).toHaveBeenCalledTimes(2);

    expired.mockClear();
    await expect(service.expireDue(now)).resolves.toEqual([]);
    expect(expired).not.toHaveBeenCalled();
  });

  it('stops at the batch size', async () => {
    for (let i = 0; i < LAB_EXPIRY_BATCH + 5; i += 1) {
      bookings.all.push(request(new Date(now.getTime() - (i + 25) * 3_600_000)));
    }
    const moved = await service.expireDue(now);
    expect(moved).toHaveLength(LAB_EXPIRY_BATCH);
    expect(bookings.all.filter((r) => r.status === 'requested')).toHaveLength(5);
  });
});

describe('LabExpiryJobs', () => {
  it('registers a minute timer, expires one batch, then warns the lab', async () => {
    const expireDue = jest.fn().mockResolvedValue([]);
    const warnExpiring = jest.fn().mockResolvedValue(undefined);
    const every = jest.fn();
    const purgeRetiredReports = jest.fn().mockResolvedValue(undefined);
    const jobs = new LabExpiryJobs({ every } as never, { expireDue, purgeRetiredReports } as never, {
      warnExpiring,
    } as never);
    jobs.onModuleInit();
    expect(every).toHaveBeenCalledWith('lab-expire-requests', 60_000, expect.any(Function));
    await every.mock.calls[0][2]();
    expect(expireDue).toHaveBeenCalledTimes(1);
    expect(warnExpiring).toHaveBeenCalledTimes(1);
    expect(purgeRetiredReports).toHaveBeenCalledTimes(1);
  });
});

describe('LabNotificationsService.expired', () => {
  it.each([
    ['expired', 'lab_request_expired', 'expired'],
    ['accepted', 'lab_booking_accepted', 'accepted'],
    ['rejected', 'lab_booking_rejected', 'rejected'],
    ['sampleCollected', 'lab_sample_collected', 'sample-collected'],
    ['reportReady', 'lab_report_ready', 'report-ready'],
  ] as const)('queues %s with the code, the lab and a link', async (method, template, event) => {
    const booking = request(new Date('2026-11-30T00:00:00Z'));
    booking.items = [{ name: 'Thyroid profile' }];
    const notify = jest.fn().mockResolvedValue({ created: true });
    const alerts = new LabNotificationsService(
      { notify } as never,
      { findById: () => ({ exec: async () => ({ name: 'City Lab' }) }) } as never,
      { get: () => 'https://doqto.in' } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await alerts[method](booking as never);
    expect(notify).toHaveBeenCalledTimes(1);
    const input = notify.mock.calls[0][0];
    expect(input.template).toBe(template);
    expect(input.dedupeKey).toBe(`lab:${booking._id.toHexString()}:${event}`);
    expect(input.params('en')).toEqual([
      'K7Q2MX',
      'City Lab',
      `https://doqto.in/lab-bookings/${booking._id.toHexString()}`,
    ]);
    expect(JSON.stringify(input.params('en'))).not.toContain('Thyroid');
  });

  it('does not throw when the outbox fails', async () => {
    const alerts = new LabNotificationsService(
      { notify: async () => { throw new Error('down'); } } as never,
      { findById: () => ({ exec: async () => ({ name: 'City Lab' }) }) } as never,
      { get: () => 'https://doqto.in' } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(alerts.expired(request(new Date()) as never)).resolves.toBeUndefined();
  });
});

describe('lab emails to the lab', () => {
  const owner = new Types.ObjectId();
  const staff = new Types.ObjectId();
  const collector = new Types.ObjectId();
  const booking = {
    _id: new Types.ObjectId(),
    unitId: new Types.ObjectId(),
    code: 'K7Q2MX',
    date: '2026-12-02',
    window: 'morning',
    patientPhone: '+919800000000',
    items: [
      { name: 'Thyroid profile' },
      { name: 'CBC' },
    ],
  };

  function alertsFor(send: jest.Mock, claimed: { done: boolean }) {
    const people = [
      { _id: owner, email: 'owner@lab.test' },
      { _id: staff, email: 'staff@lab.test' },
      { _id: collector, email: 'collect@lab.test' },
    ];
    return new LabNotificationsService(
      {} as never,
      { findOne: () => ({ exec: async () => ({ notifyStaff: true }) }) } as never,
      {} as never,
      {
        findOneAndUpdate: () => ({
          exec: async () => {
            if (claimed.done) return null;
            claimed.done = true;
            return booking;
          },
        }),
      } as never,
      {
        find: () => ({
          exec: async () => [
            { role: 'owner', permissions: [], accountId: owner },
            { role: 'staff', permissions: ['bookings'], accountId: staff },
            { role: 'staff', permissions: ['collection'], accountId: collector },
          ],
        }),
      } as never,
      {
        find: (filter: { _id: { $in: Types.ObjectId[] } }) => ({
          exec: async () =>
            people.filter((p) => filter._id.$in.some((id) => id.equals(p._id))),
        }),
      } as never,
      { send } as never,
    );
  }

  it('emails the owner and bookings staff once, without a phone number or a test name', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const alerts = alertsFor(send, { done: false });
    await alerts.requestReceived(booking as never);
    await alerts.requestReceived(booking as never);
    expect(send).toHaveBeenCalledTimes(2);
    const tos = send.mock.calls.map((c) => c[0].to).sort();
    expect(tos).toEqual(['owner@lab.test', 'staff@lab.test']);
    const params = send.mock.calls[0][0].params as string[];
    expect(params).toEqual(['K7Q2MX', '2026-12-02', 'morning', '2']);
    expect(params.join(' ')).not.toContain('9198');
    expect(params.join(' ')).not.toContain('Thyroid');
    expect(send.mock.calls[0][0].templateKey).toBe('lab_new_request');
  });

  it('looks up only unanswered requests in the 20 to 24 hour window', async () => {
    const now = new Date('2026-12-02T00:00:00Z');
    let filter: Record<string, unknown> = {};
    const alerts = alertsFor(jest.fn(), { done: false });
    (alerts as unknown as { bookings: unknown }).bookings = {
      find: (next: Record<string, unknown>) => {
        filter = next;
        return { sort: () => ({ limit: () => ({ exec: async () => [] }) }) };
      },
    };
    await alerts.warnExpiring(now);
    expect(filter).toEqual({
      status: 'requested',
      expiryWarnedAt: null,
      createdAt: {
        $lte: new Date('2026-12-01T04:00:00Z'),
        $gt: new Date('2026-12-01T00:00:00Z'),
      },
    });
  });

  it('does not throw when the email provider fails', async () => {
    const alerts = alertsFor(
      jest.fn().mockRejectedValue(new Error('down')),
      { done: false },
    );
    await expect(alerts.cancelled(booking as never)).resolves.toBeUndefined();
  });
});
