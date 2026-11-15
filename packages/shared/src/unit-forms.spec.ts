import {
  ApplyRequestSchema,
  checkUnitProfile,
  normalizeKind,
  UNIT_FORMS,
  UNIT_NAME_FIELD,
  WORKSPACE_TYPES,
  type WorkspaceType,
} from './index';

const valid = {
  doctor: {
    displayName: 'Dr Asha Rao',
    specialty: 'general_physician',
    qualifications: 'MBBS, MD',
    registrationNumber: 'KMC-12345',
    registrationCouncil: 'Karnataka Medical Council',
    registrationYear: 2012,
    experienceYears: 12,
    city: 'Hubballi',
    state: 'Karnataka',
    pincode: '580020',
    address: '12 Main Road, Hubballi',
    consultationFeeRupees: 300,
  },
  facility: {
    facilityName: 'City Care Hospital',
    facilityType: 'hospital',
    registrationNumber: 'CEA-KA-2012-0456',
    registrationAuthority: 'Karnataka Health Department',
    address: '12 Main Road',
    area: 'Vidyanagar',
    city: 'Hubballi',
    state: 'Karnataka',
    pincode: '580021',
    phone: '+91 98765 43210',
  },
  lab: {
    labName: 'Rao Diagnostics',
    ownerName: 'Asha Rao',
    city: 'Hubballi',
    address: '12 Main Road',
    registrationNumber: 'LAB-778',
    nablAccredited: false,
    homeCollection: true,
    testsOffered: 'CBC, LFT, thyroid',
  },
  pharmacy: {
    storeName: 'Rao Medicals',
    ownerName: 'Asha Rao',
    city: 'Hubballi',
    address: '12 Main Road',
    drugLicenceNumber: 'KA-HBL-20-1234',
    drugLicenceValidUntil: '2030-03-31',
    pharmacistName: 'Ravi Kumar',
    pharmacistRegistrationNumber: 'KSPC-5566',
    homeDelivery: true,
  },
} as const;

describe('unit forms', () => {
  it.each(WORKSPACE_TYPES as readonly WorkspaceType[])(
    'accepts a complete %s application',
    (kind) => {
      const res = checkUnitProfile(kind, { ...valid[kind] });
      expect(res.ok).toBe(true);
    },
  );

  it.each(WORKSPACE_TYPES as readonly WorkspaceType[])(
    'names the %s from one of its fields',
    (kind) => {
      expect(UNIT_FORMS[kind].some((f) => f.key === UNIT_NAME_FIELD[kind])).toBe(true);
    },
  );

  it.each(WORKSPACE_TYPES as readonly WorkspaceType[])(
    'reports every missing required field of %s',
    (kind) => {
      const res = checkUnitProfile(kind, {});
      expect(res.ok).toBe(false);
      if (res.ok) return;
      const required = UNIT_FORMS[kind].filter((f) => f.required).map((f) => f.key);
      expect(res.issues.map((i) => i.path).sort()).toEqual(required.sort());
    },
  );

  it('rejects unknown fields, bad values and wrong types', () => {
    const bad = checkUnitProfile('doctor', {
      ...valid.doctor,
      specialty: 'magic',
      experienceYears: -1,
      extra: 1,
    });
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.issues.map((i) => i.path).sort()).toEqual(['experienceYears', 'extra', 'specialty']);
  });

  it('treats an empty optional text as not given, and checks the GST format', () => {
    expect(checkUnitProfile('pharmacy', { ...valid.pharmacy, gstNumber: '' }).ok).toBe(true);
    expect(
      checkUnitProfile('pharmacy', { ...valid.pharmacy, gstNumber: '29ABCDE1234F1Z5' }).ok,
    ).toBe(true);
    expect(checkUnitProfile('pharmacy', { ...valid.pharmacy, gstNumber: 'nope' }).ok).toBe(false);
  });

  it('requires a real date for the licence expiry', () => {
    expect(
      checkUnitProfile('pharmacy', { ...valid.pharmacy, drugLicenceValidUntil: '31/03/2030' }).ok,
    ).toBe(false);
  });

  it('still accepts the old name "clinic" in an application, and means doctor', () => {
    const parsed = ApplyRequestSchema.parse({ applications: [{ kind: 'clinic', profile: {} }] });
    expect(parsed.applications[0]!.kind).toBe('doctor');
    expect(
      ApplyRequestSchema.parse({ applications: [{ kind: 'doctor', profile: {} }] }).applications[0]!
        .kind,
    ).toBe('doctor');
  });

  it('refuses a kind that is not a service, and two applications for the same service', () => {
    expect(
      ApplyRequestSchema.safeParse({ applications: [{ kind: 'hospital', profile: {} }] }).success,
    ).toBe(false);
    expect(
      ApplyRequestSchema.safeParse({
        applications: [
          { kind: 'clinic', profile: {} },
          { kind: 'doctor', profile: {} },
        ],
      }).success,
    ).toBe(false);
  });

  it('maps only the old name; everything else is left as it is', () => {
    expect(normalizeKind('clinic')).toBe('doctor');
    expect(normalizeKind('lab')).toBe('lab');
    expect(normalizeKind('toString')).toBe('toString');
    expect(normalizeKind(undefined)).toBeUndefined();
  });

  it('the Hospital / Clinic form needs a type, a registration, a 6-digit PIN code and a phone number', () => {
    expect(checkUnitProfile('facility', valid.facility).ok).toBe(true);
    for (const bad of [
      { facilityType: 'spa' },
      { pincode: '12345' },
      { phone: 'call me' },
      { registrationNumber: '' },
    ]) {
      expect(checkUnitProfile('facility', { ...valid.facility, ...bad }).ok).toBe(false);
    }
    // area and about are optional
    const { area, ...withoutArea } = valid.facility;
    expect(area).toBeTruthy();
    expect(checkUnitProfile('facility', withoutArea).ok).toBe(true);
  });

  it('a Hospital / Clinic can be applied for with the other services', () => {
    const parsed = ApplyRequestSchema.parse({
      applications: [
        { kind: 'facility', profile: valid.facility },
        { kind: 'doctor', profile: {} },
      ],
    });
    expect(parsed.applications.map((a) => a.kind)).toEqual(['facility', 'doctor']);
  });
});
