import { Types } from 'mongoose';
import {
  renderTemplate,
  WHATSAPP_TEMPLATES,
  type TemplateKey,
} from '../integrations/whatsapp/templates';
import type { NotifyInput } from '../notifications/notifications.service';
import type { PharmacyOrderDocument } from './pharmacy-order.schema';
import {
  PharmacyNotificationsService,
  PHARMACY_NEW_ORDER_EMAIL,
} from './pharmacy-notifications.service';

const MEDICINES = ['Paracetamol 500 mg', 'Metformin SR', 'Cough syrup Dextro'];
const PHONE = '+919876543210';
const ADDRESS_LINE = '12 Lake Road';
const SEALED = 'SEALED-OTP-VALUE';
const OTP_HASH = 'OTP-HASH-VALUE';

function order(over: Record<string, unknown> = {}): PharmacyOrderDocument {
  return {
    _id: new Types.ObjectId(),
    number: 'PH-20261128-4821',
    userId: new Types.ObjectId(),
    unitId: new Types.ObjectId(),
    status: 'placed',
    shop: {
      slug: 's',
      name: 'Sharma Medical Store',
      phone: PHONE,
      addressLine: '1 Road',
      city: 'Lucknow',
    },
    items: MEDICINES.map((name, i) => ({
      productId: new Types.ObjectId(),
      name,
      qty: i + 1,
      removed: false,
    })),
    address: {
      name: 'Asha Rao',
      phone: PHONE,
      line1: ADDRESS_LINE,
      city: 'Lucknow',
      pincode: '226001',
    },
    phone: PHONE,
    note: 'Ring twice',
    payment: { amountPaise: 35000, paymentId: 'pay_1', status: 'paid' },
    partialFill: null,
    deliveryOtpHash: OTP_HASH,
    deliveryOtpSealed: SEALED,
    ...over,
  } as unknown as PharmacyOrderDocument;
}

function setup(
  opts: {
    outboxFails?: boolean;
    people?: { email?: string; role: 'owner' | 'staff'; permissions: string[] }[];
  } = {},
) {
  const sent: NotifyInput[] = [];
  const seen = new Set<string>();
  const emails: { to: string; templateKey: string; params: readonly string[] }[] = [];
  const outbox = {
    notify: (input: NotifyInput) => {
      if (opts.outboxFails) return Promise.reject(new Error('outbox down'));
      sent.push(input);
      const created = !seen.has(input.dedupeKey);
      seen.add(input.dedupeKey);
      return Promise.resolve({ id: 'x', status: 'queued', created });
    },
  };
  let notified: Date | null = null;
  const orders = {
    findOneAndUpdate: () => {
      if (notified) return { exec: () => Promise.resolve(null) };
      notified = new Date();
      return { exec: () => Promise.resolve({}) };
    },
  };
  const people = opts.people ?? [
    { email: 'owner@shop.example', role: 'owner' as const, permissions: [] },
    {
      email: 'pharmacist@shop.example',
      role: 'staff' as const,
      permissions: ['orders', 'products'],
    },
    { email: 'stock@shop.example', role: 'staff' as const, permissions: ['products'] },
    { role: 'staff' as const, permissions: ['orders'] },
  ];
  const accountIds = people.map(() => new Types.ObjectId());
  const memberships = {
    find: () => ({
      exec: () =>
        Promise.resolve(
          people.map((p, i) => ({
            accountId: accountIds[i],
            role: p.role,
            permissions: p.permissions,
          })),
        ),
    }),
  };
  const accounts = {
    find: (f: { _id: { $in: Types.ObjectId[] } }) => ({
      exec: () =>
        Promise.resolve(
          people.flatMap((p, i) =>
            f._id.$in.some((id) => id.equals(accountIds[i]!))
              ? [{ _id: accountIds[i], email: p.email }]
              : [],
          ),
        ),
    }),
  };
  const email = {
    send: (m: { to: string; templateKey: string; params: readonly string[] }) => {
      emails.push(m);
      return Promise.resolve({});
    },
  };
  const service = new PharmacyNotificationsService(
    outbox as never,
    orders as never,
    memberships as never,
    accounts as never,
    email as never,
  );
  return { service, sent, emails };
}

