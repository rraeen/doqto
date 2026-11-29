import {
  OBJECT_ID_REGEX,
  PHARMACY_GST_EXPORT_COLUMNS,
  PHARMACY_GST_EXPORT_MAX_INVOICES,
  PharmacyGstExportQuerySchema,
} from '@doqto/shared';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { WorkspacesService } from '../console-auth/workspaces.service';
import { PharmacyInvoice, type InvoiceSnapshot } from './pharmacy-invoice.schema';
import { renderInvoicePdf } from './pharmacy-invoice-pdf';
import {
  creditShare,
  financialYear,
  invoiceNumber,
  invoiceTotals,
  istDay,
  monthRange,
  shopCodeOf,
  splitTax,
} from './pharmacy-invoice-math';
import { toCsv } from './pharmacy-csv';
import { PharmacyOrder, type PharmacyOrderDocument } from './pharmacy-order.schema';
import { PHARMACY_NEED, pharmacyScope } from './pharmacy-scope';
import { PharmacyProduct, PharmacyShop } from './pharmacy.schema';

/** The GST export is for the owner and a manager: `shopSettings` is theirs, a pharmacist has no such permission. */
const GST_EXPORT_NEED = ['shopSettings'] as const;

/** Tries to take a serial this many times before giving up (each failed try means someone else took it). */
const SERIAL_TRIES = 200;

const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);

type KeyPattern = { keyPattern?: Record<string, unknown> };
const duplicateOn = (e: unknown, field: string): boolean =>
  (e as { code?: unknown } | null)?.code === 11000 &&
  Object.keys((e as KeyPattern).keyPattern ?? {}).includes(field);
const isDuplicate = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === 11000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const deliveredAtOf = (o: PharmacyOrderDocument): Date | null =>
  [...o.statusHistory].reverse().find((h) => h.status === 'delivered' || h.status === 'picked_up')
    ?.at ?? null;

const rupees = (paise: number): number => Number((paise / 100).toFixed(2));

/**
 * Tax invoices and the GST sales export (PH-63).
 *
 * **Numbering, honestly.** A serial is claimed only by inserting the invoice that carries it: the
 * next serial is the shop's highest in that financial year plus one, and the insert is checked by a
 * unique index on shop, year and serial. If another request took it first the insert fails, nothing
 * is stored, and we try the next one. So a failure, a retry or a crash cannot use up a number and
 * leave a gap, and two orders can never share one. Serials stay consecutive as long as no invoice
 * record is deleted (nothing here deletes any). Under heavy parallel use some requests retry a few
 * times; the volume of one pharmacy makes that rare. Order of numbers is the order invoices were
 * first made, which is not always the delivery order. The financial year follows the delivery date
 * in IST.
 *
 * An invoice is made once per order (unique `orderId`) and printed from its stored snapshot, so
 * asking again gives the same number and the same content. Invoice content is never logged.
 */
@Injectable()
export class PharmacyInvoicesService {
  private readonly logger = new Logger(PharmacyInvoicesService.name);

  constructor(
    @InjectModel(PharmacyInvoice.name) private readonly invoices: Model<PharmacyInvoice>,
    @InjectModel(PharmacyOrder.name) private readonly orders: Model<PharmacyOrder>,
    @InjectModel(PharmacyShop.name) private readonly shops: Model<PharmacyShop>,
    @InjectModel(PharmacyProduct.name) private readonly products: Model<PharmacyProduct>,
    private readonly workspaces: WorkspacesService,
  ) {}

  // ---- Downloads ---------------------------------------------------------------------------------

  /** The patient's own delivered order, as a PDF. Another patient's order is 404. */
  async patientInvoice(
    userId: string,
    orderId: string,
  ): Promise<{ pdf: Buffer; filename: string }> {
    if (!OBJECT_ID_REGEX.test(orderId)) throw AppException.notFound('Order not found');
    const order = await this.orders
      .findOne({ _id: orderId, userId: new Types.ObjectId(userId) })
      .exec();
    if (!order) throw AppException.notFound('Order not found');
    return this.pdfOf(order);
  }

  /** An order of the shop, as a PDF, for a member with the `orders` permission. */
  async shopInvoice(
    accountId: string,
    unitId: string,
    orderId: string,
  ): Promise<{ pdf: Buffer; filename: string }> {
    await pharmacyScope(this.workspaces, accountId, unitId, PHARMACY_NEED.ordersRead);
    if (!OBJECT_ID_REGEX.test(orderId)) throw AppException.notFound('Order not found');
    const order = await this.orders
      .findOne({ _id: orderId, unitId: new Types.ObjectId(unitId) })
      .exec();
    if (!order) throw AppException.notFound('Order not found');
    return this.pdfOf(order);
  }

