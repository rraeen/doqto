import {
  CONTRACT_VERSION,
  CancelPharmacyOrderRequestSchema,
  CreatePharmacyAddressRequestSchema,
  CreatePharmacyOrderRequestSchema,
  DeliverPharmacyOrderRequestSchema,
  ENDPOINTS,
  ERROR_CODES,
  IDEMPOTENCY_KEY_REGEX,
  PHARMACY_COD_MAX_PAISE,
  PHARMACY_ENABLED_PAYMENT_METHODS,
  PHARMACY_ORDER_ACTORS,
  PHARMACY_ORDER_STATUSES,
  PharmacyPriceChangedDetailsSchema,
  PharmacyReasonRequestSchema,
  UpdatePharmacyAddressRequestSchema,
  canTransition,
  isActivePharmacyStatus,
  isPharmacySettlementEligible,
  isPharmacyPaymentMethodEnabled,
  isTerminalPharmacyStatus,
  nextPharmacyStatuses,
  pharmacyStatusReleasesOrder,
  type PharmacyOrderActor,
  type PharmacyOrderStatus,
} from './index';

const id = 'a'.repeat(24);

/** The whole rule book, written out again here so a change to the table must change this test too. */
const ALLOWED: readonly [PharmacyOrderStatus, PharmacyOrderStatus, PharmacyOrderActor][] = [
  ['payment_pending', 'placed', 'patient'],
  ['payment_pending', 'placed', 'system'],
  ['payment_pending', 'cancelled', 'patient'],
  ['payment_pending', 'cancelled', 'system'],
  ['payment_pending', 'expired', 'system'],
  ['placed', 'accepted', 'shop'],
  ['placed', 'rejected', 'shop'],
  ['placed', 'cancelled', 'patient'],
  ['placed', 'cancelled', 'doqto_delivery'],
  ['placed', 'expired', 'system'],
  ['accepted', 'packed', 'shop'],
  ['accepted', 'cancelled', 'patient'],
  ['accepted', 'cancelled', 'shop'],
  ['accepted', 'cancelled', 'doqto_delivery'],
  ['packed', 'dispatched', 'shop'],
  ['packed', 'ready_for_pickup', 'shop'],
  ['packed', 'cancelled', 'doqto_delivery'],
  ['dispatched', 'out_for_delivery', 'doqto_delivery'],
  ['dispatched', 'cancelled', 'doqto_delivery'],
  ['out_for_delivery', 'delivered', 'doqto_delivery'],
  ['out_for_delivery', 'dispatched', 'doqto_delivery'],
  ['out_for_delivery', 'cancelled', 'doqto_delivery'],
  ['ready_for_pickup', 'picked_up', 'shop'],
  ['ready_for_pickup', 'cancelled', 'shop'],
  ['ready_for_pickup', 'cancelled', 'doqto_delivery'],
  ['ready_for_pickup', 'cancelled', 'system'],
];

