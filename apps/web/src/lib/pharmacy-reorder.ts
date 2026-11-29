'use client';

import type {
  PharmacyCart,
  PharmacyOrder,
  PharmacyOrderItem,
  PharmacyProductDetail,
} from '@doqto/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { pharmacyApi } from './api/lazy';
import { env } from './env';
import { pharmacyCartRootKey } from './pharmacy';

/**
 * "Order again" (PH-49): puts an old order's items back in the cart. Every line is checked against
 * what the shop sells now, so a product that is gone, out of stock or prescription-only is left
 * out (and said so), and a quantity above the stock is lowered. The cart is filled in one request,
 * priced by the server as always.
 */

export type SkipReason = 'unavailable' | 'out_of_stock' | 'prescription';

export interface ReorderPlan {
  /** What goes in the cart. */
  add: { productId: string; qty: number; name: string }[];
  /** Lines that stay out, and why. */
  skipped: { productId: string; name: string; reason: SkipReason }[];
  /** Lines added with a smaller quantity than before. */
  reduced: { productId: string; name: string; from: number; to: number }[];
}

/** Decides, line by line, what can be ordered again. `details` is the shop's current product, `null` when it is gone. */
export function planReorder(
  items: readonly PharmacyOrderItem[],
  details: ReadonlyMap<string, PharmacyProductDetail | null>,
): ReorderPlan {
  const plan: ReorderPlan = { add: [], skipped: [], reduced: [] };
  for (const item of items) {
    // A line the shop could not supply was never delivered: it is not part of "the same again".
    if (item.unavailable) continue;
    const now = details.get(item.productId);
    if (!now) {
      plan.skipped.push({ productId: item.productId, name: item.name, reason: 'unavailable' });
    } else if (now.prescriptionRequired) {
      plan.skipped.push({ productId: item.productId, name: item.name, reason: 'prescription' });
    } else if (now.stockStatus === 'out' || now.maxQuantity < 1 || !now.canAddToCart) {
      plan.skipped.push({ productId: item.productId, name: item.name, reason: 'out_of_stock' });
    } else {
      const qty = Math.min(item.qty, now.maxQuantity);
      plan.add.push({ productId: item.productId, qty, name: item.name });
      if (qty < item.qty) {
        plan.reduced.push({ productId: item.productId, name: item.name, from: item.qty, to: qty });
      }
    }
  }
  return plan;
}

export interface ReorderResult {
  plan: ReorderPlan;
  /** The cart after the change, or `null` when nothing could be added. */
  cart: PharmacyCart | null;
}

/**
 * Refills the cart from an order. When the cart holds another shop's items the answer is the usual
 * `different_shop` conflict (read it with `cartConflictOf`); call again with `replace: true` once
 * the patient agrees.
 */
export function useReorderPharmacyOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { order: PharmacyOrder; replace?: boolean }): Promise<ReorderResult> => {
      if (!env.pharmacyEnabled) throw new Error('Pharmacy is not enabled');
      const ids = [...new Set(v.order.items.filter((i) => !i.unavailable).map((i) => i.productId))];
      const found = await Promise.all(
        ids.map(async (id) => [id, await pharmacyApi.getPharmacyProduct(id)] as const),
      );
      const plan = planReorder(v.order.items, new Map(found));
      if (plan.add.length === 0) return { plan, cart: null };
      const cart = await pharmacyApi.putPharmacyCart({
        shopSlug: v.order.shop.slug,
        items: plan.add.map(({ productId, qty }) => ({ productId, qty })),
        replace: v.replace ?? false,
      });
      return { plan, cart };
    },
    onSuccess: (result) => {
      if (result.cart) void qc.invalidateQueries({ queryKey: pharmacyCartRootKey });
    },
  });
}
