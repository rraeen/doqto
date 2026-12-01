import { Types } from 'mongoose';
import { ZonesService } from './zones.service';

const oid = () => new Types.ObjectId();
const zoneDoc = (over: Record<string, unknown> = {}) => {
  const d: Record<string, unknown> = {
    _id: oid(),
    name: 'Central',
    city: 'Lucknow',
    pincodes: ['226001'],
    active: true,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    updatedAt: new Date('2026-11-02T00:00:00Z'),
    ...over,
  };
  d.set = jest.fn((v: Record<string, unknown>) => Object.assign(d, v));
  d.save = jest.fn().mockResolvedValue(d);
  d.deleteOne = jest.fn().mockResolvedValue(undefined);
  return d as any;
};
const exec = <T>(v: T) => ({ exec: () => Promise.resolve(v) });
const admin = { id: 'admin1' };
const body = { name: 'North', city: 'Lucknow', pincodes: ['226010', '226011'], active: true };

function setup() {
  const zones: any = {
    find: jest.fn(() => ({ sort: () => exec([]) })),
    findById: jest.fn(() => exec(null)),
    findOne: jest.fn(() => exec(null)),
    exists: jest.fn().mockResolvedValue(null),
    create: jest.fn(async (v) => zoneDoc(v)),
  };
  const shopChain = () => {
    const c: any = {};
    c.select = () => c;
    c.limit = () => c;
    c.lean = () => c;
    c.exec = () => Promise.resolve([]);
    return c;
  };
  const shops: any = {
    countDocuments: jest.fn(() => exec(0)),
    find: jest.fn(() => shopChain()),
  };
  const accounts: any = { countDocuments: jest.fn(() => exec(0)) };
  const orders: any = { countDocuments: jest.fn(() => exec(0)) };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  return { zones, shops, accounts, orders, audit, svc: new ZonesService(zones, shops, audit, accounts, orders) };
}

describe('ZonesService', () => {
  it('creates a zone and audits it', async () => {
    const { svc, zones, audit } = setup();
    const z = await svc.create(admin, body);
    expect(zones.create).toHaveBeenCalledWith({ ...body, nameKey: 'north' });
    expect(z).toMatchObject({ name: 'North', shopCount: 0, pincodes: body.pincodes });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'zone.create', actorUserId: 'admin1' }),
    );
  });

  it('rejects a duplicate name regardless of case', async () => {
    const { svc, zones, audit } = setup();
    zones.exists.mockResolvedValue({ _id: oid() });
    await expect(svc.create(admin, { ...body, name: 'NORTH' })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(zones.exists).toHaveBeenCalledWith({ nameKey: 'north' });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('names the other zone on a PIN code clash', async () => {
    const { svc, zones } = setup();
    zones.findOne.mockReturnValue(exec(zoneDoc({ name: 'East', pincodes: ['226011'] })));
    const err: any = await svc.create(admin, body).catch((e) => e);
    expect(err.code).toBe('CONFLICT');
    expect(err.message).toContain('East');
    expect(err.message).toContain('226011');
    expect(zones.create).not.toHaveBeenCalled();
  });

  it('update excludes itself from clash checks and audits', async () => {
    const { svc, zones, audit } = setup();
    const doc = zoneDoc({ pincodes: ['226010'] });
    zones.findById.mockReturnValue(exec(doc));
    const z = await svc.update(admin, doc._id.toHexString(), body);
    expect(zones.exists).toHaveBeenCalledWith({ _id: { $ne: doc._id }, nameKey: 'north' });
    expect(zones.findOne).toHaveBeenCalledWith({
      _id: { $ne: doc._id },
      pincodes: { $in: body.pincodes },
    });
    expect(doc.save).toHaveBeenCalled();
    expect(z.name).toBe('North');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'zone.update' }));
  });

  it('deletes a zone with no shops and audits', async () => {
    const { svc, zones, audit } = setup();
    const doc = zoneDoc();
    zones.findById.mockReturnValue(exec(doc));
    await expect(svc.remove(admin, doc._id.toHexString())).resolves.toEqual({ deleted: true });
    expect(doc.deleteOne).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'zone.delete' }));
  });

  it('refuses to delete a zone in use, with shopCount', async () => {
    const { svc, zones, shops, audit } = setup();
    const doc = zoneDoc();
    zones.findById.mockReturnValue(exec(doc));
    shops.countDocuments.mockReturnValue(exec(3));
    const err: any = await svc.remove(admin, doc._id.toHexString()).catch((e) => e);
    expect(err.code).toBe('CONFLICT');
    expect(err.details).toEqual({ shopCount: 3, peopleCount: 0 });
    expect(err.message).toContain('3 pharmacy shops');
    expect(err.message).not.toContain('people');
    expect(shops.countDocuments).toHaveBeenCalledWith({ pincode: { $in: doc.pincodes } });
    expect(doc.deleteOne).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('refuses to delete a zone that people still use, and names them', async () => {
    const { svc, zones, accounts, audit } = setup();
    const doc = zoneDoc();
    zones.findById.mockReturnValue(exec(doc));
    accounts.countDocuments.mockReturnValue(exec(2));
    const err: any = await svc.remove(admin, doc._id.toHexString()).catch((e) => e);
    expect(err.code).toBe('CONFLICT');
    expect(err.message).toContain('2 people');
    expect(err.details).toEqual({ shopCount: 0, peopleCount: 2 });
    expect(doc.deleteOne).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('lists zones with shop, people and open-order counts', async () => {
    const { svc, zones, shops } = setup();
    zones.find.mockReturnValue({ sort: () => exec([zoneDoc(), zoneDoc({ name: 'B' })]) });
    shops.countDocuments.mockReturnValue(exec(4));
    const r = await svc.list();
    expect(r.items).toHaveLength(2);
    expect(r.items[0]!.shopCount).toBe(4);
  });

  it('treats an invalid id as not found', async () => {
    const { svc, zones } = setup();
    await expect(svc.update(admin, 'nope', body)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(svc.remove(admin, 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(zones.findById).not.toHaveBeenCalled();
  });
});