  private async pdfOf(order: PharmacyOrderDocument): Promise<{ pdf: Buffer; filename: string }> {
    const inv = await this.ensureInvoice(order);
    return {
      pdf: renderInvoicePdf({
        number: inv.number,
        orderNumber: inv.orderNumber,
        paymentMethod: order.payment.method,
        snapshot: inv.snapshot,
      }),
      filename: `invoice-${inv.number.replace(/\//g, '-')}.pdf`,
    };
  }

  // ---- Making the invoice -------------------------------------------------------------------------

  /** The invoice of a delivered order: the stored one, or a new one with the next serial. */
  async ensureInvoice(order: PharmacyOrderDocument): Promise<PharmacyInvoice> {
    const existing = await this.invoices.findOne({ orderId: order._id }).lean().exec();
    if (existing) return existing;
    // A fresh read: the order may have moved since the caller read it.
    const o = (await this.orders.findById(order._id).exec()) ?? order;
    const deliveredAt =
      o.status === 'delivered' || o.status === 'picked_up' ? deliveredAtOf(o) : null;
    if (!deliveredAt) throw conflict('The invoice is ready once the order is delivered');

    const snapshot = await this.snapshotOf(o, deliveredAt);
    const fy = financialYear(snapshot.deliveredOn);
    const code = shopCodeOf(o.unitId.toHexString());

    for (let attempt = 0; attempt < SERIAL_TRIES; attempt += 1) {
      const last = await this.invoices
        .findOne({ unitId: o.unitId, fy }, { seq: 1 })
        .sort({ seq: -1 })
        .lean()
        .exec();
      const seq = (last?.seq ?? 0) + 1;
      try {
        const created = await this.invoices.create({
          unitId: o.unitId,
          orderId: o._id,
          userId: o.userId,
          orderNumber: o.number,
          number: invoiceNumber(code, fy, seq),
          fy,
          seq,
          issuedAt: new Date(),
          snapshot,
        });
        return created.toObject();
      } catch (e) {
        if (!isDuplicate(e)) throw e;
        if (duplicateOn(e, 'orderId')) {
          // Another request made this order's invoice first: that one stands, and no serial was used.
          const mine = await this.invoices.findOne({ orderId: o._id }).lean().exec();
          if (mine) return mine;
        }
        // Someone took this serial: look again, after a short random pause so the retries spread out.
        await sleep(Math.floor(Math.random() * 8));
      }
    }
    this.logger.error(`Could not number the invoice of order ${o.number}`);
    throw conflict('The invoice could not be numbered right now. Please try again.');
  }

  private async snapshotOf(o: PharmacyOrderDocument, deliveredAt: Date): Promise<InvoiceSnapshot> {
    const shop = await this.shops.findOne({ unitId: o.unitId }).lean().exec();
    const address = (o.address ?? null) as Record<string, string | null | undefined> | null;
    const buyerState = address?.state ?? null;
    const intraState =
      !!buyerState &&
      !!shop?.state &&
      buyerState.trim().toLowerCase() === shop.state.trim().toLowerCase();

    // HSN is read from the product now and kept on the invoice from here on.
    const products = await this.products
      .find({ _id: { $in: o.items.map((i) => i.productId) } }, { hsn: 1 })
      .lean()
      .exec();
    const hsnOf = new Map(products.map((p) => [p._id.toHexString(), p.hsn ?? null]));

    const t = invoiceTotals(
      o.items.map((i) => ({
        name: i.name,
        strength: i.strength,
        packSize: i.packSize,
        hsn: hsnOf.get(i.productId.toHexString()) ?? null,
        qty: i.qty,
        pricePaise: i.pricePaise,
        gstPercent: i.gstPercent,
      })),
      intraState,
    );
    return {
      shop: {
        name: shop?.name ?? o.shop.name,
        addressLine: shop?.addressLine ?? o.shop.addressLine,
        city: shop?.city ?? o.shop.city,
        state: shop?.state ?? '',
        pincode: shop?.pincode ?? '',
        gstNumber: shop?.gstNumber ?? null,
        licenceNumber: shop?.licence?.number ?? '',
      },
      buyer: {
        name: address?.name ?? null,
        addressLines: address
          ? [
              [address.line1, address.line2].filter(Boolean).join(', '),
              [address.city, address.state, address.pincode].filter(Boolean).join(', '),
            ].filter(Boolean)
          : [],
        state: buyerState,
      },
      deliveredOn: istDay(deliveredAt),
      lines: t.lines,
      taxByRate: t.taxByRate,
      intraState,
      itemsPaise: t.itemsPaise,
      taxablePaise: t.taxablePaise,
      gstPaise: t.gstPaise,
      deliveryFeePaise: o.bill.deliveryFeePaise,
      totalPaise: t.itemsPaise + o.bill.deliveryFeePaise,
    };
  }

