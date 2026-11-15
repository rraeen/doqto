import {
  DOCTOR_SORTS,
  DoctorSearchQuerySchema,
  ENDPOINTS,
  FAVOURITES_MAX,
  FavouriteListSchema,
} from './index';

describe('doctor search: sort and filters (contract 6.22.0)', () => {
  it('accepts every documented sort and each filter', () => {
    for (const sort of DOCTOR_SORTS) {
      expect(DoctorSearchQuerySchema.safeParse({ sort }).success).toBe(true);
    }
    const parsed = DoctorSearchQuerySchema.parse({
      maxFee: '50000',
      language: 'Hindi',
      gender: 'female',
      minExperience: '10',
      availableToday: 'true',
    });
    expect(parsed).toMatchObject({
      maxFee: 50000,
      language: 'Hindi',
      gender: 'female',
      minExperience: 10,
      availableToday: true,
    });
  });

  it('there is no way to sort by, or filter on, what a doctor pays', () => {
    expect(DOCTOR_SORTS).toEqual(['best', 'nearest', 'rating', 'fee']);
    for (const bad of [
      { sort: 'payment' },
      { sort: 'bookingFee' },
      { sort: 'sponsored' },
      { sponsored: 'true' },
      { boost: '1' },
    ]) {
      expect(DoctorSearchQuerySchema.safeParse(bad).success).toBe(false);
    }
  });

  it('rejects values that make no sense', () => {
    for (const bad of [
      { maxFee: '-1' },
      { maxFee: 'free' },
      { minExperience: '0' },
      { minExperience: '99' },
      { gender: 'robot' },
      { availableToday: 'yes' },
      { language: 'x' },
    ]) {
      expect(DoctorSearchQuerySchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('saved doctors (contract 6.22.0)', () => {
  it('has its own endpoints and a sensible limit', () => {
    expect(ENDPOINTS.myFavourites).toBe('/me/favourites');
    expect(ENDPOINTS.myFavourite('abc')).toBe('/me/favourites/abc');
    expect(FAVOURITES_MAX).toBe(100);
  });

  it('an empty list is valid and a bad item is not', () => {
    expect(FavouriteListSchema.safeParse({ items: [] }).success).toBe(true);
    expect(FavouriteListSchema.safeParse({ items: [{ id: 'nope' }] }).success).toBe(false);
  });
});

describe('hospitals and clinics (public)', () => {
  it('has the list, page and search endpoints', () => {
    expect(ENDPOINTS.facilities).toBe('/facilities');
    expect(ENDPOINTS.facility('sunrise-hospital-agra')).toBe('/facilities/sunrise-hospital-agra');
    expect(ENDPOINTS.search).toBe('/search');
  });
});
