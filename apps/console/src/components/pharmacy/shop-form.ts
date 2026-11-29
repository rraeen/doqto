import {
  PutPharmacyShopRequestSchema,
  type PharmacyDeliveryArea,
  type PharmacyHoursBlock,
  type PharmacyShop,
  type PutPharmacyShopRequest,
} from '@doqto/shared';

export interface ShopSession {
  start: string;
  end: string;
}

/** What the shop screens edit: every number and text is kept as typed, and checked on save. */
export interface ShopForm {
  name: string;
  /** The ten digits after +91. */
  phone: string;
  about: string;
  addressLine: string;
  area: string;
  city: string;
  state: string;
  pincode: string;
  lat: string;
  lng: string;
  gstNumber: string;
  /** Opening sessions for each day, index 0 (Sunday) to 6. An empty day is closed. */
  hours: ShopSession[][];
  deliveryEnabled: boolean;
  areaType: 'pincodes' | 'radius';
  /** PIN codes separated by commas, spaces or new lines. */
  pincodes: string;
  radiusKm: string;
  feeRupees: string;
  /** Empty: delivery is never free. */
  freeAboveRupees: string;
  minOrderRupees: string;
  etaMinutes: string;
  /** Empty: no cut-off. */
  cutoffTime: string;
  pickupEnabled: boolean;
  codEnabled: boolean;
}

/** Which input an error belongs to. */
export type ShopFormField =
  | 'name'
  | 'phone'
  | 'about'
  | 'addressLine'
  | 'area'
  | 'city'
  | 'state'
  | 'pincode'
  | 'location'
  | 'gstNumber'
  | 'hours'
  | 'pincodes'
  | 'radiusKm'
  | 'fee'
  | 'freeAbove'
  | 'minOrder'
  | 'eta'
  | 'cutoff'
  | 'pickup';

/** What is wrong (a key of the `err` texts of the shop screens). */
export type ShopErrorCode =
  | 'required'
  | 'tooLong'
  | 'phone'
  | 'pincode'
  | 'gst'
  | 'amount'
  | 'hoursEnd'
  | 'hoursOverlap'
  | 'hoursTime'
  | 'hoursMany'
  | 'pincodesNone'
  | 'pincodesRepeat'
  | 'pincodesMany'
  | 'radius'
  | 'location'
  | 'eta'
  | 'time'
  | 'oneWay'
  | 'invalid';
export type ShopFormErrors = Partial<Record<ShopFormField, ShopErrorCode>>;

export type ShopFormResult =
  { ok: true; request: PutPharmacyShopRequest } | { ok: false; errors: ShopFormErrors };

/** Monday first, as in the rest of the console. */
export const DAYS = [1, 2, 3, 4, 5, 6, 0] as const;

const rupeesText = (paise: number) => String(paise / 100);

/** The form for a saved shop. */
export function shopToForm(shop: PharmacyShop): ShopForm {
  const hours: ShopSession[][] = Array.from({ length: 7 }, () => []);
  for (const b of [...shop.hours].sort((a, c) => a.start.localeCompare(c.start))) {
    hours[b.day]?.push({ start: b.start, end: b.end });
  }
  const d = shop.delivery;
  return {
    name: shop.name,
    phone: shop.phone.replace(/^\+91/, ''),
    about: shop.about ?? '',
    addressLine: shop.addressLine,
    area: shop.area ?? '',
    city: shop.city,
    state: shop.state,
    pincode: shop.pincode,
    lat: shop.location ? String(shop.location.coordinates[1]) : '',
    lng: shop.location ? String(shop.location.coordinates[0]) : '',
    gstNumber: shop.gstNumber ?? '',
    hours,
    deliveryEnabled: d.enabled,
    areaType: d.area.type,
    pincodes: d.area.type === 'pincodes' ? d.area.pincodes.join(', ') : '',
    radiusKm: d.area.type === 'radius' ? String(d.area.radiusKm) : '',
    feeRupees: rupeesText(d.feePaise),
    freeAboveRupees: d.freeAbovePaise === null ? '' : rupeesText(d.freeAbovePaise),
    minOrderRupees: rupeesText(d.minOrderPaise),
    etaMinutes: String(d.etaMinutes),
    cutoffTime: d.cutoffTime ?? '',
    pickupEnabled: shop.pickupEnabled,
    codEnabled: shop.codEnabled,
  };
}

/** Rupees as typed ("49", "49.50") to paise; NaN when it is not an amount. */
export function rupeesToPaise(text: string): number {
  const v = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return Number.NaN;
  return Math.round(Number(v) * 100);
}

export function splitPincodes(text: string): string[] {
  return text.split(/[\s,;]+/).filter(Boolean);
}

const orNull = (v: string): string | null => (v.trim() === '' ? null : v.trim());

function numberOrNaN(text: string): number {
  const v = text.trim();
  return v === '' ? Number.NaN : Number(v);
}

const OWN_FIELDS: readonly ShopFormField[] = [
  'name',
  'phone',
  'about',
  'addressLine',
  'area',
  'city',
  'state',
  'pincode',
  'location',
  'gstNumber',
];