describe('pharmacy order status table (PH-40)', () => {
  it('lists the statuses and the actors', () => {
    expect([...PHARMACY_ORDER_STATUSES]).toEqual([
      'payment_pending',
      'placed',
      'accepted',
      'rejected',
      'packed',
      'dispatched',
      'out_for_delivery',
      'delivered',
      'cancelled',
      'expired',
      'ready_for_pickup',
      'picked_up',
    ]);
    expect([...PHARMACY_ORDER_ACTORS]).toEqual(['patient', 'shop', 'doqto_delivery', 'system']);
  });

  it('allows exactly the listed moves and refuses every other status pair for every actor', () => {
    let checked = 0;
    for (const from of PHARMACY_ORDER_STATUSES) {
      for (const to of PHARMACY_ORDER_STATUSES) {
        for (const actor of PHARMACY_ORDER_ACTORS) {
          const expected = ALLOWED.some(([f, t, a]) => f === from && t === to && a === actor);
          expect({ from, to, actor, ok: canTransition(from, to, actor) }).toEqual({
            from,
            to,
            actor,
            ok: expected,
          });
          checked += 1;
        }
      }
    }
    expect(checked).toBe(12 * 12 * 4);
  });

  it('never moves out of a finished order or to the same status', () => {
    for (const status of ['rejected', 'delivered', 'cancelled', 'expired', 'picked_up'] as const) {
      expect(isTerminalPharmacyStatus(status)).toBe(true);
      for (const to of PHARMACY_ORDER_STATUSES) {
        for (const actor of PHARMACY_ORDER_ACTORS)
          expect(canTransition(status, to, actor)).toBe(false);
      }
    }
    for (const s of PHARMACY_ORDER_STATUSES) {
      for (const actor of PHARMACY_ORDER_ACTORS) expect(canTransition(s, s, actor)).toBe(false);
    }
  });

  it('keeps delivery with Doqto: the shop stops at dispatched, only Doqto delivers', () => {
    for (const actor of ['patient', 'shop', 'system'] as const) {
      expect(canTransition('dispatched', 'out_for_delivery', actor)).toBe(false);
      expect(canTransition('out_for_delivery', 'delivered', actor)).toBe(false);
    }
    expect(canTransition('packed', 'dispatched', 'shop')).toBe(true);
    expect(canTransition('packed', 'dispatched', 'doqto_delivery')).toBe(false);
    // The shop cannot cancel anything after it has packed the order.
    for (const from of ['packed', 'dispatched', 'out_for_delivery'] as const) {
      expect(canTransition(from, 'cancelled', 'shop')).toBe(false);
      expect(canTransition(from, 'cancelled', 'patient')).toBe(false);
    }
  });

  it('lists the next moves of an actor and which statuses are still open', () => {
    expect(nextPharmacyStatuses('placed', 'shop')).toEqual(['accepted', 'rejected']);
    expect(nextPharmacyStatuses('placed', 'patient')).toEqual(['cancelled']);
    expect(nextPharmacyStatuses('delivered', 'doqto_delivery')).toEqual([]);
    expect(isActivePharmacyStatus('packed')).toBe(true);
    expect(isActivePharmacyStatus('delivered')).toBe(false);
  });

  it('counts an order for settlement only once delivered, and gives stock back on rejection, cancel and expiry', () => {
    for (const s of PHARMACY_ORDER_STATUSES) {
      expect(isPharmacySettlementEligible(s)).toBe(s === 'delivered' || s === 'picked_up');
      expect(pharmacyStatusReleasesOrder(s)).toBe(['rejected', 'cancelled', 'expired'].includes(s));
    }
  });
});

