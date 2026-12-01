import { Types } from 'mongoose';
import { PlatformReviewsService } from '../console-auth/platform-reviews.service';
import { PharmacyAdminOrdersService } from './pharmacy-admin-orders.service';
import { PharmacyAdminService } from './pharmacy-admin.service';
import { PharmacyCashService } from './pharmacy-cash.service';
import { PharmacyDisputesService } from './pharmacy-disputes.service';
import { PharmacySettlementsService } from './pharmacy-settlements.service';

/**
 * ZN-05, ZN-06 and ZN-08: a person limited to some zones or shops cannot read or change anything
 * outside them, and a missing scope service never widens them to everyone.
 */
const IN = new Types.ObjectId('a'.repeat(24));
const OUT = new Types.ObjectId('b'.repeat(24));
const ZONE = 'c'.repeat(24);

const limited = {
  id: 'd'.repeat(24),
  name: 'Sam',
  roles: ['support'],
  scope: { mode: 'scoped' as const, zoneIds: [ZONE], shopUnitIds: [] as string[] },
};
const everyone = { id: 'e'.repeat(24), name: 'Root', roles: ['super_admin'] };
/** The shops that the caller's zone covers: only `IN`. */
const scopeService = {
  visibleUnitIds: async () => [IN.toHexString()],
  areas: async () => [{ id: ZONE, city: 'Lucknow', pincodes: ['226001'] }],
};

const notFound = { status: 404, code: 'NOT_FOUND' };
const exec = <T>(v: T) => ({ exec: async () => v });
const chain = <T>(v: T) => {
  const c: Record<string, unknown> = {};
  for (const k of ['sort', 'skip', 'limit', 'select', 'lean']) c[k] = () => c;
  c.exec = async () => v;
  return c;
};

