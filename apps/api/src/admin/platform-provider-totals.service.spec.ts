import { Types } from 'mongoose';
import { PlatformDoctorsService } from './platform-doctors.service';
import { PlatformProviderTotalsService } from './platform-provider-totals.service';

const oid = () => new Types.ObjectId();
const found = (rows: unknown[]) => ({
  find: jest.fn(() => ({ select: () => ({ lean: () => ({ exec: async () => rows }) }) })),
});
const everyone = { id: String(oid()), roles: ['analyst'] };
const limited = (shopUnitIds: string[] = []) => ({
  id: String(oid()),
  roles: ['analyst'],
  scope: { mode: 'scoped', zoneIds: ['z1'], shopUnitIds },
});

function unit(kind: string, status: string, pincode: string) {
  return { _id: oid(), kind, status, profile: { pincode } };
}

function build(
  units: unknown[],
  {
    labs = [] as unknown[],
    shops = [] as unknown[],
    facilities = [] as unknown[],
    visible = 'all' as 'all' | string[],
  } = {},
) {
  const doctors = {
    count: jest.fn(async (_user: unknown, status?: string) =>
      status === 'pending' ? 2 : status === 'verified' ? 3 : status === 'suspended' ? 1 : 7,
    ),
  };
  const scope = {
    areas: jest.fn(async () => [{ id: 'z1', city: 'Lucknow', pincodes: ['226001'] }]),
    visibleUnitIds: jest.fn(async () => visible),
  };
  const unitModel = found(units);
  const service = new PlatformProviderTotalsService(
    unitModel as never,
    found(labs) as never,
    found(shops) as never,
    scope as never,
    doctors as never,
    found(facilities) as never,
  );
  return { service, doctors, unitModel };
}

describe('provider totals (AD-07)', () => {
  it('counts each kind by status; a hidden lab and a suspended shop count as suspended', async () => {
    const hiddenLab = unit('lab', 'verified', '226001');
    const stopped = unit('pharmacy', 'verified', '226001');
    const shut = unit('facility', 'verified', '110001');
    const { service, unitModel } = build(
      [
        unit('facility', 'pending', '226001'),
        unit('facility', 'verified', '110001'),
        unit('facility', 'suspended', '110001'),
        unit('facility', 'rejected', '110001'),
        shut,
        hiddenLab,
        unit('lab', 'verified', '110001'),
        stopped,
        unit('pharmacy', 'pending', '110001'),
      ],
      {
        labs: [{ unitId: hiddenLab._id, city: 'lucknow', adminHiddenAt: new Date() }],
        shops: [{ unitId: stopped._id, suspendedAt: new Date() }],
        facilities: [{ unitId: shut._id }],
      },
    );
    expect(await service.read(everyone as never)).toEqual({
      doctors: { total: 7, pending: 2, verified: 3, suspended: 1 },
      clinics: { total: 5, pending: 1, verified: 1, suspended: 2 },
      labs: { total: 2, pending: 0, verified: 1, suspended: 1 },
      pharmacies: { total: 2, pending: 1, verified: 0, suspended: 1 },
    });
    expect(unitModel.find).toHaveBeenCalledWith({
      kind: { $in: ['facility', 'lab', 'pharmacy'] },
      status: { $ne: 'draft' },
    });
  });

  it('counts only the zones of a limited person, by the rule of each list', async () => {
    const listedLab = unit('lab', 'verified', '110001');
    const shopIn = unit('pharmacy', 'verified', '110001');
    const shopOut = unit('pharmacy', 'verified', '226001');
    const named = unit('facility', 'verified', '110001');
    const { service, doctors } = build(
      [
        unit('facility', 'pending', '226001'),
        unit('facility', 'pending', '110001'),
        named,
        listedLab,
        unit('lab', 'pending', '110001'),
        shopIn,
        shopOut,
      ],
      // The listing's address wins over what the application said.
      {
        labs: [{ unitId: listedLab._id, city: 'delhi', address: '1 Road 226001' }],
        visible: [String(shopIn._id)],
      },
    );
    const user = limited([String(named._id)]);
    const out = await service.read(user as never);
    expect(out.clinics).toEqual({ total: 2, pending: 1, verified: 1, suspended: 0 });
    expect(out.labs).toEqual({ total: 1, pending: 0, verified: 1, suspended: 0 });
    expect(out.pharmacies).toEqual({ total: 1, pending: 0, verified: 1, suspended: 0 });
    expect(doctors.count).toHaveBeenCalledWith(user, undefined);
  });

  it('counts doctors with the zone rule of the doctors list: nothing assigned matches nothing', async () => {
    const countDocuments = jest.fn(() => ({ exec: async () => 0 }));
    const doctors = new PlatformDoctorsService(
      { countDocuments } as never,
      ...([{}, {}, {}, {}, {}, {}, { areas: async () => [] }, {}, {}] as [
        never,
        never,
        never,
        never,
        never,
        never,
        never,
        never,
        never,
      ]),
    );
    await doctors.count(limited() as never, 'suspended');
    expect(countDocuments).toHaveBeenCalledWith({
      $and: [{ _id: { $in: [] } }, { adminSuspendedAt: { $ne: null } }],
    });
  });
});
