import { Types } from 'mongoose';
import { PlatformViewLogService } from './platform-view-log.service';

describe('view log (SC-02)', () => {
  it('filters by person and by day and returns who, the order, the field and the time', async () => {
    const who = new Types.ObjectId().toHexString();
    const other = new Types.ObjectId().toHexString();
    const orderId = new Types.ObjectId().toHexString();
    const rows = [
      { accountId: who, orderId, field: 'phone', at: new Date('2026-11-28T06:00:00.000Z') },
      { accountId: who, orderId, field: 'address', at: new Date('2026-11-27T06:00:00.000Z') },
      { accountId: other, orderId, field: 'phone', at: new Date('2026-11-28T07:00:00.000Z') },
    ];
    const logs = {
      find: (filter: { accountId?: string; at?: { $gte: Date; $lt: Date } }) => ({
        sort: () => ({
          limit: () => ({
            exec: async () =>
              rows.filter((row) => {
                if (filter.accountId && row.accountId !== filter.accountId) return false;
                if (filter.at && (row.at < filter.at.$gte || row.at >= filter.at.$lt)) return false;
                return true;
              }),
          }),
        }),
      }),
    };
    const accounts = {
      find: () => ({
        select: () => ({
          exec: async () => [{ _id: new Types.ObjectId(who), name: 'Asha Rao' }],
        }),
      }),
    };
    const service = new PlatformViewLogService(logs as never, accounts as never);
    const listed = await service.list({ accountId: who, day: '2026-11-28' });
    expect(listed.items).toEqual([
      {
        accountId: who,
        accountName: 'Asha Rao',
        orderId,
        field: 'phone',
        at: '2026-11-28T06:00:00.000Z',
      },
    ]);
  });
});
