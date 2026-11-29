import type { PharmacyShop } from '@doqto/shared';
import { describe, expect, it } from 'vitest';
import { mockGetShop } from '@/lib/api/pharmacy-shop-mock';
import { formToRequest, isDirty, rupeesToPaise, shopToForm, splitPincodes } from './shop-form';
import { shopEn, shopHi } from './shop-text';

async function shop(): Promise<PharmacyShop> {
  return mockGetShop('unit-test');
}

function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'string' ? [prefix + k] : keys(v as object, prefix + k + '.'),
  );
}

describe('shop form', () => {
  it('round-trips a saved shop to the same request', async () => {
    const s = await shop();
    const result = formToRequest(shopToForm(s), s);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.phone).toBe(s.phone);
      expect(result.request.delivery).toEqual(s.delivery);
      expect(result.request.hours).toHaveLength(s.hours.length);
    }
    expect(isDirty(shopToForm(s), s)).toBe(false);
  });

  it('turns rupees into paise and rejects anything else', () => {
    expect(rupeesToPaise('49')).toBe(4900);
    expect(rupeesToPaise('49.5')).toBe(4950);
    expect(rupeesToPaise(' 0 ')).toBe(0);
    expect(Number.isNaN(rupeesToPaise('-5'))).toBe(true);
    expect(Number.isNaN(rupeesToPaise('1.234'))).toBe(true);
    expect(Number.isNaN(rupeesToPaise(''))).toBe(true);
  });

  it('splits PIN codes on commas, spaces and new lines', () => {
    expect(splitPincodes('226001, 226002\n226003  226004;226005')).toHaveLength(5);
  });

  it('builds paise, a null free-above and a PIN code area', async () => {
    const s = await shop();
    const f = {
      ...shopToForm(s),
      feeRupees: '40.50',
      freeAboveRupees: '',
      pincodes: '226003 226004',
    };
    const r = formToRequest(f, s);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.request.delivery.feePaise).toBe(4050);
      expect(r.request.delivery.freeAbovePaise).toBeNull();
      expect(r.request.delivery.area).toEqual({ type: 'pincodes', pincodes: ['226003', '226004'] });
    }
  });

  it('reports each bad field under its own input', async () => {
    const s = await shop();
    const f = {
      ...shopToForm(s),
      name: '',
      phone: '12345',
      pincode: '12',
      gstNumber: 'nope',
      feeRupees: 'abc',
      etaMinutes: '1',
    };
    const r = formToRequest(f, s);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toMatchObject({
        name: 'required',
        phone: 'phone',
        pincode: 'pincode',
        gstNumber: 'gst',
        fee: 'amount',
        eta: 'eta',
      });
    }
  });

  it('refuses overlapping hours and a closing time before opening', async () => {
    const s = await shop();
    const base = shopToForm(s);
    const overlap = {
      ...base,
      hours: base.hours.map((d, i) =>
        i === 1
          ? [
              { start: '09:00', end: '13:00' },
              { start: '12:00', end: '18:00' },
            ]
          : d,
      ),
    };
    const a = formToRequest(overlap, s);
    expect(!a.ok && a.errors.hours).toBe('hoursOverlap');
    const backwards = {
      ...base,
      hours: base.hours.map((d, i) => (i === 1 ? [{ start: '18:00', end: '09:00' }] : d)),
    };
    const b = formToRequest(backwards, s);
    expect(!b.ok && b.errors.hours).toBe('hoursEnd');
  });

  it('checks the delivery area: radius needs a pin, PIN codes must be six digits and unique', async () => {
    const s = await shop();
    const base = shopToForm(s);
    const radius = formToRequest({ ...base, areaType: 'radius', radiusKm: '5' }, s);
    expect(!radius.ok && radius.errors.location).toBe('location');
    const pinned = formToRequest(
      { ...base, areaType: 'radius', radiusKm: '5', lat: '26.85', lng: '80.95' },
      s,
    );
    expect(pinned.ok).toBe(true);
    const far = formToRequest(
      { ...base, areaType: 'radius', radiusKm: '80', lat: '26.85', lng: '80.95' },
      s,
    );
    expect(!far.ok && far.errors.radiusKm).toBe('radius');
    const bad = formToRequest({ ...base, pincodes: '226001 12' }, s);
    expect(!bad.ok && bad.errors.pincodes).toBe('pincode');
    const twice = formToRequest({ ...base, pincodes: '226001 226001' }, s);
    expect(!twice.ok && twice.errors.pincodes).toBe('pincodesRepeat');
    const none = formToRequest({ ...base, pincodes: '' }, s);
    expect(!none.ok && none.errors.pincodes).toBe('pincodesNone');
  });

  it('needs delivery or pickup, and keeps the saved area when delivery is off and empty', async () => {
    const s = await shop();
    const base = shopToForm(s);
    const neither = formToRequest({ ...base, deliveryEnabled: false, pickupEnabled: false }, s);
    expect(!neither.ok && neither.errors.pickup).toBe('oneWay');
    const off = formToRequest({ ...base, deliveryEnabled: false, pincodes: '' }, s);
    expect(off.ok).toBe(true);
    if (off.ok) expect(off.request.delivery.area).toEqual(s.delivery.area);
  });

  it('has every English text in Hindi with the same placeholders', () => {
    expect(keys(shopHi).sort()).toEqual(keys(shopEn).sort());
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    const get = (m: object, k: string) =>
      k.split('.').reduce<unknown>((n, p) => (n as Record<string, unknown>)[p], m) as string;
    for (const k of keys(shopEn)) expect(ph(get(shopHi, k))).toEqual(ph(get(shopEn, k)));
  });
});
