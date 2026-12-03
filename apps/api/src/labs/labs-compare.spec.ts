import { Types } from 'mongoose';
import { LabsService } from './labs.service';

const query = <T>(value: T) => {
  const chain = { limit: () => chain, exec: async () => value };
  return chain;
};

// Extra money fields stand for whatever a lab pays Doqto: they must not move a row.
const lab = (name: string, cityLabel: string, money: Record<string, unknown> = {}) => ({
  _id: new Types.ObjectId(),
  unitId: new Types.ObjectId(),
  slug: name.toLowerCase(),
  name,
  cityLabel,
  homeCollection: true,
  ...money,
});

const cheap = lab('Cheap', 'Lucknow');
const local = lab('Local', 'Bareilly');
const payer = lab('Payer', 'Lucknow', { partnerFeePaise: 999_900, feePaid: true });
const labs = [payer, local, cheap];
const price = new Map([
  [cheap, 20_000],
  [local, 35_000],
  [payer, 50_000],
]);
const tests = labs.map((l) => ({
  _id: new Types.ObjectId(),
  unitId: l.unitId,
  name: 'Thyroid profile',
  pricePaise: price.get(l)!,
  homeCollection: l !== cheap,
}));

const none = undefined as never;
const service = new LabsService(
  { find: () => query(labs) } as never,
  none,
  { find: () => query(tests) } as never,
  none,
  none,
  none,
  none,
  none,
  none,
  none,
  none,
);

const names = async (sort: 'price' | 'nearest', city?: string) =>
  (await service.compare('thyroid', sort, city)).items.map((i) => i.labName);

describe('comparing a test across labs', () => {
  it('orders by price, whatever a lab pays', async () => {
    expect(await names('price')).toEqual(['Cheap', 'Local', 'Payer']);
    expect(await names('price', 'Bareilly')).toEqual(['Cheap', 'Local', 'Payer']);
  });

  it("puts the patient's city first, then orders by price", async () => {
    expect(await names('nearest', '  bareilly ')).toEqual(['Local', 'Cheap', 'Payer']);
    expect(await names('nearest', 'Lucknow')).toEqual(['Cheap', 'Payer', 'Local']);
    expect(await names('nearest')).toEqual(['Cheap', 'Local', 'Payer']);
  });

  it('lists lab, test, price, home collection and city, with no distance', async () => {
    const [first] = (await service.compare('thyroid')).items;
    expect(first).toMatchObject({
      labName: 'Cheap',
      testName: 'Thyroid profile',
      pricePaise: 20_000,
      homeCollection: false,
      city: 'Lucknow',
      distanceKm: null,
    });
  });
});
