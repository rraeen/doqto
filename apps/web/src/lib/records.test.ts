import type { HealthRecord } from '@doqto/shared';
import { describe, expect, it } from 'vitest';
import { fromApiRecord } from './records';

const base: HealthRecord = {
  id: 'a'.repeat(24),
  kind: 'lab',
  visitType: 'OP',
  title: 'CBC',
  doctorName: 'Rao Diagnostics',
  facility: 'Hubballi',
  date: '2026-11-15',
  status: 'completed',
  appointmentId: null,
  file: { name: 'cbc.pdf', contentType: 'application/pdf', sizeBytes: 100 },
  createdAt: '2026-11-15T10:00:00.000Z',
};

describe('a record from the API', () => {
  it('knows when Doqto made it from a lab report, so the page can say so and word the delete', () => {
    expect(fromApiRecord({ ...base, source: 'lab', labBookingId: 'b'.repeat(24) }).fromLab).toBe(
      true,
    );
  });

  it('is an ordinary record when the patient added it, or when the API says nothing', () => {
    expect(fromApiRecord({ ...base, source: 'upload' }).fromLab).toBe(false);
    expect(fromApiRecord(base).fromLab).toBe(false);
  });
});
