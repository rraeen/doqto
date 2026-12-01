import { Types } from 'mongoose';
import { PlatformApplicationsService } from './platform-applications.service';
import { cityFrom, matchesArea, pinFrom, unrestricted, zoneIdForPincode } from './platform-scope';

const zoneA = 'a'.repeat(24);
const areas = [{ id: zoneA, city: 'Lucknow', pincodes: ['226001'] }];
const scoped = {
  id: 'verifier-1',
  name: 'Vera',
  roles: ['verifier'],
  scope: { mode: 'scoped' as const, zoneIds: [zoneA], shopUnitIds: [] as string[] },
};

describe('platform scope (ZN-02, ZN-03, ZN-04)', () => {
  it('joins a PIN to the zone that owns it, and leaves an unknown PIN with no zone', () => {
    expect(zoneIdForPincode('226001', areas)).toBe(zoneA);
    expect(zoneIdForPincode('110001', areas)).toBeNull();
    expect(zoneIdForPincode('', areas)).toBeNull();
  });

  it('reads a PIN and a city out of an application profile', () => {
    expect(pinFrom({ address: '12 Civil Lines, Bareilly 243001' })).toBe('243001');
    expect(cityFrom({ city: 'Lucknow' })).toBe('Lucknow');
  });

  it('a scoped person sees their zone and an extra shop, and an empty scope sees nothing', () => {
    expect(matchesArea(scoped, { pincode: '226001' }, areas)).toBe(true);
    expect(matchesArea(scoped, { city: 'lucknow' }, areas)).toBe(true);
    expect(matchesArea(scoped, { pincode: '110001', city: 'Delhi' }, areas)).toBe(false);
    const shop = 'b'.repeat(24);
    const withShop = {
      ...scoped,
      scope: { mode: 'scoped' as const, zoneIds: [zoneA], shopUnitIds: [shop] },
    };
    expect(matchesArea(withShop, { unitId: shop, city: 'Delhi' }, areas)).toBe(true);
    const empty = { roles: ['verifier'], scope: { mode: 'scoped' as const, zoneIds: [], shopUnitIds: [] } };
    expect(matchesArea(empty, { pincode: '226001' }, areas)).toBe(false);
    expect(unrestricted({ roles: ['super_admin'], scope: empty.scope })).toBe(true);
    expect(unrestricted({ roles: ['finance'], scope: { mode: 'all', zoneIds: [], shopUnitIds: [] } })).toBe(
      true,
    );
  });
});

describe('application lists follow the zone (ZN-04)', () => {
  it('counts and opens only the caller’s zones, and another city’s request is not found', async () => {
    const mine = {
      _id: new Types.ObjectId(),
      organizationId: new Types.ObjectId(),
      kind: 'pharmacy' as const,
      name: 'City Medicals',
      status: 'pending' as const,
      profile: { city: 'Lucknow', pincode: '226001' },
      submittedAt: new Date('2026-11-01T00:00:00.000Z'),
    };
    const other = {
      ...mine,
      _id: new Types.ObjectId(),
      name: 'Delhi Medicals',
      profile: { city: 'Delhi', pincode: '110001' },
    };
    const units = {
      find: () => ({
        sort: () => ({ exec: async () => [mine, other] }),
      }),
      findById: (id: Types.ObjectId) => ({
        exec: async () => (String(id) === other._id.toHexString() ? other : null),
      }),
    };
    const empty = { find: () => ({ exec: async () => [] }), findById: () => ({ exec: async () => null }) };
    const scope = { areas: async () => areas };
    const service = new PlatformApplicationsService(
      units as never,
      empty as never,
      empty as never,
      { remove: async () => undefined } as never,
      { record: async () => undefined } as never,
      { assertPublishable: () => undefined, sync: async () => undefined } as never,
      scope as never,
    );
    const list = await service.list({}, scoped);
    expect(list.items.map((i) => i.name)).toEqual(['City Medicals']);
    expect(list.counts.pending).toBe(1);
    expect(list.counts.verified).toBe(0);
    await expect(service.detail(other._id.toHexString(), scoped)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });
});
