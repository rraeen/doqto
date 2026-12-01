import { Types } from 'mongoose';
import { PlatformProfileChangesService } from './platform-profile-changes.service';
import { UnitProfileService } from './unit-profile.service';

const reviewer = { id: new Types.ObjectId().toHexString() };
const live = {
  displayName: 'Dr Asha Rao',
  specialty: 'general_physician',
  qualifications: 'MBBS',
  registrationNumber: 'KMC-12345',
  registrationCouncil: 'Karnataka Medical Council',
  registrationYear: 2012,
  experienceYears: 12,
  city: 'Hubballi',
  state: 'Karnataka',
  pincode: '580020',
  address: '12 Main Road, Hubballi',
  consultationFeeRupees: 300,
};
const proposed = { ...live, displayName: 'Dr Asha R. Rao', consultationFeeRupees: 400 };

function waitingUnit() {
  return {
    _id: new Types.ObjectId(),
    organizationId: new Types.ObjectId(),
    kind: 'doctor' as const,
    name: live.displayName,
    status: 'verified',
    profile: { ...live },
    pendingChange: {
      profile: { ...proposed },
      status: 'pending' as 'pending' | 'rejected',
      submittedAt: new Date('2026-11-01T00:00:00.000Z'),
      reviewNote: undefined as string | undefined,
    },
  };
}

describe('PlatformProfileChangesService (VF-02)', () => {
  function setup() {
    const unit = waitingUnit();
    const units = {
      find: () => ({
        sort: () => ({ limit: () => ({ exec: async () => [] }) }),
      }),
      findOne: () => ({ exec: async () => unit }),
      findById: () => ({ exec: async () => unit }),
      updateOne: (_filter: unknown, update: { $set?: Record<string, unknown> }) => ({
        exec: async () => {
          for (const [key, value] of Object.entries(update.$set ?? {})) {
            if (key.startsWith('pendingChange.')) {
              const field = key.slice('pendingChange.'.length);
              (unit.pendingChange as Record<string, unknown>)[field] = value;
            }
          }
          return { matchedCount: 1 };
        },
      }),
      findOneAndUpdate: (
        _filter: unknown,
        update: { $set?: Record<string, unknown>; $unset?: Record<string, string> },
      ) => ({
        exec: async () => {
          const before = {
            profile: { ...unit.profile },
            name: unit.name,
            pendingChange: { ...unit.pendingChange },
          };
          if (update.$set?.profile) unit.profile = update.$set.profile as typeof unit.profile;
          if (typeof update.$set?.name === 'string') unit.name = update.$set.name;
          if (update.$unset && 'pendingChange' in update.$unset) delete (unit as { pendingChange?: unknown }).pendingChange;
          return before;
        },
      }),
    };
    const orgId = unit.organizationId;
    const ownerId = new Types.ObjectId();
    const organizations = {
      findById: () => ({
        exec: async () => ({ _id: orgId, ownerAccountId: ownerId, name: 'Rao' }),
      }),
    };
    const accounts = { findById: () => ({ exec: async () => ({ name: 'Asha', email: null, phone: null }) }) };
    const published: unknown[] = [];
    const service = new PlatformProfileChangesService(
      units as never,
      organizations as never,
      accounts as never,
      { record: async () => undefined } as never,
      { sync: async (next: unknown) => void published.push(next), setPhoto: async () => undefined } as never,
      { snapshot: async () => ({ profile: unit.profile, photoUrl: null }) } as never,
    );
    return { service, unit, published };
  }

  it('approve writes the change onto the live profile (VF-02)', async () => {
    const { service, unit, published } = setup();
    await service.decide(reviewer, unit._id.toHexString(), { decision: 'approve' });
    expect(unit.profile.displayName).toBe('Dr Asha R. Rao');
    expect(unit.profile.consultationFeeRupees).toBe(400);
    expect(unit.pendingChange).toBeUndefined();
    expect(published).toHaveLength(1);
  });

  it('reject keeps the live profile and stores the reason (VF-02)', async () => {
    const { service, unit, published } = setup();
    await service.decide(reviewer, unit._id.toHexString(), {
      decision: 'reject',
      note: 'The registration number does not match.',
    });
    expect(unit.profile.displayName).toBe('Dr Asha Rao');
    expect(unit.profile.consultationFeeRupees).toBe(300);
    expect(unit.pendingChange.status).toBe('rejected');
    expect(unit.pendingChange.reviewNote).toBe('The registration number does not match.');
    expect(published).toEqual([]);
  });

  it('shows the owner the rejection reason (VF-02)', async () => {
    const unit = waitingUnit();
    unit.pendingChange.status = 'rejected';
    (unit.pendingChange as { reviewNote?: string }).reviewNote = 'The registration number does not match.';
    const profiles = new UnitProfileService(
      { findById: () => ({ exec: async () => unit }) } as never,
      { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
      { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
      {} as never,
      {} as never,
    );
    const view = await profiles.view(unit as never);
    expect(view.current.profile).toMatchObject({ displayName: 'Dr Asha Rao' });
    expect(view.pending?.reviewNote).toBe('The registration number does not match.');
    expect(view.pending?.status).toBe('rejected');
  });
});
