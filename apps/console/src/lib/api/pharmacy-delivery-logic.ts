import { isApiError } from '@doqto/api-client';
import {
  PHARMACY_DELIVERY_OTP_ATTEMPTS,
  PHARMACY_DELIVERY_OTP_LENGTH,
  canTransition,
  type PharmacyAdminOrder,
  type PharmacyOrderStatus,
  OBJECT_ID_REGEX,
} from '@doqto/shared';

/** What Doqto delivery staff can do to an order in the admin console (actor `doqto_delivery`). */
export type DeliveryAction = 'start' | 'deliver' | 'cancel' | 'unlock';

/** The order's delivery code is locked after too many wrong entries (`otpAttemptsLeft` is 0). */
export function isOtpLocked(o: Pick<PharmacyAdminOrder, 'status' | 'otpAttemptsLeft'>): boolean {
  return o.status === 'out_for_delivery' && o.otpAttemptsLeft === 0;
}

/**
 * The buttons for an order: what the status table lets `doqto_delivery` do, narrowed by the
 * server's own `actions` list (it can only remove buttons) and by the lock on the delivery code.
 */
export function deliveryActions(
  o: Pick<PharmacyAdminOrder, 'status' | 'actions' | 'otpAttemptsLeft'>,
): DeliveryAction[] {
  const allowed = (to: PharmacyOrderStatus) =>
    canTransition(o.status, to, 'doqto_delivery') && o.actions.includes(to);
  const out: DeliveryAction[] = [];
  const locked = isOtpLocked(o);
  if (allowed('out_for_delivery')) out.push('start');
  if (allowed('delivered') && !locked) out.push('deliver');
  if (locked) out.push('unlock');
  if (allowed('cancelled')) out.push('cancel');
  return out;
}

/** The list tabs of the delivery queue and the status each one asks the API for. */
export const DELIVERY_TABS = ['collect', 'onway', 'delivered', 'problems', 'all'] as const;
export type DeliveryTab = (typeof DELIVERY_TABS)[number];

export const TAB_STATUS: Record<DeliveryTab, PharmacyOrderStatus | undefined> = {
  collect: 'dispatched',
  onway: 'out_for_delivery',
  delivered: 'delivered',
  /** Orders on the way whose delivery code is locked (found from their detail). */
  problems: 'out_for_delivery',
  /** Support search: every order, including unpaid ones. */
  all: undefined,
};

/** `5 min`, `2 h 10 min`, `3 d`: how long ago, for a queue that is worked oldest first. */
export function timeSince(iso: string, now: Date): { unit: 'min' | 'h' | 'd'; text: string } {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 60_000));
  if (minutes < 60) return { unit: 'min', text: `${minutes} min` };
  if (minutes < 24 * 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return { unit: 'h', text: m === 0 ? `${h} h` : `${h} h ${m} min` };
  }
  return { unit: 'd', text: `${Math.floor(minutes / (24 * 60))} d` };
}

/** Over this long waiting to be collected is flagged. */
export const COLLECT_LATE_MINUTES = 45;

export function isLate(iso: string, now: Date): boolean {
  return now.getTime() - Date.parse(iso) > COLLECT_LATE_MINUTES * 60_000;
}

/** Oldest first, the way the queue is worked. */
export function oldestFirst<T extends { placedAt: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => Date.parse(a.placedAt) - Date.parse(b.placedAt));
}

/** Only today's deliveries (the browser's local day). */
export function isToday(iso: string, now: Date): boolean {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return Date.parse(iso) >= start.getTime();
}

/** The six digits of the code, or `null` while the entry is not yet a valid code. */
export function otpProblem(code: string): 'empty' | 'format' | null {
  if (code.trim() === '') return 'empty';
  return new RegExp(`^\\d{${PHARMACY_DELIVERY_OTP_LENGTH}}$`).test(code) ? null : 'format';
}

/** Keeps digits only and at most the code length: what the entry box shows while typing. */
export const cleanOtpInput = (raw: string): string =>
  raw.replace(/\D/g, '').slice(0, PHARMACY_DELIVERY_OTP_LENGTH);

export type DeliveryError =
  | { kind: 'otp_invalid'; attemptsLeft: number }
  | { kind: 'otp_locked' }
  | { kind: 'conflict' }
  | { kind: 'forbidden' }
  | { kind: 'not_found' }
  | { kind: 'invalid' }
  | { kind: 'other' };

/** What went wrong in a call to the delivery routes, in words the screens can branch on. */
export function deliveryError(e: unknown): DeliveryError {
  if (isApiError(e, 'OTP_INVALID')) {
    const left = e.details.attemptsLeft;
    return {
      kind: 'otp_invalid',
      attemptsLeft: typeof left === 'number' ? left : PHARMACY_DELIVERY_OTP_ATTEMPTS,
    };
  }
  if (isApiError(e, 'OTP_LOCKED')) return { kind: 'otp_locked' };
  if (isApiError(e, 'CONFLICT')) return { kind: 'conflict' };
  if (isApiError(e, 'FORBIDDEN') || isApiError(e, 'UNAUTHENTICATED')) return { kind: 'forbidden' };
  if (isApiError(e, 'NOT_FOUND')) return { kind: 'not_found' };
  if (isApiError(e, 'VALIDATION_FAILED')) return { kind: 'invalid' };
  return { kind: 'other' };
}

/** At most this many orders on one sheet. */
export const SHEET_MAX = 50;

/** The order ids of `?ids=a,b,c`: only well-formed ids, no repeats, at most `SHEET_MAX`. */
export function parseSheetIds(raw: string | undefined): string[] {
  const ids = (raw ?? '').split(',').filter((x) => OBJECT_ID_REGEX.test(x));
  return [...new Set(ids)].slice(0, SHEET_MAX);
}
