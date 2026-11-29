import {
  CreatePharmacyAddressRequestSchema,
  UpdatePharmacyAddressRequestSchema,
  type PharmacyAddress,
} from '@doqto/shared';
import { describe, expect, it } from 'vitest';
import {
  addressLines,
  canAddAddress,
  defaultAddress,
  draftOfAddress,
  emptyAddressDraft,
  pickInitialAddressId,
  problemsFromAddressIssues,
  sortAddresses,
  toCreateAddressRequest,
  toUpdateAddressRequest,
  validateAddressDraft,
  type AddressDraft,
} from './address-logic';

const good = (patch: Partial<AddressDraft> = {}): AddressDraft => ({
  ...emptyAddressDraft(),
  label: 'Home',
  name: 'Asha Verma',
  phone: '9876543210',
  line1: '12 MG Road',
  city: 'Bareilly',
  state: 'Uttar Pradesh',
  pincode: '243001',
  ...patch,
});

const addr = (n: number, patch: Partial<PharmacyAddress> = {}): PharmacyAddress => ({
  id: n.toString(16).padStart(24, '0'),
  label: `Place ${n}`,
  name: 'Asha Verma',
  phone: '+919876543210',
  line1: '12 MG Road',
  line2: null,
  city: 'Bareilly',
  state: 'Uttar Pradesh',
  pincode: '243001',
  location: null,
  isDefault: false,
  createdAt: new Date(2026, 10, n).toISOString(),
  updatedAt: new Date(2026, 10, n).toISOString(),
  ...patch,
});

describe('address form check', () => {
  it('accepts a good address', () => {
    expect(validateAddressDraft(good())).toEqual({});
  });
  it('needs a PIN code of 6 digits that does not start with 0', () => {
    for (const bad of ['', '12345', '1234567', '026001', 'abcdef'])
      expect(validateAddressDraft(good({ pincode: bad })).pincode?.code).toBe('pincode');
    expect(validateAddressDraft(good({ pincode: '110001' }))).toEqual({});
  });
  it('needs an Indian mobile number', () => {
    for (const bad of ['', '12345', '5876543210', '98765'])
      expect(validateAddressDraft(good({ phone: bad })).phone?.code).toBe('phone');
  });
  it('needs a label, a receiver name, a street, a city and a state', () => {
    const p = validateAddressDraft(
      good({ label: ' ', name: 'A', line1: 'ab', city: '', state: 'U' }),
    );
    expect(Object.keys(p).sort()).toEqual(['city', 'label', 'line1', 'name', 'state']);
  });
  it('limits the lengths the API limits', () => {
    expect(validateAddressDraft(good({ label: 'x'.repeat(31) })).label?.code).toBe('tooLong');
    expect(validateAddressDraft(good({ line2: 'x'.repeat(201) })).line2?.code).toBe('tooLong');
  });
  it('the landmark is optional', () => {
    expect(validateAddressDraft(good({ line2: '' }))).toEqual({});
  });
});

describe('requests', () => {
  it('builds a create request the shared schema accepts, with +91 and a null landmark', () => {
    const body = toCreateAddressRequest(good({ isDefault: true, name: '  Asha Verma ' }));
    expect(CreatePharmacyAddressRequestSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      phone: '+919876543210',
      name: 'Asha Verma',
      line2: null,
      isDefault: true,
    });
    expect(body).not.toHaveProperty('location');
  });
  it('sends isDefault on an edit only when turning it on for a non-default address', () => {
    const original = addr(1);
    const turnOn = toUpdateAddressRequest(good({ isDefault: true }), original);
    expect(turnOn.isDefault).toBe(true);
    expect(UpdatePharmacyAddressRequestSchema.safeParse(turnOn).success).toBe(true);
    expect(toUpdateAddressRequest(good({ isDefault: false }), original)).not.toHaveProperty(
      'isDefault',
    );
    // The current default is never switched off by an edit.
    const def = addr(2, { isDefault: true });
    expect(toUpdateAddressRequest(draftOfAddress(def), def)).not.toHaveProperty('isDefault');
  });
  it('fills the form back from a saved address, phone without +91', () => {
    expect(draftOfAddress(addr(3, { line2: 'Near park' }))).toMatchObject({
      phone: '9876543210',
      line2: 'Near park',
    });
  });
  it('maps API issues to fields, ignoring unknown paths', () => {
    const found = problemsFromAddressIssues([
      { path: 'pincode', message: 'Expected a 6-digit PIN code' },
      { path: 'isDefault', message: 'x' },
    ]);
    expect(found).toEqual({
      pincode: { code: 'server', message: 'Expected a 6-digit PIN code' },
    });
  });
});

describe('the list', () => {
  const list = [addr(1), addr(2, { isDefault: true }), addr(3)];
  it('limits to 10', () => {
    expect(canAddAddress(9)).toBe(true);
    expect(canAddAddress(10)).toBe(false);
  });
  it('finds the default, and sorts default first then newest first', () => {
    expect(defaultAddress(list)?.id).toBe(list[1]!.id);
    expect(defaultAddress([addr(1)])).toBeNull();
    expect(sortAddresses(list).map((a) => a.label)).toEqual(['Place 2', 'Place 3', 'Place 1']);
  });
  it('preselects the kept choice, else the default, else the first, else nothing', () => {
    expect(pickInitialAddressId(list, list[0]!.id)).toBe(list[0]!.id);
    expect(pickInitialAddressId(list, null)).toBe(list[1]!.id);
    expect(pickInitialAddressId(list, 'f'.repeat(24))).toBe(list[1]!.id);
    expect(pickInitialAddressId([addr(1), addr(3)], null)).toBe(addr(1).id);
    expect(pickInitialAddressId([], 'x')).toBeNull();
  });
  it('writes the address on two lines', () => {
    expect(addressLines(addr(1, { line2: 'Near park' }))).toEqual({
      street: '12 MG Road, Near park',
      place: 'Bareilly, Uttar Pradesh 243001',
    });
  });
});