describe('pharmacy checkout and addresses (PH-40)', () => {
  const delivery = {
    fulfilment: 'delivery',
    addressId: id,
    phone: '+919876543210',
    expectedTotalPaise: 12900,
  };

  it('accepts a delivery checkout, defaults to online, and needs an address for delivery only', () => {
    expect(CreatePharmacyOrderRequestSchema.parse(delivery).paymentMethod).toBe('online');
    expect(
      CreatePharmacyOrderRequestSchema.safeParse({ ...delivery, addressId: undefined }).success,
    ).toBe(false);
    expect(
      CreatePharmacyOrderRequestSchema.safeParse({ ...delivery, fulfilment: 'pickup' }).success,
    ).toBe(false);
    expect(
      CreatePharmacyOrderRequestSchema.safeParse({
        ...delivery,
        fulfilment: 'pickup',
        addressId: undefined,
      }).success,
    ).toBe(true);
    // Pickup is paid online only.
    expect(
      CreatePharmacyOrderRequestSchema.safeParse({
        ...delivery,
        fulfilment: 'pickup',
        addressId: undefined,
        paymentMethod: 'cod',
      }).success,
    ).toBe(false);
  });

  it('rejects client totals other than the expected one, bad phones, long notes and unknown keys', () => {
    for (const bad of [
      { ...delivery, totalPaise: 1 },
      { ...delivery, phone: '12345' },
      { ...delivery, note: 'x'.repeat(301) },
      { ...delivery, expectedTotalPaise: -1 },
      { ...delivery, paymentMethod: 'card' },
    ]) {
      expect(CreatePharmacyOrderRequestSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('accepts cash on delivery at checkout (PH-101)', () => {
    expect(
      CreatePharmacyOrderRequestSchema.safeParse({ ...delivery, paymentMethod: 'cod' }).success,
    ).toBe(true);
    expect(PHARMACY_ENABLED_PAYMENT_METHODS).toEqual(['online', 'cod']);
    expect(isPharmacyPaymentMethodEnabled('online')).toBe(true);
    expect(isPharmacyPaymentMethodEnabled('cod')).toBe(true);
    expect(PHARMACY_COD_MAX_PAISE).toBe(200000);
  });

  it('checks idempotency keys, reasons and the delivery code', () => {
    expect(IDEMPOTENCY_KEY_REGEX.test('3f2a9c1e-77aa-4c1d')).toBe(true);
    expect(IDEMPOTENCY_KEY_REGEX.test('short')).toBe(false);
    expect(IDEMPOTENCY_KEY_REGEX.test('has space in it')).toBe(false);
    expect(PharmacyReasonRequestSchema.safeParse({ reason: 'no' }).success).toBe(false);
    expect(PharmacyReasonRequestSchema.safeParse({ reason: 'Out of stock today' }).success).toBe(
      true,
    );
    expect(CancelPharmacyOrderRequestSchema.safeParse({}).success).toBe(true);
    expect(DeliverPharmacyOrderRequestSchema.safeParse({ otp: '123456' }).success).toBe(true);
    expect(DeliverPharmacyOrderRequestSchema.safeParse({ otp: '12345' }).success).toBe(false);
  });

  const address = {
    label: 'Home',
    name: 'Asha Rao',
    phone: '+919876543210',
    line1: '12 Market Road',
    city: 'Lucknow',
    state: 'Uttar Pradesh',
    pincode: '226001',
  };

  it('checks addresses: 6-digit PIN code, one default flag, strict keys', () => {
    expect(CreatePharmacyAddressRequestSchema.parse(address).isDefault).toBe(false);
    expect(
      CreatePharmacyAddressRequestSchema.safeParse({ ...address, pincode: '12345' }).success,
    ).toBe(false);
    expect(
      CreatePharmacyAddressRequestSchema.safeParse({ ...address, pincode: '026001' }).success,
    ).toBe(false);
    expect(
      CreatePharmacyAddressRequestSchema.safeParse({ ...address, patientId: id }).success,
    ).toBe(false);
    expect(UpdatePharmacyAddressRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdatePharmacyAddressRequestSchema.safeParse({ isDefault: true }).success).toBe(true);
  });

  it('describes a price change with the new total', () => {
    const bill = {
      itemsPaise: 10000,
      deliveryFeePaise: 3000,
      gstIncludedPaise: 1000,
      totalPaise: 13000,
      mrpTotalPaise: 12000,
      freeDeliveryApplied: false,
      amountToFreeDeliveryPaise: null,
      minOrderPaise: 0,
      amountToMinimumPaise: 0,
    };
    expect(
      PharmacyPriceChangedDetailsSchema.safeParse({
        expectedTotalPaise: 12900,
        newTotalPaise: 13000,
        bill,
      }).success,
    ).toBe(true);
  });
});

describe('pharmacy order contract surface (PH-40)', () => {
  it('has the new error codes', () => {
    for (const c of [
      'OUT_OF_STOCK',
      'PRICE_CHANGED',
      'NOT_SERVICEABLE',
      'BELOW_MINIMUM',
      'SHOP_CLOSED',
    ]) {
      expect(ERROR_CODES as readonly string[]).toContain(c);
    }
  });

  it('has the routes', () => {
    expect(ENDPOINTS.myAddresses).toBe('/me/addresses');
    expect(ENDPOINTS.myAddress(id)).toBe(`/me/addresses/${id}`);
    expect(ENDPOINTS.myPharmacyOrders.list).toBe('/me/pharmacy-orders');
    expect(ENDPOINTS.myPharmacyOrders.payVerify(id)).toBe(`/me/pharmacy-orders/${id}/pay/verify`);
    expect(ENDPOINTS.consolePharmacy.orderDispatch('u', id)).toBe(
      `/console/workspaces/u/pharmacy/orders/${id}/dispatch`,
    );
    expect(ENDPOINTS.platform.pharmacyOrderDeliver(id)).toBe(
      `/platform/pharmacy-orders/${id}/deliver`,
    );
    // No rider assignment exists on the shop side.
    expect(
      Object.keys(ENDPOINTS.consolePharmacy).filter((k) => /rider|assign|deliver/i.test(k)),
    ).toEqual([]);
  });

  it('is version 6.27 or later', () => {
    expect(CONTRACT_VERSION).toMatch(/^6\.(2[7-9]|[3-9]\d)\./);
  });
});
