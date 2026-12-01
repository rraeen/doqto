import { Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { PlatformApplicationsService } from './platform-applications.service';
import { UnitRemovalService } from './unit-removal.service';

const reviewer = { id: new Types.ObjectId().toHexString() };

function unitRow(status: string) {
  return {
    _id: new Types.ObjectId(),
    organizationId: new Types.ObjectId(),
    kind: 'pharmacy' as const,
    name: 'City Medicals',
    status,
    profile: { storeName: 'City Medicals' },
    submittedAt: new Date('2026-11-01T00:00:00.000Z'),
  };
}

describe('PlatformApplicationsService decisions (VF-01)', () => {
  function setup(status = 'pending') {
    const unit = unitRow(status);
    const units = {
      findById: () => ({ exec: async () => unit }),
      findOneAndUpdate: (_filter: unknown, update: { $set?: Record<string, unknown> }) => ({
        exec: async () => {
          Object.assign(unit, update.$set);
          return unit;
        },
      }),
      find: () => ({
        sort: () => ({ limit: () => ({ exec: async () => [unit] }) }),
        exec: async () => [],
      }),
      aggregate: () => Promise.resolve([]),
    };
    const empty = { find: () => ({ exec: async () => [] }), findById: () => ({ exec: async () => null }) };
    const audits: unknown[] = [];
    const service = new PlatformApplicationsService(
      units as never,
      empty as never,
      empty as never,
      { remove: async () => undefined } as never,
      { record: async (entry: unknown) => void audits.push(entry) } as never,
      { assertPublishable: () => undefined, sync: async () => undefined } as never,
    );
    return { service, unit, audits };
  }

  it('refuses a reject reason shorter than 5 characters (VF-01)', async () => {
    const { service, unit } = setup();
    await expect(
      service.decide(reviewer, unit._id.toHexString(), { decision: 'reject', note: 'nope' }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(unit.status).toBe('pending');
  });
});

describe('deleting an application (VF-01)', () => {
  function models(orders: number) {
    const deleted: string[] = [];
    const units = {
      deleteOne: (filter: { _id: Types.ObjectId }) => ({
        exec: async () => {
          deleted.push(filter._id.toHexString());
          return { deletedCount: 1 };
        },
      }),
    };
    const counted = (n: number) => ({ countDocuments: () => ({ exec: async () => n }) });
    const gone = {
      findOne: () => ({ exec: async () => null }),
      deleteMany: () => ({ exec: async () => ({ deletedCount: 0 }) }),
      deleteOne: () => ({ exec: async () => ({ deletedCount: 0 }) }),
      updateMany: () => ({ exec: async () => ({}) }),
      countDocuments: () => ({ exec: async () => 0 }),
    };
    const removal = new UnitRemovalService(
      units as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      gone as never,
      counted(orders) as never,
      gone as never,
      gone as never,
      { record: async () => undefined } as never,
    );
    return { removal, deleted };
  }

  it('refuses to delete an application that is not rejected (VF-01)', async () => {
    const { removal, deleted } = models(0);
    const unit = unitRow('pending');
    await expect(removal.remove(reviewer, unit as never, ['rejected'], 'admin')).rejects.toBeInstanceOf(
      AppException,
    );
    expect(deleted).toEqual([]);
    expect(unit.status).toBe('pending');
  });

  it('deletes a rejected application when nothing depends on it (VF-01)', async () => {
    const { removal, deleted } = models(0);
    const unit = unitRow('rejected');
    await removal.remove(reviewer, unit as never, ['rejected'], 'admin');
    expect(deleted).toEqual([unit._id.toHexString()]);
  });

  it('leaves a rejected application that still has orders (VF-01)', async () => {
    const { removal, deleted } = models(1);
    const unit = unitRow('rejected');
    await expect(removal.remove(reviewer, unit as never, ['rejected'], 'admin')).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
    expect(deleted).toEqual([]);
    expect(unit.status).toBe('rejected');
  });
});
