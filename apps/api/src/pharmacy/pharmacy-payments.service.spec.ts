import { Types } from 'mongoose';
import { PharmacyPaymentsService } from './pharmacy-payments.service';

const userId = new Types.ObjectId();
const orderId = new Types.ObjectId();

function setup(opts: { demo?: boolean; signatureOk?: boolean } = {}) {
  const order = {
    _id: orderId,
    userId,
    number: 'PH-20261127-1234',
    status: 'payment_pending',
    payment: {
      gatewayOrderId: 'order_1',
      previousGatewayOrderIds: [],
      amountPaise: 4000,
      status: 'pending',
    },
  };
  const calls = { markPaid: 0, pay: 0 };
  const orderModel = {
    findById: (id: string) => ({
      exec: () => Promise.resolve(String(id) === String(orderId) ? order : null),
    }),
  };
  const provider = { verifyPayment: () => opts.signatureOk ?? false };
  const demo = opts.demo
    ? {
        pay: () => {
          calls.pay += 1;
          return Promise.resolve({ orderId: 'order_1', paymentId: 'p', signature: 's' });
        },
      }
    : null;
  const ordersService = {
    findByGatewayOrderId: () => Promise.resolve(null),
    markPaid: (_o: unknown, paid: { paymentId: string }) => {
      calls.markPaid += 1;
      return Promise.resolve({
        ...order,
        payment: { ...order.payment, paymentId: paid.paymentId },
      });
    },
    present: (o: unknown) => o,
    byId: () => Promise.resolve(order),
  };
  const service = new PharmacyPaymentsService(
    orderModel as never,
    provider as never,
    { addHandler: () => undefined } as never,
    demo as never,
    ordersService as never,
    {} as never,
  );
  return { service, calls };
}

const verifyBody = {
  razorpayOrderId: 'order_1',
  razorpayPaymentId: 'pay_1',
  razorpaySignature: 'sig',
};

describe('PharmacyPaymentsService (PH-44)', () => {
  it('has no demo payment in live mode', async () => {
    const { service, calls } = setup({ demo: false });
    await expect(
      service.demoPay(userId.toHexString(), orderId.toHexString()),
    ).rejects.toMatchObject({ status: 404 });
    expect(calls.pay).toBe(0);
  });

  it('allows the demo payment only for the order of the caller', async () => {
    const { service, calls } = setup({ demo: true });
    await expect(
      service.demoPay(new Types.ObjectId().toHexString(), orderId.toHexString()),
    ).rejects.toMatchObject({
      status: 404,
    });
    expect(calls.pay).toBe(0);
    await service.demoPay(userId.toHexString(), orderId.toHexString());
    expect(calls.pay).toBe(1);
  });

  it('refuses a bad signature without confirming, and an unknown gateway order id', async () => {
    const { service, calls } = setup({ signatureOk: false });
    await expect(
      service.verify(userId.toHexString(), orderId.toHexString(), verifyBody),
    ).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
    await expect(
      service.verify(userId.toHexString(), orderId.toHexString(), {
        ...verifyBody,
        razorpayOrderId: 'order_other',
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.verify(userId.toHexString(), orderId.toHexString(), { razorpayOrderId: 'x' }),
    ).rejects.toMatchObject({
      status: 400,
    });
    expect(calls.markPaid).toBe(0);
  });

  it('confirms through markPaid when the signature is right, for the owner only', async () => {
    const { service, calls } = setup({ signatureOk: true });
    await expect(
      service.verify(new Types.ObjectId().toHexString(), orderId.toHexString(), verifyBody),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.verify(userId.toHexString(), 'not-an-id', verifyBody),
    ).rejects.toMatchObject({ status: 404 });
    expect(calls.markPaid).toBe(0);
    await service.verify(userId.toHexString(), orderId.toHexString(), verifyBody);
    expect(calls.markPaid).toBe(1);
  });

  it('ignores events for orders it does not know', async () => {
    const { service, calls } = setup();
    await service.handle({
      type: 'payment.captured',
      eventId: 'e',
      orderId: 'unknown',
      paymentId: 'p',
      amountPaise: 1,
      at: new Date(),
    });
    await service.handle({
      type: 'payment.failed',
      eventId: 'e2',
      orderId: 'unknown',
      paymentId: 'p',
      at: new Date(),
    });
    expect(calls.markPaid).toBe(0);
  });
});
