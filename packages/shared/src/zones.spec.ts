import { CreateZoneRequestSchema, UpdateZoneRequestSchema } from './zones';

const valid = () => ({
  name: 'Central',
  city: 'Lucknow',
  pincodes: ['226001', '226002'],
  active: true,
});
const pins = (n: number) => Array.from({ length: n }, (_, i) => String(100000 + i));

describe.each([
  ['create', CreateZoneRequestSchema],
  ['update', UpdateZoneRequestSchema],
])('%s zone schema', (_n, schema) => {
  it('accepts a valid body and trims the name', () => {
    const r = schema.safeParse({ ...valid(), name: '  Central  ' });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.name).toBe('Central');
  });
  it('rejects too short and too long names', () => {
    expect(schema.safeParse({ ...valid(), name: 'A' }).success).toBe(false);
    expect(schema.safeParse({ ...valid(), name: 'a'.repeat(81) }).success).toBe(false);
    expect(schema.safeParse({ ...valid(), name: 'a'.repeat(80) }).success).toBe(true);
  });
  it('rejects 0 and 201 pincodes, accepts 200', () => {
    expect(schema.safeParse({ ...valid(), pincodes: [] }).success).toBe(false);
    expect(schema.safeParse({ ...valid(), pincodes: pins(201) }).success).toBe(false);
    expect(schema.safeParse({ ...valid(), pincodes: pins(200) }).success).toBe(true);
  });
  it.each(['12345', 'abcdef', '012345'])('rejects bad pincode %s', (p) => {
    expect(schema.safeParse({ ...valid(), pincodes: [p] }).success).toBe(false);
  });
  it('rejects repeated pincodes', () => {
    expect(schema.safeParse({ ...valid(), pincodes: ['226001', '226001'] }).success).toBe(false);
  });
  it('rejects unknown keys', () => {
    expect(schema.safeParse({ ...valid(), extra: 1 }).success).toBe(false);
  });
});