describe('order actions follow the caller’s shops (ZN-06)', () => {
  function build(scope: unknown) {
    const order = {
      _id: new Types.ObjectId(),
      unitId: OUT,
      number: 'PH-1',
      status: 'out_for_delivery',
      otpLockedAt: new Date(),
      cod: null,
    };
    const ordersService = { moveTo: jest.fn(), release: jest.fn() };
    const orders = {
      findById: () => exec(order),
      findOneAndUpdate: jest.fn(() => exec(null)),
    };
    const svc = new PharmacyAdminOrdersService(
      orders as never,
      { find: () => chain([]) } as never,
      ordersService as never,
      { record: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      scope as never,
    );
    return { svc, order, ordersService, orders };
  }

  it('cancel, out-for-delivery, unlock and deliver on an order outside the shops are all 404 and change nothing', async () => {
    const { svc, order, ordersService, orders } = build(scopeService);
    const oid = order._id.toHexString();
    await expect(svc.cancel(limited, oid, { reason: 'x'.repeat(10) })).rejects.toMatchObject(notFound);
    await expect(svc.outForDelivery(limited, oid)).rejects.toMatchObject(notFound);
    await expect(svc.unlockOtp(limited, oid, { reason: 'x'.repeat(10) })).rejects.toMatchObject(notFound);
    await expect(svc.deliver(limited, oid, { otp: '123456' })).rejects.toMatchObject(notFound);
    await expect(
      svc.codRefund(limited, oid, { amountPaise: 100, reference: 'ref-1', reason: 'x'.repeat(10) }),
    ).rejects.toMatchObject(notFound);
    expect(ordersService.moveTo).not.toHaveBeenCalled();
    expect(ordersService.release).not.toHaveBeenCalled();
    expect(orders.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('a limited person with no scope service is treated as seeing nothing, not everything', async () => {
    const { svc, order, ordersService } = build(undefined);
    await expect(svc.cancel(limited, order._id.toHexString(), { reason: 'x'.repeat(10) })).rejects.toMatchObject(notFound);
    expect(ordersService.release).not.toHaveBeenCalled();
    await expect(svc.list({}, limited)).resolves.toMatchObject({ items: [], total: 0 });
  });

  it('a super admin can still act on any order', async () => {
    const { svc, order, ordersService } = build(scopeService);
    ordersService.release.mockRejectedValue(new Error('stop here'));
    // Reaching the transition proves the scope check let them through; the rest is not under test.
    await expect(
      svc.cancel(everyone, order._id.toHexString(), { reason: 'x'.repeat(10) }),
    ).rejects.toThrow('stop here');
    expect(ordersService.release).toHaveBeenCalled();
  });
});

describe('disputes follow the caller’s shops (ZN-06)', () => {
  function build(scope: unknown) {
    const dispute = { _id: new Types.ObjectId(), unitId: OUT, status: 'open' };
    let filter: Record<string, unknown> = {};
    const disputes = {
      findById: () => exec(dispute),
      find: (f: Record<string, unknown>) => {
        filter = f;
        return chain([]);
      },
      countDocuments: () => exec(0),
      findOneAndUpdate: jest.fn(() => exec(null)),
    };
    const refunds = { refund: jest.fn() };
    const svc = new PharmacyDisputesService(
      disputes as never,
      {} as never,
      {} as never,
      refunds as never,
      { record: jest.fn() } as never,
      undefined,
      scope as never,
    );
    return { svc, dispute, disputes, refunds, filter: () => filter };
  }

  it('lists only disputes on the caller’s shops', async () => {
    const { svc, filter } = build(scopeService);
    await svc.list({}, limited);
    expect(filter().unitId).toEqual({ $in: [IN] });
  });

  it('opening or resolving one on another shop is 404, and no refund is made', async () => {
    const { svc, dispute, disputes, refunds } = build(scopeService);
    const id = dispute._id.toHexString();
    await expect(svc.one(id, limited)).rejects.toMatchObject(notFound);
    await expect(
      svc.resolve(limited, id, { outcome: 'refunded', note: 'Item was damaged on arrival', refundPaise: 100 }),
    ).rejects.toMatchObject(notFound);
    expect(disputes.findOneAndUpdate).not.toHaveBeenCalled();
    expect(refunds.refund).not.toHaveBeenCalled();
  });

  it('with no scope service a limited person sees an empty list', async () => {
    const { svc } = build(undefined);
    await expect(svc.list({}, limited)).resolves.toMatchObject({ items: [], total: 0 });
  });
});

describe('pharmacy admin follows the caller’s shops (ZN-04)', () => {
  function build(scope: unknown) {
    const unit = { _id: OUT, kind: 'pharmacy', organizationId: new Types.ObjectId() };
    let filter: Record<string, unknown> = {};
    const units = {
      findOne: () => exec(unit),
      find: (f: Record<string, unknown>) => {
        filter = f;
        return chain([]);
      },
    };
    const audit = { record: jest.fn() };
    const shops = { findOne: jest.fn(() => exec(null)), find: () => chain([]) };
    const svc = new PharmacyAdminService(
      units as never,
      {} as never,
      {} as never,
      shops as never,
      {} as never,
      {} as never,
      audit as never,
      {} as never,
      scope as never,
    );
    return { svc, audit, filter: () => filter };
  }

  it('lists only the caller’s shops', async () => {
    const { svc, filter } = build(scopeService);
    await svc.list(undefined, limited).catch(() => undefined);
    expect(filter()._id).toEqual({ $in: [IN] });
  });

  it('detail and suspend on another shop are 404, with nothing written', async () => {
    const { svc, audit } = build(scopeService);
    const out = OUT.toHexString();
    await expect(svc.detail(out, limited)).rejects.toMatchObject(notFound);
    await expect(svc.suspend(limited, out, { reason: 'x'.repeat(10) })).rejects.toMatchObject(notFound);
    await expect(svc.commissionHistory(out, limited)).rejects.toMatchObject(notFound);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('a limited person with no scope service sees no shop', async () => {
    const { svc } = build(undefined);
    await expect(svc.detail(OUT.toHexString(), limited)).rejects.toMatchObject(notFound);
  });
});

describe('money follows the caller’s shops (ZN-08)', () => {
  function settlements(scope: unknown) {
    const row = {
      _id: new Types.ObjectId(),
      unitId: OUT,
      sealedAt: new Date(),
      status: 'pending',
      number: 'S-1',
    };
    let filter: Record<string, unknown> = {};
    const statements = {
      findOne: () => chain(row),
      find: (f: Record<string, unknown>) => {
        filter = f;
        return chain([]);
      },
      countDocuments: () => exec(0),
      findOneAndUpdate: jest.fn(() => exec(null)),
    };
    const ledger = { distinct: async () => [IN, OUT] };
    const shops = {
      findOne: jest.fn(() => chain({ unitId: IN, name: 'Mine' })),
      find: () => chain([]),
    };
    const audit = { record: jest.fn() };
    const svc = new PharmacySettlementsService(
      statements as never,
      ledger as never,
      shops as never,
      {} as never,
      {} as never,
      audit as never,
      scope as never,
    );
    return { svc, row, statements, shops, audit, filter: () => filter };
  }

  it('the statement list and the payout file only include the caller’s shops', async () => {
    const { svc, filter } = settlements(scopeService);
    await svc.adminList({}, limited);
    expect(filter().unitId).toEqual({ $in: [IN] });
    await svc.adminCsv({}, limited);
    expect(filter().unitId).toEqual({ $in: [IN] });
  });

  it('asking for another shop by id is an empty list, and opening or paying its statement is 404', async () => {
    const { svc, row, statements, audit } = settlements(scopeService);
    await svc.adminList({ unitId: OUT.toHexString() }, limited);
    const id = row._id.toHexString();
    await expect(svc.adminOne(id, limited)).rejects.toMatchObject(notFound);
    await expect(svc.markPaid(limited, id, { reference: 'UTR-1' })).rejects.toMatchObject(notFound);
    expect(statements.findOneAndUpdate).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('generating a statement for another shop is 404', async () => {
    const { svc, shops } = settlements(scopeService);
    await expect(
      svc.generate(limited, { unitId: OUT.toHexString(), periodTo: '2026-11-29' }),
    ).rejects.toMatchObject(notFound);
    expect(shops.findOne).not.toHaveBeenCalled();
  });

  it('generate-all skips the shops outside the caller’s area', async () => {
    const { svc, shops } = settlements(scopeService);
    await svc.generateAll(limited, { periodTo: '2026-11-29' }).catch(() => undefined);
    const asked = (shops.findOne.mock.calls as unknown as Array<[{ unitId: Types.ObjectId }]>).map(
      (c) => c[0].unitId.toHexString(),
    );
    expect(asked).not.toContain(OUT.toHexString());
  });

  it('with no scope service a limited person opens no statement', async () => {
    const { svc, row } = settlements(undefined);
    await expect(svc.adminOne(row._id.toHexString(), limited)).rejects.toMatchObject(notFound);
  });

  function cash(scope: unknown) {
    let filter: Record<string, unknown> = {};
    const orders = {
      find: (f: Record<string, unknown>) => {
        filter = f;
        return chain([]);
      },
    };
    const deposits = { find: () => chain([]) };
    const svc = new PharmacyCashService(
      orders as never,
      deposits as never,
      { find: () => chain([]) } as never,
      {} as never,
      { record: jest.fn() } as never,
      scope as never,
    );
    return { svc, filter: () => filter };
  }

  it('the cash day only counts the caller’s shops', async () => {
    const { svc, filter } = cash(scopeService);
    await svc.day({ date: '2026-11-29' }, limited);
    expect(filter().unitId).toEqual({ $in: [IN] });
  });

  it('a deposit for cash on another shop’s orders finds nothing to deposit', async () => {
    const { svc } = cash(scopeService);
    await expect(
      svc.recordDeposit(limited, {
        staffId: 'f'.repeat(24),
        date: '2026-11-29',
        amountPaise: 100,
        reference: 'DEP-1',
      }),
    ).rejects.toMatchObject(notFound);
  });

  it('with no scope service the cash day is empty for a limited person', async () => {
    const { svc, filter } = cash(undefined);
    await svc.day({ date: '2026-11-29' }, limited);
    expect(filter().unitId).toEqual({ $in: [] });
  });
});

describe('reviews follow the caller’s zones (ZN-05)', () => {
  function build(scope: unknown) {
    const review = { _id: new Types.ObjectId(), doctorId: new Types.ObjectId() };
    let filter: Record<string, unknown> = {};
    const reviews = {
      findById: () => ({ select: () => exec(review) }),
      find: (f: Record<string, unknown>) => {
        filter = f;
        return chain([]);
      },
      findOneAndUpdate: jest.fn(() => exec(null)),
      exists: () => exec(null),
    };
    const doctors = {
      // The doctor of this review works in Delhi, outside the caller's Lucknow zone.
      findById: () => ({ select: () => ({ lean: () => exec({ city: 'delhi' }) }) }),
      find: () => chain([{ _id: new Types.ObjectId() }]),
    };
    const svc = new PlatformReviewsService(
      reviews as never,
      doctors as never,
      { find: () => chain([]) } as never,
      { refreshDoctor: jest.fn() } as never,
      { record: jest.fn() } as never,
      scope as never,
    );
    return { svc, review, reviews, filter: () => filter };
  }

  it('the waiting queue only holds reviews of doctors in the caller’s zones', async () => {
    const { svc, filter } = build(scopeService);
    await svc.list({ state: 'waiting' } as never, limited);
    expect(filter().doctorId).toBeDefined();
  });

  it('approving or rejecting a review outside the zones is 404 and the review is not changed', async () => {
    const { svc, review, reviews } = build(scopeService);
    const id = review._id.toHexString();
    await expect(svc.approve(limited, id)).rejects.toMatchObject(notFound);
    await expect(svc.reject(limited, id, { reason: 'spam' } as never)).rejects.toMatchObject(notFound);
    expect(reviews.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('with no scope service a limited person cannot decide any review', async () => {
    const { svc, review, reviews } = build(undefined);
    await expect(svc.approve(limited, review._id.toHexString())).rejects.toMatchObject(notFound);
    expect(reviews.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
