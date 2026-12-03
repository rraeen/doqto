import { CreateLabBookingRequestSchema, LabReportAccessListSchema } from '@doqto/shared';
import { Types } from 'mongoose';
import { ConsoleLabService } from './console-lab.service';
import { LabReportAccessService } from './lab-report-access.service';
import { LabsService } from './labs.service';
import { RecordsService } from '../records/records.service';

const testId = 'a'.repeat(24);
const bookingBody = {
  testIds: [testId],
  patientName: 'Ravi Kumar',
  mode: 'lab' as const,
  date: '2026-12-02',
  window: 'morning' as const,
};

describe('lab report consent', () => {
  it('refuses a booking that has not accepted the notice', () => {
    expect(CreateLabBookingRequestSchema.safeParse(bookingBody).success).toBe(false);
    expect(CreateLabBookingRequestSchema.safeParse({ ...bookingBody, recordsConsent: false }).success).toBe(
      false,
    );
    expect(CreateLabBookingRequestSchema.safeParse({ ...bookingBody, recordsConsent: true }).success).toBe(
      true,
    );
  });

  it('withdraw deletes lab copies and stops new ones', async () => {
    const bookingId = new Types.ObjectId();
    const copies = [
      { _id: new Types.ObjectId(), file: { key: 'records/u/copy.pdf' }, labBookingId: bookingId },
    ];
    const deleted: string[] = [];
    const updates: unknown[] = [];
    const records = {
      find: () => ({ exec: async () => copies }),
      deleteOne: () => ({
        exec: async () => {
          copies.length = 0;
        },
      }),
    };
    const labBookings = {
      updateMany: (_q: unknown, update: unknown) => {
        updates.push(update);
        return { exec: async () => undefined };
      },
    };
    const storage = { deletePrivate: async (key: string) => void deleted.push(key) };
    const service = new RecordsService(
      records as never,
      {} as never,
      labBookings as never,
      storage as never,
      {} as never,
    );
    const now = new Date('2026-12-01T10:00:00Z');
    await service.withdrawLabCopies(new Types.ObjectId().toHexString(), now);
    expect(updates).toEqual([
      { $set: { recordOptOut: true, recordsWithdrawnAt: now } },
    ]);
    expect(deleted).toEqual(['records/u/copy.pdf']);
    expect(copies).toEqual([]);
  });
});

describe('who opened a report', () => {
  it('stores the person and never the file', async () => {
    const kept: Record<string, unknown>[] = [];
    const logs = {
      create: async (row: Record<string, unknown>) => {
        kept.push(row);
      },
      find: () => ({
        sort: () => ({
          limit: () => ({ exec: async () => kept.map((row) => ({ ...row, at: row.at as Date })) }),
        }),
      }),
    };
    const service = new LabReportAccessService(logs as never, {} as never);
    await service.record({
      bookingId: testId,
      actorId: 'b'.repeat(24),
      actorName: 'Meera Rao',
      role: 'lab',
      action: 'open',
      at: new Date('2026-12-01T04:30:00Z'),
    });
    expect(kept[0]).toEqual({
      bookingId: testId,
      actorId: 'b'.repeat(24),
      actorName: 'Meera Rao',
      role: 'lab',
      action: 'open',
      at: new Date('2026-12-01T04:30:00Z'),
    });
    expect(Object.keys(kept[0]!).some((key) => /file|content|url|key/i.test(key))).toBe(false);
    const list = LabReportAccessListSchema.parse(await service.forAdmin({ day: '2026-12-01' }));
    expect(list.items).toEqual([
      {
        actorName: 'Meera Rao',
        role: 'lab',
        action: 'open',
        bookingId: testId,
        at: '2026-12-01T04:30:00.000Z',
      },
    ]);
  });
});

describe('LAB_REPORTS_ENABLED off', () => {
  const userId = new Types.ObjectId().toHexString();
  const bookingId = new Types.ObjectId();
  const booking = {
    _id: bookingId,
    patientUserId: new Types.ObjectId(userId),
    patientName: 'Ravi Kumar',
    code: 'K7Q2MX',
    status: 'report_ready',
    reportKey: 'labreports/unit/booking/file.pdf',
  };
  const seen: unknown[] = [];
  const read = jest.fn();
  const patient = new LabsService(
    {} as never,
    {} as never,
    {} as never,
    { findOne: () => ({ exec: async () => booking }) } as never,
    {} as never,
    {
      signedUrl: async () => 'https://files.example/report',
      readPrivate: read,
    } as never,
    { record: async () => undefined } as never,
    { labReportsEnabled: false } as never,
    {} as never,
    {} as never,
    { record: async (row: unknown) => void seen.push(row) } as never,
  );

  it('still gives the patient a report they already have', async () => {
    const link = await patient.reportLink(userId, bookingId.toHexString(), new Date('2026-12-01T04:30:00Z'));
    expect(link.url).toBe('https://files.example/report');
    expect(seen).toEqual([
      {
        bookingId: bookingId.toHexString(),
        actorId: userId,
        actorName: 'Ravi Kumar',
        role: 'patient',
        action: 'download',
        at: new Date('2026-12-01T04:30:00Z'),
      },
    ]);
    expect(JSON.stringify(seen)).not.toContain('file.pdf');
  });

  it('refuses a new Records copy', async () => {
    await expect(patient.saveReportToRecords(userId, bookingId.toHexString())).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('refuses a new upload', async () => {
    const put = jest.fn();
    const unitId = new Types.ObjectId().toHexString();
    const lab = new ConsoleLabService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { putPrivate: put } as never,
      {
        open: async () => ({
          kind: 'lab',
          status: 'verified',
          role: 'staff',
          permissions: ['reports'],
          id: unitId,
          organizationId: new Types.ObjectId().toHexString(),
          name: 'City Lab',
        }),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      { labReportsEnabled: false } as never,
      {} as never,
      { record: async () => undefined } as never,
    );
    await expect(
      lab.uploadReport(new Types.ObjectId().toHexString(), unitId, bookingId.toHexString(), {
        buffer: Buffer.from('%PDF-1.4'),
        mimetype: 'application/pdf',
        size: 8,
        originalname: 'report.pdf',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(put).not.toHaveBeenCalled();
  });
});
