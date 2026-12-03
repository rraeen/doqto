import { LabNumbersSchema, platformPermissionsFor } from '@doqto/shared';
import { Types } from 'mongoose';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { LabNumbersService } from './lab-numbers.service';

const lab = (name: string, address: string) => ({ unitId: new Types.ObjectId(), name, address });
const north = lab('North Lab', '1 Ring Road, Pune 411001');
const east = lab('East Lab', '4 Hill Road, Pune 411001');
const south = lab('South Lab', '9 Lake Road, Pune 411045');
const noPin = lab('Nowhere Lab', 'Behind the temple, Pune');
const outside = lab('Far Lab', '2 Station Road, Pune 411099');
const labs = [east, outside, north, noPin, south];

const zoneA = { _id: new Types.ObjectId(), name: 'Central', city: 'x', pincodes: ['411001'] };
const zoneB = { _id: new Types.ObjectId(), name: 'West', city: 'y', pincodes: ['411045'] };

const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 0, minute));
const booking = (of: typeof north, ...steps: [string, number][]) => ({
  unitId: of.unitId,
  status: steps[steps.length - 1]![0],
  statusHistory: steps.map(([status, minute]) => ({ status, at: at(minute) })),
  patientName: 'Asha Rao',
  patientPhone: '+919812345678',
  items: [{ name: 'Thyroid profile' }],
});

const bookings = [
  booking(north, ['requested', 0], ['accepted', 10], ['sample_collected', 500]),
  booking(north, ['requested', 0], ['expired', 1440]),
  // Moved before the lab answered: the wait starts again.
  booking(north, ['requested', 0], ['requested', 100], ['rejected', 130]),
  // Paid online: the wait starts when the lab can see it.
  booking(north, ['payment_pending', 0], ['requested', 5], ['accepted', 25]),
  // Never reached the lab.
  booking(north, ['payment_pending', 0], ['expired', 15]),
  booking(north, ['payment_pending', 0]),
  booking(east, ['requested', 0], ['accepted', 80]),
  booking(noPin, ['requested', 0], ['expired', 1440]),
  booking(outside, ['requested', 0], ['cancelled_by_patient', 3]),
];

const query = (rows: unknown[], selected: unknown[] = []) => {
  const chain = {
    select: (fields: unknown) => (selected.push(fields), chain),
    lean: () => chain,
    exec: async () => rows,
  };
  return chain;
};

function service() {
  const selected: unknown[] = [];
  const bookingModel = {
    find: (filter: { unitId?: { $in: unknown[] } }) => {
      const ids = filter.unitId?.$in.map(String);
      return query(
        bookings.filter((b) => !ids || ids.includes(String(b.unitId))),
        selected,
      );
    },
  };
  const scope = {
    areas: async () => [{ id: String(zoneB._id), city: '', pincodes: zoneB.pincodes }],
  };
  return {
    selected,
    numbers: new LabNumbersService(
      bookingModel as never,
      { find: () => query(labs) } as never,
      { find: () => query([zoneA, zoneB]) } as never,
      scope as never,
    ),
  };
}

const viewer = (extra: Partial<PlatformUser> = {}) =>
  ({
    id: 'v',
    roles: ['analyst'],
    permissions: platformPermissionsFor(['analyst']),
    ...extra,
  }) as PlatformUser;

describe('lab numbers for admin (LB-24)', () => {
  it('counts bookings, answer time and the expired share for each lab', async () => {
    const out = await service().numbers.read(viewer());
    expect(out.labs.map((l) => l.labName)).toEqual([
      'East Lab',
      'Far Lab',
      'North Lab',
      'Nowhere Lab',
      'South Lab',
    ]);
    expect(out.labs[2]).toEqual({
      unitId: String(north.unitId),
      labName: 'North Lab',
      zoneId: String(zoneA._id),
      zoneName: 'Central',
      bookingCount: 4,
      averageAnswerMinutes: 20,
      expiredCount: 1,
      expiredPercent: 25,
    });
    expect(out.labs[4]).toMatchObject({
      zoneName: 'West',
      bookingCount: 0,
      averageAnswerMinutes: null,
      expiredPercent: null,
    });
  });

  it('totals each zone from its bookings and puts labs with no zone in one row', async () => {
    const out = await service().numbers.read(viewer());
    expect(out.zones.map((z) => z.zoneId)).toEqual(['none', String(zoneA._id), String(zoneB._id)]);
    // Far Lab (PIN in no zone) and Nowhere Lab (no PIN).
    expect(out.zones[0]).toEqual({
      zoneId: 'none',
      zoneName: '',
      bookingCount: 2,
      averageAnswerMinutes: null,
      expiredCount: 1,
      expiredPercent: 50,
    });
    // (10 + 30 + 20 + 80) / 4, not the mean of the two lab means.
    expect(out.zones[1]).toMatchObject({
      bookingCount: 5,
      averageAnswerMinutes: 35,
      expiredPercent: 20,
    });
  });

  it('shows a person limited to zones only the labs in them', async () => {
    const out = await service().numbers.read(
      viewer({ scope: { mode: 'scoped', zoneIds: [String(zoneB._id)], shopUnitIds: [] } }),
    );
    expect(out.labs.map((l) => l.labName)).toEqual(['South Lab']);
    expect(out.zones.map((z) => z.zoneName)).toEqual(['West']);
  });

  it('never reads or returns a patient name, phone or test name', async () => {
    const { numbers, selected } = service();
    const out = await numbers.read(viewer());
    expect(selected).toContain('unitId status statusHistory.status statusHistory.at');
    expect(selected.join(' ')).not.toMatch(/patient|items/);
    expect(JSON.stringify(out)).not.toMatch(/Asha|9812345678|Thyroid/);
    expect(LabNumbersSchema.parse(out)).toEqual(out);
  });
});
