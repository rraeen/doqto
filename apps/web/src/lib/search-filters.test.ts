import { describe, expect, it } from 'vitest';
import {
  activeFilterCount,
  NO_FILTERS,
  readFilters,
  toApiParams,
  writeFilters,
} from './search-filters';

const read = (query: string) => readFilters(new URLSearchParams(query));
const write = (f: Parameters<typeof writeFilters>[1]) => {
  const sp = new URLSearchParams();
  writeFilters(sp, f);
  return sp.toString();
};

describe('search filters in the link', () => {
  it('no filters is an empty link and the default sort', () => {
    expect(read('')).toEqual(NO_FILTERS);
    expect(write(NO_FILTERS)).toBe('');
    expect(activeFilterCount(NO_FILTERS)).toBe(0);
  });

  it('writes and reads every filter back', () => {
    const f = {
      sort: 'fee' as const,
      maxFee: 500,
      language: 'Hindi',
      gender: 'female' as const,
      minExperience: 10,
      availableToday: true,
    };
    const query = write(f);
    expect(query).toBe('sort=fee&fee=500&lang=Hindi&gender=female&exp=10&today=1');
    expect(read(query)).toEqual(f);
    expect(activeFilterCount(f)).toBe(5);
  });

  it('a value that is not allowed is ignored, never an error', () => {
    expect(read('sort=payment&fee=7&lang=Klingon&gender=robot&exp=3&today=yes')).toEqual(
      NO_FILTERS,
    );
    expect(read('fee=abc&exp=')).toEqual(NO_FILTERS);
    expect(read('fee=-1&exp=1e3')).toEqual(NO_FILTERS);
  });

  it('the sort alone is not counted as a filter', () => {
    expect(activeFilterCount({ ...NO_FILTERS, sort: 'rating' })).toBe(0);
  });

  it('turns rupees into paise for the API and drops what is not set', () => {
    expect(toApiParams(NO_FILTERS, false)).toEqual({});
    expect(
      toApiParams({ ...NO_FILTERS, maxFee: 500, availableToday: true, gender: 'male' }, false),
    ).toEqual({ maxFee: 50000, availableToday: 'true', gender: 'male' });
  });

  it('"nearest" needs a location: without one the API is asked for the default order', () => {
    expect(toApiParams({ ...NO_FILTERS, sort: 'nearest' }, false)).toEqual({});
    expect(toApiParams({ ...NO_FILTERS, sort: 'nearest' }, true)).toEqual({ sort: 'nearest' });
  });
});
