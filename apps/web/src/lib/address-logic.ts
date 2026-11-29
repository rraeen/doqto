import {
  CreatePharmacyAddressRequestSchema,
  MY_ADDRESSES_MAX,
  UpdatePharmacyAddressRequestSchema,
  type CreatePharmacyAddressRequest,
  type PharmacyAddress,
  type UpdatePharmacyAddressRequest,
  type ValidationIssue,
} from '@doqto/shared';
import { formatE164ForDisplay, normaliseIndianDigits, toE164 } from './phone';

/** Pure rules for the address book and the checkout address picker (PH-42). */

export type AddressField =
  'label' | 'name' | 'phone' | 'line1' | 'line2' | 'city' | 'state' | 'pincode';

/** What the form holds: the text as typed (the phone as digits, without +91). */
export interface AddressDraft {
  label: string;
  name: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
}

export const emptyAddressDraft = (isDefault = false): AddressDraft => ({
  label: '',
  name: '',
  phone: '',
  line1: '',
  line2: '',
  city: '',
  state: '',
  pincode: '',
  isDefault,
});

export const draftOfAddress = (a: PharmacyAddress): AddressDraft => ({
  label: a.label,
  name: a.name,
  phone: normaliseIndianDigits(a.phone),
  line1: a.line1,
  line2: a.line2 ?? '',
  city: a.city,
  state: a.state,
  pincode: a.pincode,
  isDefault: a.isDefault,
});

/** The problem with a field. `server` carries the API's own message. */
export type AddressProblem =
  | { code: 'label' | 'name' | 'phone' | 'line1' | 'city' | 'state' | 'pincode' | 'tooLong' }
  | { code: 'server'; message: string };
export type AddressProblems = Partial<Record<AddressField, AddressProblem>>;

const MAX: Record<AddressField, number> = {
  label: 30,
  name: 80,
  phone: 10,
  line1: 200,
  line2: 200,
  city: 80,
  state: 80,
  pincode: 6,
};

/** Checks the form the way the API will: 6-digit PIN code that does not start with 0, +91 mobile, and so on. */
export function validateAddressDraft(d: AddressDraft): AddressProblems {
  const problems: AddressProblems = {};
  const tooLong = (f: AddressField, v: string) => v.trim().length > MAX[f];
  const text = (f: 'label' | 'name' | 'line1' | 'city' | 'state', min: number) => {
    const v = d[f].trim();
    if (v.length < min) problems[f] = { code: f };
    else if (tooLong(f, v)) problems[f] = { code: 'tooLong' };
  };
  text('label', 1);
  text('name', 2);
  text('line1', 3);
  text('city', 2);
  text('state', 2);
  if (toE164(d.phone) === null) problems.phone = { code: 'phone' };
  if (!/^[1-9]\d{5}$/.test(d.pincode.trim())) problems.pincode = { code: 'pincode' };
  if (tooLong('line2', d.line2)) problems.line2 = { code: 'tooLong' };
  return problems;
}

const orNull = (s: string): string | null => (s.trim() === '' ? null : s.trim());

/** The request for a new address. Call only when `validateAddressDraft` found nothing. */
export function toCreateAddressRequest(d: AddressDraft): CreatePharmacyAddressRequest {
  return CreatePharmacyAddressRequestSchema.parse({
    label: d.label.trim(),
    name: d.name.trim(),
    phone: toE164(d.phone),
    line1: d.line1.trim(),
    line2: orNull(d.line2),
    city: d.city.trim(),
    state: d.state.trim(),
    pincode: d.pincode.trim(),
    isDefault: d.isDefault,
  });
}

/**
 * The request for an edit. `isDefault` is sent only when the person turns it on: turning off the
 * current default directly is refused by the API (make another address the default instead).
 */
export function toUpdateAddressRequest(
  d: AddressDraft,
  original: PharmacyAddress,
): UpdatePharmacyAddressRequest {
  const { isDefault, ...fields } = toCreateAddressRequest(d);
  return UpdatePharmacyAddressRequestSchema.parse({
    ...fields,
    ...(isDefault && !original.isDefault ? { isDefault: true } : {}),
  });
}

/** Maps `VALIDATION_FAILED` issues from the API to the form's fields. */
export function problemsFromAddressIssues(
  issues: readonly ValidationIssue[] | undefined,
): AddressProblems {
  const known = Object.keys(MAX) as AddressField[];
  const problems: AddressProblems = {};
  for (const issue of issues ?? []) {
    const field = known.find((f) => f === issue.path);
    if (field && !problems[field]) problems[field] = { code: 'server', message: issue.message };
  }
  return problems;
}

// ---- The list ------------------------------------------------------------------------------

export const canAddAddress = (count: number): boolean => count < MY_ADDRESSES_MAX;

/** The default address, or `null` when there is none. */
export const defaultAddress = (items: readonly PharmacyAddress[]): PharmacyAddress | null =>
  items.find((a) => a.isDefault) ?? null;

/**
 * Which address a picker should have selected: the one already chosen if it still exists, else the
 * default, else the first one, else none.
 */
export function pickInitialAddressId(
  items: readonly PharmacyAddress[],
  chosen: string | null,
): string | null {
  if (chosen && items.some((a) => a.id === chosen)) return chosen;
  return (defaultAddress(items) ?? items[0])?.id ?? null;
}

/** Default first, then newest first (the order the API gives). */
export function sortAddresses(items: readonly PharmacyAddress[]): PharmacyAddress[] {
  return [...items].sort(
    (a, b) =>
      Number(b.isDefault) - Number(a.isDefault) ||
      Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
}

/** "12 MG Road, Near the park, Bareilly, Uttar Pradesh 243001" */
export function addressLines(a: PharmacyAddress): { street: string; place: string } {
  return {
    street: [a.line1, a.line2].filter(Boolean).join(', '),
    place: `${a.city}, ${a.state} ${a.pincode}`,
  };
}

export const addressPhoneDisplay = (a: PharmacyAddress): string => formatE164ForDisplay(a.phone);