const params = (n: NotifyInput) => n.params('en');

describe('PharmacyNotificationsService (PH-54)', () => {
  it('sends the right template with only allowed parameters for each patient event', async () => {
    const t = setup();
    const o = order({ status: 'accepted' });
    await t.service.onOrderChange('placed', o);
    await t.service.onOrderChange('placed', order({ status: 'rejected' }));
    await t.service.onOrderChange('accepted', order({ status: 'packed' }));
    await t.service.onOrderChange('dispatched', order({ status: 'out_for_delivery' }));
    await t.service.onOrderChange('out_for_delivery', order({ status: 'delivered' }));
    // Pickup (PH-102): no "waiting for Doqto delivery" on packing; ready sends order and shop only.
    await t.service.onOrderChange('accepted', order({ status: 'packed', fulfilment: 'pickup' }));
    await t.service.onOrderChange(
      'packed',
      order({ status: 'ready_for_pickup', fulfilment: 'pickup' }),
    );
    const got = t.sent.map((n) => [n.template, params(n)]);
    expect(got).toEqual([
      ['pharmacy_order_accepted', ['PH-20261128-4821', 'Sharma Medical Store']],
      ['pharmacy_order_rejected', ['PH-20261128-4821', 'Sharma Medical Store', '350']],
      ['pharmacy_order_packed', ['PH-20261128-4821', 'Sharma Medical Store']],
      ['pharmacy_order_out_for_delivery', ['PH-20261128-4821']],
      ['pharmacy_order_delivered', ['PH-20261128-4821', 'Sharma Medical Store']],
      ['pharmacy_order_ready_for_pickup', ['PH-20261128-4821', 'Sharma Medical Store']],
    ]);
  });

  it('tells about unavailable items once per round, the timed-out cancel, refunds and a closed dispute', async () => {
    const t = setup();
    const pf = (status: string) => ({ changeId: 'round1', status });
    await t.service.onItemsUnavailable(
      order({ status: 'accepted', partialFill: pf('awaiting_patient') }),
    );
    await t.service.onItemsUnavailable(
      order({ status: 'accepted', partialFill: pf('awaiting_patient') }),
    );
    await t.service.onOrderChange(
      'accepted',
      order({ status: 'cancelled', partialFill: pf('expired') }),
    );
    await t.service.onRefund(order({ status: 'cancelled' }), 'full', 35000);
    await t.service.onRefund(order({ status: 'accepted' }), 'partial-round1', 4000);
    await t.service.onDisputeResolved(order({ status: 'delivered' }), 'd1');
    expect(t.sent.map((n) => n.template)).toEqual([
      'pharmacy_items_unavailable',
      'pharmacy_items_unavailable',
      'pharmacy_partial_fill_timed_out',
      'pharmacy_order_refunded',
      'pharmacy_order_refunded',
      'pharmacy_dispute_resolved',
    ]);
    const o = order();
    // Same order and round: the same key, so the outbox sends one.
    const keys = t.sent.map((n) => n.dedupeKey);
    expect(keys[0]).toMatch(/:unavailable:round1$/);
    expect(keys[0]!.replace(/^pharmacy:[0-9a-f]+:/, '')).toBe(
      keys[1]!.replace(/^pharmacy:[0-9a-f]+:/, ''),
    );
    expect(new Set(t.sent.map((n) => n.dedupeKey)).size).toBeGreaterThan(1);
    expect(o).toBeDefined();
  });

  it('gives a rejected or unanswered order no second refund message', async () => {
    const t = setup();
    await t.service.onRefund(order({ status: 'rejected' }), 'full', 35000);
    await t.service.onRefund(
      order({ status: 'cancelled', partialFill: { changeId: 'c', status: 'expired' } }),
      'full',
      35000,
    );
    expect(t.sent).toHaveLength(0);
  });

  it('sends nothing for statuses that have no message, and nothing to the patient for a new paid order', async () => {
    const t = setup();
    await t.service.onOrderChange('payment_pending', order({ status: 'placed' }));
    await t.service.onOrderChange('accepted', order({ status: 'dispatched' }));
    await t.service.onOrderChange('payment_pending', order({ status: 'cancelled' }));
    await t.service.onOrderChange('payment_pending', order({ status: 'expired' }));
    expect(t.sent).toHaveLength(0);
  });

  it('never puts a medicine name, the phone, an address or the delivery code in any message', async () => {
    const t = setup();
    const statuses = ['accepted', 'rejected', 'packed', 'out_for_delivery', 'delivered'] as const;
    for (const status of statuses) await t.service.onOrderChange('placed', order({ status }));
    await t.service.onItemsUnavailable(
      order({ status: 'accepted', partialFill: { changeId: 'r', status: 'awaiting_patient' } }),
    );
    await t.service.onOrderChange(
      'accepted',
      order({ status: 'cancelled', partialFill: { changeId: 'r', status: 'expired' } }),
    );
    await t.service.onRefund(order({ status: 'cancelled' }), 'full', 35000);
    await t.service.onDisputeResolved(order({ status: 'delivered' }), 'd');
    expect(t.sent.length).toBeGreaterThanOrEqual(9);
    const forbidden = [...MEDICINES, PHONE, ADDRESS_LINE, 'Ring twice', SEALED, OTP_HASH, 'Asha'];
    for (const n of t.sent) {
      const key = n.template as TemplateKey;
      for (const lang of ['en', 'hi'] as const) {
        const text = renderTemplate(key, lang, params(n));
        for (const word of forbidden) expect(text).not.toContain(word);
        expect(text).not.toMatch(/\b\d{6}\b/); // a six-digit code
      }
      expect(WHATSAPP_TEMPLATES[key].category).toBe('UTILITY');
      expect(n.secret).toBeUndefined();
      for (const p of params(n)) {
        expect(p).toMatch(/^(PH-\d{8}-\d{4}|Sharma Medical Store|\d{1,6})$/);
      }
    }
  });

  it('emails the owner and staff with orders permission once, with the number and item count only', async () => {
    const t = setup();
    const o = order({ status: 'placed' });
    await t.service.onOrderChange('payment_pending', o);
    await t.service.onOrderChange('payment_pending', o);
    expect(t.emails.map((e) => e.to).sort()).toEqual([
      'owner@shop.example',
      'pharmacist@shop.example',
    ]);
    for (const e of t.emails) {
      expect(e.templateKey).toBe(PHARMACY_NEW_ORDER_EMAIL);
      expect(e.params).toEqual(['PH-20261128-4821', '6']);
      for (const word of [...MEDICINES, PHONE, ADDRESS_LINE, 'Asha'])
        expect(JSON.stringify(e)).not.toContain(word);
    }
    expect(t.sent).toHaveLength(0);
  });

  it('counts only the lines still on the order in the shop email', async () => {
    const t = setup();
    const o = order({
      status: 'placed',
      items: [
        { productId: new Types.ObjectId(), name: 'A', qty: 2, removed: false },
        { productId: new Types.ObjectId(), name: 'B', qty: 5, removed: true },
      ],
    });
    await t.service.onOrderChange('payment_pending', o);
    expect(t.emails[0]?.params).toEqual(['PH-20261128-4821', '2']);
  });

  it('never breaks the order when sending fails', async () => {
    const failing = setup({ outboxFails: true });
    await expect(
      failing.service.onOrderChange('placed', order({ status: 'accepted' })),
    ).resolves.toBeUndefined();
    await expect(
      failing.service.onRefund(order({ status: 'cancelled' }), 'full', 100),
    ).resolves.toBeUndefined();
    await expect(
      failing.service.onItemsUnavailable(
        order({ partialFill: { changeId: 'x', status: 'awaiting_patient' } }),
      ),
    ).resolves.toBeUndefined();
    const noEmail = setup({ people: [{ email: 'bad', role: 'owner', permissions: [] }] });
    await expect(
      noEmail.service.onOrderChange('payment_pending', order({ status: 'placed' })),
    ).resolves.toBeUndefined();
  });
});