const DELIVERY_FIELDS: Record<string, ShopFormField> = {
  feePaise: 'fee',
  freeAbovePaise: 'freeAbove',
  minOrderPaise: 'minOrder',
  etaMinutes: 'eta',
  cutoffTime: 'cutoff',
};

function fieldOf(path: readonly PropertyKey[]): ShopFormField | undefined {
  const [a, b, c] = path;
  if (a === 'hours') return 'hours';
  if (a === 'delivery') {
    if (b === 'area') return c === 'radiusKm' ? 'radiusKm' : 'pincodes';
    return typeof b === 'string' ? DELIVERY_FIELDS[b] : undefined;
  }
  if (a === 'pickupEnabled') return 'pickup';
  return OWN_FIELDS.find((f) => f === a);
}

const DEFAULT_CODE: Record<ShopFormField, ShopErrorCode> = {
  name: 'required',
  phone: 'phone',
  about: 'tooLong',
  addressLine: 'required',
  area: 'tooLong',
  city: 'required',
  state: 'required',
  pincode: 'pincode',
  location: 'location',
  gstNumber: 'gst',
  hours: 'hoursTime',
  pincodes: 'pincodesNone',
  radiusKm: 'radius',
  fee: 'amount',
  freeAbove: 'amount',
  minOrder: 'amount',
  eta: 'eta',
  cutoff: 'time',
  pickup: 'oneWay',
};

function codeOf(field: ShopFormField, issue: { message: string; code: string }): ShopErrorCode {
  if (field === 'hours') {
    if (issue.message.includes('after start')) return 'hoursEnd';
    if (issue.message.includes('overlap')) return 'hoursOverlap';
    if (issue.code === 'too_big') return 'hoursMany';
  }
  if (field === 'pincodes') {
    if (issue.message.includes('repeat')) return 'pincodesRepeat';
    if (issue.code === 'too_big') return 'pincodesMany';
    if (issue.message.includes('6-digit')) return 'pincode';
  }
  const text: readonly ShopFormField[] = ['name', 'addressLine', 'city', 'state'];
  if (text.includes(field) && issue.code === 'too_big') return 'tooLong';
  return DEFAULT_CODE[field];
}

/**
 * Checks the form with the shared request schema and, when it passes, builds the request. Errors
 * come back by field so each message sits under its own input.
 */
export function formToRequest(form: ShopForm, shop: PharmacyShop): ShopFormResult {
  const hasPin = form.lat.trim() !== '' || form.lng.trim() !== '';
  const pincodes = splitPincodes(form.pincodes);
  let area: PharmacyDeliveryArea =
    form.areaType === 'radius'
      ? { type: 'radius', radiusKm: numberOrNaN(form.radiusKm) }
      : { type: 'pincodes', pincodes };
  // Delivery is off: its details are kept, so an empty area keeps the saved one instead of failing.
  const empty = area.type === 'pincodes' ? pincodes.length === 0 : form.radiusKm.trim() === '';
  if (!form.deliveryEnabled && empty) {
    const saved = shop.delivery.area;
    const usable = saved.type === 'radius' || saved.pincodes.length > 0;
    // A shop made from an application has no PIN codes yet: with delivery off, use the shop's own.
    area = usable ? saved : { type: 'pincodes', pincodes: [form.pincode.trim()] };
  }

  const hours: PharmacyHoursBlock[] = form.hours.flatMap((sessions, day) =>
    sessions.map((s) => ({ day, start: s.start, end: s.end })),
  );
  const candidate = {
    name: form.name,
    logoUrl: shop.logoUrl,
    phone: '+91' + form.phone.replace(/\s+/g, ''),
    about: orNull(form.about),
    addressLine: form.addressLine,
    area: orNull(form.area),
    city: form.city,
    state: form.state,
    pincode: form.pincode.trim(),
    location: hasPin
      ? { type: 'Point' as const, coordinates: [numberOrNaN(form.lng), numberOrNaN(form.lat)] }
      : null,
    gstNumber: orNull(form.gstNumber),
    hours,
    delivery: {
      enabled: form.deliveryEnabled,
      area,
      feePaise: rupeesToPaise(form.feeRupees),
      freeAbovePaise:
        form.freeAboveRupees.trim() === '' ? null : rupeesToPaise(form.freeAboveRupees),
      minOrderPaise: rupeesToPaise(form.minOrderRupees),
      etaMinutes: numberOrNaN(form.etaMinutes),
      cutoffTime: orNull(form.cutoffTime),
    },
    pickupEnabled: form.pickupEnabled,
    codEnabled: form.codEnabled,
  };
  const parsed = PutPharmacyShopRequestSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, request: parsed.data };
  const errors: ShopFormErrors = {};
  for (const issue of parsed.error.issues) {
    const field = fieldOf(issue.path);
    if (field && !errors[field]) errors[field] = codeOf(field, issue);
  }
  // An issue that matches no input still stops the save, so it must show somewhere.
  if (Object.keys(errors).length === 0) errors.name = 'invalid';
  return { ok: false, errors };
}

/** True when the form differs from what is saved (the save button wakes up). */
export function isDirty(form: ShopForm, shop: PharmacyShop): boolean {
  return JSON.stringify(form) !== JSON.stringify(shopToForm(shop));
}