  // ---- GST sales export ---------------------------------------------------------------------------

  /**
   * The CSV of one IST month: a row per GST rate of each invoice delivered in it, and a negative
   * `Credit` row per refund processed in it. Makes any missing invoice of the month first, oldest
   * delivery first, so the file is complete and the numbers follow the dates.
   */
  async gstCsv(
    accountId: string,
    unitId: string,
    rawQuery: unknown,
  ): Promise<{ csv: string; filename: string }> {
    const { month } = zodCheck(PharmacyGstExportQuerySchema, rawQuery);
    await pharmacyScope(this.workspaces, accountId, unitId, GST_EXPORT_NEED);
    const unit = new Types.ObjectId(unitId);
    const { start, end } = monthRange(month);

    const delivered = await this.orders
      .find({
        unitId: unit,
        status: { $in: ['delivered', 'picked_up'] },
        statusHistory: {
          $elemMatch: { status: { $in: ['delivered', 'picked_up'] }, at: { $gte: start, $lt: end } },
        },
      })
      .limit(PHARMACY_GST_EXPORT_MAX_INVOICES)
      .exec();
    delivered.sort((a, b) => deliveredAtOf(a)!.getTime() - deliveredAtOf(b)!.getTime());
    for (const o of delivered) await this.ensureInvoice(o);

    const rows: (string | number)[][] = [[...PHARMACY_GST_EXPORT_COLUMNS]];
    const inMonth = await this.invoices
      .find({ unitId: unit, orderId: { $in: delivered.map((o) => o._id) } })
      .sort({ 'snapshot.deliveredOn': 1, fy: 1, seq: 1 })
      .lean()
      .exec();
    for (const inv of inMonth) {
      const s = inv.snapshot;
      const rates = s.taxByRate.map((r) => ({ ...r }));
      // The delivery fee has no GST: it goes with the 0% rows.
      if (s.deliveryFeePaise > 0) {
        const zero = rates.find((r) => r.gstPercent === 0);
        if (zero) zero.taxablePaise += s.deliveryFeePaise;
        else
          rates.unshift({
            gstPercent: 0,
            taxablePaise: s.deliveryFeePaise,
            gstPaise: 0,
            cgstPaise: 0,
            sgstPaise: 0,
            igstPaise: 0,
          });
      }
      for (const r of rates) {
        rows.push([
          'Invoice',
          inv.number,
          s.deliveredOn,
          inv.orderNumber,
          s.shop.gstNumber ?? '',
          s.buyer.state ?? '',
          r.gstPercent,
          rupees(r.taxablePaise),
          rupees(r.cgstPaise),
          rupees(r.sgstPaise),
          rupees(r.igstPaise),
          rupees(r.gstPaise),
          rupees(r.taxablePaise + r.gstPaise),
        ]);
      }
    }

    // Refunds processed in the month, for delivered orders (the ones that have a tax invoice).
    const refunded = await this.orders
      .find({
        unitId: unit,
        status: { $in: ['delivered', 'picked_up'] },
        'payment.refunds': { $elemMatch: { status: 'processed', at: { $gte: start, $lt: end } } },
      })
      .limit(PHARMACY_GST_EXPORT_MAX_INVOICES)
      .exec();
    const credits: { at: Date; row: (string | number)[] }[] = [];
    for (const o of refunded) {
      const inv = await this.ensureInvoice(o);
      const s = inv.snapshot;
      for (const r of o.payment.refunds) {
        if (r.status !== 'processed' || r.at < start || r.at >= end) continue;
        const share = creditShare(r.amountPaise, s.totalPaise, s.gstPaise);
        const split = splitTax(share.gstPaise, s.intraState);
        credits.push({
          at: r.at,
          row: [
            'Credit',
            inv.number,
            istDay(r.at),
            inv.orderNumber,
            s.shop.gstNumber ?? '',
            s.buyer.state ?? '',
            '',
            -rupees(share.taxablePaise),
            -rupees(split.cgstPaise),
            -rupees(split.sgstPaise),
            -rupees(split.igstPaise),
            -rupees(share.gstPaise),
            -rupees(r.amountPaise),
          ],
        });
      }
    }
    credits.sort((a, b) => a.at.getTime() - b.at.getTime());
    for (const c of credits) rows.push(c.row);

    return { csv: toCsv(rows), filename: `gst-sales-${month}.csv` };
  }
}
