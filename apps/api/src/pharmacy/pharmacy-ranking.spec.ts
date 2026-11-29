import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareShops, rankShops, type ShopRankInput } from './pharmacy-ranking';

const shop = (id: string, name: string, distanceKm: number | null, open = true): ShopRankInput => ({
  id,
  name,
  distanceKm,
  open,
});

describe('shop ranking: distance and availability only (ADR 0008, 0011)', () => {
  it('orders nearest first, then those with no distance, by name', () => {
    const ids = rankShops([
      shop('d', 'Zeta', null),
      shop('b', 'Beta', 2.5),
      shop('a', 'Alpha', 0.4),
      shop('c', 'Aardvark', null),
    ]);
    expect(ids).toEqual(['a', 'b', 'c', 'd']);
  });

  it('at the same distance an open shop comes first, then name, then id', () => {
    expect(
      rankShops([shop('1', 'B', 1, false), shop('2', 'C', 1, true), shop('3', 'A', 1, false)]),
    ).toEqual(['2', '3', '1']);
    expect(rankShops([shop('y', 'Same', 1), shop('x', 'Same', 1)])).toEqual(['x', 'y']);
  });

  it('a nearer closed shop still comes before a farther open one (distance leads)', () => {
    expect(rankShops([shop('far', 'A', 5, true), shop('near', 'B', 1, false)])).toEqual([
      'near',
      'far',
    ]);
  });

  it('money fields cannot be passed in and cannot change the order', () => {
    const base = [shop('a', 'Alpha', 3), shop('b', 'Beta', 1), shop('c', 'Gamma', 2)];
    // @ts-expect-error The input type has no commission or payment field.
    rankShops([{ ...base[0]!, commissionPercent: 99 }]);
    // @ts-expect-error The input type has no commission or payment field.
    rankShops([{ ...base[0]!, paymentBoost: 1 }]);

    const plain = rankShops(base);
    const loaded = rankShops(
      base.map((s, i) => ({
        ...s,
        commissionPercent: [0, 50, 100][i],
        paidPlacement: i === 0,
        payment: { settled: 1e9 },
      })) as unknown as ShopRankInput[],
    );
    expect(loaded).toEqual(plain);
    expect(compareShops(base[0]!, base[1]!)).toBeGreaterThan(0);
  });

  it('the ranking and public service sources never touch commission or payments', () => {
    for (const file of ['pharmacy-ranking.ts', 'pharmacy-public.service.ts']) {
      const src = readFileSync(join(__dirname, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      // The only mention allowed is dropping the field from the query.
      expect(src.replace(/-commissionPercent/g, '')).not.toMatch(/commission|payments?\b|boost/i);
      expect(src).not.toMatch(/from '\.\.\/payments/);
    }
  });
});
