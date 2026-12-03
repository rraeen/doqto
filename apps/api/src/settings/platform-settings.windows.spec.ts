import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { toOnlinePayment } from '../labs/lab-presenters';
import { LabBooking, LabBookingSchema } from '../labs/lab.schema';
import { LabsService } from '../labs/labs.service';
import { PharmacyExpiryService, paymentDeadline } from '../pharmacy/pharmacy-expiry.service';
import { PharmacyOrder, PharmacyOrderSchema } from '../pharmacy/pharmacy-order.schema';

/** AD-06: an order or booking keeps the payment window it was made with; none stored means 15. */
describe('payment windows kept on each order (AD-06)', () => {
  let mongod: MongoMemoryServer;
  let conn: Connection;
  let orders: Model<PharmacyOrder>;
  let bookings: Model<LabBooking>;
  const NOW = new Date('2026-12-04T10:00:00.000Z');
  const ago = (m: number) => new Date(NOW.getTime() - m * 60_000);

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongod.getUri(), { dbName: 'ad06w' }).asPromise();
    orders = conn.model(PharmacyOrder.name, PharmacyOrderSchema);
    bookings = conn.model(LabBooking.name, LabBookingSchema);
  }, 120_000);

  afterAll(async () => {
    await conn.close();
    await mongod.stop();
  });

  const insert = async (
    collection: Model<PharmacyOrder>['collection'],
    key: string,
    made: number,
    windowMinutes?: number,
  ) => {
    const _id = new Types.ObjectId();
    await collection.insertOne({
      _id,
      number: _id.toHexString(),
      code: _id.toHexString(),
      status: 'payment_pending',
      statusHistory: [],
      createdAt: ago(made),
      [key]: { status: 'pending', ...(windowMinutes ? { windowMinutes } : {}) },
    });
    return _id;
  };

  it('pharmacy: expires by the stored window, else the built-in one', async () => {
    const plain = await insert(orders.collection, 'payment', 16);
    const long = await insert(orders.collection, 'payment', 20, 30);
    const short = await insert(orders.collection, 'payment', 8, 5);
    const released: string[] = [];
    const service = new PharmacyExpiryService(orders, {
      byId: async (id: string) => (await orders.findById(id).exec())!,
      release: async (o: { _id: Types.ObjectId }) => void released.push(o._id.toHexString()),
    } as never);
    expect(await service.expireUnpaid(NOW)).toEqual({ expired: 2, skipped: 0, failed: 0 });
    expect(released.sort()).toEqual([plain, short].map(String).sort());
    const kept = (await orders.findById(long).exec())!;
    expect(paymentDeadline(kept)).toEqual(new Date(NOW.getTime() + 10 * 60_000));
  });

  it('lab: expires by the stored window, else the built-in one, and says pay by', async () => {
    const plain = await insert(bookings.collection, 'onlinePayment', 16);
    const long = await insert(bookings.collection, 'onlinePayment', 20, 30);
    const short = await insert(bookings.collection, 'onlinePayment', 8, 5);
    const service = Object.assign(Object.create(LabsService.prototype), { bookings }) as LabsService;
    expect(await service.expireUnpaid(NOW)).toBe(2);
    const status = async (id: Types.ObjectId) => (await bookings.findById(id).lean())!.status;
    expect(await status(plain)).toBe('expired');
    expect(await status(short)).toBe('expired');
    expect(await status(long)).toBe('payment_pending');
    const dto = toOnlinePayment((await bookings.findById(long).exec())!);
    expect(dto?.payBy).toBe(new Date(NOW.getTime() + 10 * 60_000).toISOString());
  });
});
