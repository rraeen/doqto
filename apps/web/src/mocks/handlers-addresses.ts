import {
  CreatePharmacyAddressRequestSchema,
  ENDPOINTS,
  MY_ADDRESSES_MAX,
  PharmacyAddressListSchema,
  PharmacyAddressSchema,
  UpdatePharmacyAddressRequestSchema,
  type PharmacyAddress,
} from '@doqto/shared';
import { delay, http, HttpResponse } from 'msw';
import { env } from '@/lib/env';
import * as db from './db';
import { apiError, ok, parseBody, unauthenticated, url } from './respond';

/**
 * Mock address book (PH-42). Same rules as the API: the first address is the default, making
 * another the default clears the old one, turning the default off directly is refused, deleting
 * the default promotes the newest other, and the 11th address is a conflict. Kept in
 * localStorage so it survives a page reload. Answers 404 when the pharmacy flag is off.
 */

const KEY = 'doqto_mock_pharmacy_addresses';

function load(): Map<string, PharmacyAddress[]> {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
    return new Map(raw ? (JSON.parse(raw) as [string, PharmacyAddress[]][]) : []);
  } catch {
    return new Map();
  }
}

let book = load();
let counter = 1;

function save() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify([...book]));
  } catch {
    // Storage blocked: addresses still work until the page is reloaded.
  }
}

/** Empties every address book. Tests call this between cases. */
export function resetAddressMock() {
  book = new Map();
  save();
}

const off = () => apiError(404, 'NOT_FOUND', 'Not found');

function requireUser() {
  const user = db.sessionUser();
  return user ? { user, error: undefined } : { user: undefined, error: unauthenticated() };
}

/** Default first, then newest first. */
function sorted(items: PharmacyAddress[]): PharmacyAddress[] {
  return [...items].sort(
    (a, b) =>
      Number(b.isDefault) - Number(a.isDefault) ||
      Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
      b.id.localeCompare(a.id),
  );
}

const newId = () =>
  (0x7000 + counter++).toString(16).padStart(8, '0') + Date.now().toString(16).padStart(16, '0');

export const handlersAddresses = [
  http.get(url(ENDPOINTS.myAddresses), async () => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    await delay(120);
    return ok(PharmacyAddressListSchema, { items: sorted(book.get(auth.user.id) ?? []) });
  }),

  http.post(url(ENDPOINTS.myAddresses), async ({ request }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    const body = await parseBody(request, CreatePharmacyAddressRequestSchema);
    if (body.error) return body.error;
    await delay(150);
    const mine = book.get(auth.user.id) ?? [];
    if (mine.length >= MY_ADDRESSES_MAX) {
      return apiError(
        409,
        'CONFLICT',
        `You can save up to ${MY_ADDRESSES_MAX} addresses. Delete one first.`,
      );
    }
    const now = new Date().toISOString();
    const makeDefault = mine.length === 0 || body.data.isDefault;
    const created: PharmacyAddress = {
      id: newId(),
      label: body.data.label,
      name: body.data.name,
      phone: body.data.phone,
      line1: body.data.line1,
      line2: body.data.line2 ?? null,
      city: body.data.city,
      state: body.data.state,
      pincode: body.data.pincode,
      location: body.data.location ?? null,
      isDefault: makeDefault,
      createdAt: now,
      updatedAt: now,
    };
    const rest = makeDefault ? mine.map((a) => ({ ...a, isDefault: false })) : mine;
    book.set(auth.user.id, [...rest, created]);
    save();
    return ok(PharmacyAddressSchema, created, 201);
  }),

  http.patch(url(ENDPOINTS.myAddress(':id')), async ({ params, request }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    const body = await parseBody(request, UpdatePharmacyAddressRequestSchema);
    if (body.error) return body.error;
    await delay(150);
    const mine = book.get(auth.user.id) ?? [];
    const found = mine.find((a) => a.id === String(params.id));
    if (!found) return apiError(404, 'NOT_FOUND', 'Address not found');
    if (body.data.isDefault === false && found.isDefault) {
      return apiError(400, 'VALIDATION_FAILED', 'Some fields are invalid', {
        issues: [{ path: 'isDefault', message: 'Make another address the default instead' }],
      });
    }
    const { isDefault, location, ...fields } = body.data;
    const updated: PharmacyAddress = {
      ...found,
      ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)),
      ...(location !== undefined ? { location } : {}),
      isDefault: isDefault === true ? true : found.isDefault,
      updatedAt: new Date().toISOString(),
    };
    book.set(
      auth.user.id,
      mine.map((a) =>
        a.id === found.id ? updated : isDefault === true ? { ...a, isDefault: false } : a,
      ),
    );
    save();
    return ok(PharmacyAddressSchema, updated);
  }),

  http.delete(url(ENDPOINTS.myAddress(':id')), async ({ params }) => {
    if (!env.pharmacyEnabled) return off();
    const auth = requireUser();
    if (auth.error) return auth.error;
    await delay(120);
    const mine = book.get(auth.user.id) ?? [];
    const found = mine.find((a) => a.id === String(params.id));
    if (!found) return apiError(404, 'NOT_FOUND', 'Address not found');
    let rest = mine.filter((a) => a.id !== found.id);
    if (found.isDefault && rest.length > 0) {
      const newest = sorted(rest).reduce((a, b) =>
        Date.parse(b.createdAt) > Date.parse(a.createdAt) ? b : a,
      );
      rest = rest.map((a) => (a.id === newest.id ? { ...a, isDefault: true } : a));
    }
    book.set(auth.user.id, rest);
    save();
    return new HttpResponse(null, { status: 204 });
  }),
];

/** One of the patient's saved addresses, for the mock orders. */
export function mockAddressOf(userId: string, id: string): PharmacyAddress | undefined {
  return (book.get(userId) ?? []).find((a) => a.id === id);
}
