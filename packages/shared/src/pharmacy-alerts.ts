/**
 * Pharmacy, stock alerts for the shop (contract 6.36.0, PH-65). Anyone with the `products`
 * permission may read them. Only active products count. Nothing here goes beyond what the console
 * product list already shows: a name, a stock count, the alert threshold and an expiry day.
 */
import { z } from 'zod';
import { IstDateSchema, ObjectIdSchema } from './common';

/** A batch expiring within this many days (IST, today included) is "expiring soon". */
export const PHARMACY_EXPIRY_ALERT_DAYS = 30;
/** How many products each list carries; the counts are always the full numbers. */
export const PHARMACY_ALERTS_LIST_MAX = 20;

export const PharmacyLowStockAlertSchema = z.object({
  productId: ObjectIdSchema,
  name: z.string(),
  stock: z.number().int().min(0),
  lowStockAt: z.number().int().min(0),
});
export type PharmacyLowStockAlert = z.infer<typeof PharmacyLowStockAlertSchema>;

export const PharmacyExpiryAlertSchema = z.object({
  productId: ObjectIdSchema,
  name: z.string(),
  stock: z.number().int().min(0),
  /** The earliest expiry among the product's batches that is expired or within 30 days. */
  nearestExpiry: IstDateSchema,
  expired: z.boolean(),
});
export type PharmacyExpiryAlert = z.infer<typeof PharmacyExpiryAlertSchema>;

/** `GET /console/workspaces/:id/pharmacy/alerts`. Low stock includes out of stock (stock 0). */
export const PharmacyAlertsSchema = z.object({
  today: IstDateSchema,
  lowStockCount: z.number().int().min(0),
  expiringCount: z.number().int().min(0),
  lowStock: z.array(PharmacyLowStockAlertSchema).max(PHARMACY_ALERTS_LIST_MAX),
  expiring: z.array(PharmacyExpiryAlertSchema).max(PHARMACY_ALERTS_LIST_MAX),
});
export type PharmacyAlerts = z.infer<typeof PharmacyAlertsSchema>;
