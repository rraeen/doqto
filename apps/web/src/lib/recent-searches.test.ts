import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearRecentSearches,
  readRecentSearches,
  RECENT_SEARCHES_KEY,
  RECENT_SEARCHES_MAX,
  rememberSearch,
} from './recent-searches';

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe('recent searches', () => {
  let store: ReturnType<typeof memory>;
  beforeEach(() => {
    store = memory();
  });

  it('starts empty and keeps the newest first', () => {
    expect(readRecentSearches(store)).toEqual([]);
    rememberSearch({ city: 'Bareilly', specialty: '', q: '' }, store);
    rememberSearch({ city: '', specialty: 'dermatology', q: '' }, store);
    expect(readRecentSearches(store).map((s) => s.city || s.specialty)).toEqual([
      'dermatology',
      'Bareilly',
    ]);
  });

  it('repeating a search moves it to the top without a duplicate (case does not matter)', () => {
    rememberSearch({ city: 'Bareilly', specialty: '', q: '' }, store);
    rememberSearch({ city: 'Agra', specialty: '', q: '' }, store);
    rememberSearch({ city: 'bareilly', specialty: '', q: '' }, store);
    expect(readRecentSearches(store).map((s) => s.city)).toEqual(['bareilly', 'Agra']);
  });

  it(`keeps only the last ${RECENT_SEARCHES_MAX}`, () => {
    for (let i = 0; i < 9; i++) rememberSearch({ city: `City ${i}`, specialty: '', q: '' }, store);
    const list = readRecentSearches(store);
    expect(list).toHaveLength(RECENT_SEARCHES_MAX);
    expect(list[0]!.city).toBe('City 8');
  });

  it('an empty search is not kept', () => {
    rememberSearch({ city: '  ', specialty: '', q: '' }, store);
    expect(readRecentSearches(store)).toEqual([]);
  });

  it('clearing removes them all', () => {
    rememberSearch({ city: 'Agra', specialty: '', q: '' }, store);
    clearRecentSearches(store);
    expect(readRecentSearches(store)).toEqual([]);
  });

  it('damaged or hand-edited storage is read as empty or cleaned, never an error', () => {
    store.setItem(RECENT_SEARCHES_KEY, '{not json');
    expect(readRecentSearches(store)).toEqual([]);
    store.setItem(RECENT_SEARCHES_KEY, '{"a":1}');
    expect(readRecentSearches(store)).toEqual([]);
    store.setItem(
      RECENT_SEARCHES_KEY,
      JSON.stringify([null, 5, { city: 7 }, { city: 'Agra', q: 'x'.repeat(500) }, {}]),
    );
    const list = readRecentSearches(store);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ city: 'Agra' });
    expect(list[0]!.q).toHaveLength(60);
  });

  it('a storage that refuses writes does not break searching', () => {
    const blocked = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(() => rememberSearch({ city: 'Agra', specialty: '', q: '' }, blocked)).not.toThrow();
  });
});
