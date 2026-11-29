'use client';

import {
  PHARMACY_COD_MAX_PAISE,
  PHARMACY_ORDER_NOTE_MAX,
  type CreatePharmacyOrderRequest,
  type CreatePharmacyOrderResponse,
} from '@doqto/shared';
import { ArrowLeft, ShoppingCart, Store } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Textarea } from '@/components/ui/input';
import { LoadError } from '@/components/ui/load-error';
import { PhoneInput } from '@/components/ui/phone-input';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n/provider';
import { env } from '@/lib/env';
import { normaliseIndianDigits, toE164 } from '@/lib/phone';
import { usePharmacyCart, usePharmacyShop } from '@/lib/pharmacy';
import {
  checkoutProblemOf,
  useCreatePharmacyOrder,
  usePayPharmacyOrder,
  type CheckoutProblem,
  type PayResult,
} from '@/lib/pharmacy-checkout';
import { useMe } from '@/lib/session';
import { AddressPicker } from './address-picker';
import { BillSummary } from './bill-summary';
import { PaymentRetryPanel } from './payment-retry-panel';
import { PharmacyHeader, useMoney } from './pharmacy-shared';

type NotDone = Exclude<PayResult['kind'], 'paid'>;

/**
 * Checkout: delivery only, online payment only (owner decisions). The address comes from the
 * address book (required), the bill is the server's, and Pay can only be pressed once at a time:
 * a double click sends one request with one idempotency key, so one order.
 */
export function CheckoutPage() {
  const { t } = useI18n();
  const money = useMoney();
  const router = useRouter();
  const me = useMe();
  // Delivery or pickup (PH-102). Pickup has no address and no fee; payment is online either way.
  const [mode, setMode] = useState<'delivery' | 'pickup'>('delivery');
  // PH-100: the delivery fee is the server's, by distance to the chosen address.
  const [addressId, setAddressId] = useState<string | null>(null);
  const cart = usePharmacyCart(
    Boolean(me.data),
    mode,
    mode === 'delivery' && addressId ? addressId : undefined,
  );
  const pickupShop = usePharmacyShop(mode === 'pickup' ? (cart.data?.shop?.slug ?? '') : '');
  const create = useCreatePharmacyOrder();
  const pay = usePayPharmacyOrder();

  const [digits, setDigits] = useState<string | null>(null);
  const [note, setNote] = useState('');
  // Cash on delivery (PH-101): paid to the Doqto delivery person; nothing is paid online.
  const [method, setMethod] = useState<'online' | 'cod'>('online');
  const [errors, setErrors] = useState<{ address?: string; phone?: string }>({});
  const [problem, setProblem] = useState<CheckoutProblem>();
  // An order that was placed but not paid yet: paying is retried on it, never a second order.
  const [pending, setPending] = useState<{
    response: CreatePharmacyOrderResponse;
    reason: NotDone;
  }>();
  const lock = useRef(false);

  const header = (
    <PharmacyHeader
      title={t('pharmacy.checkout.title')}
      back={
        <Link
          href="/pharmacy/cart"
          className="inline-flex min-h-tap items-center gap-1 text-sm font-medium text-brand-700"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t('pharmacy.checkout.back')}
        </Link>
      }
    />
  );

  if (me.isPending) return <Skeleton className="h-40 w-full rounded-3xl" aria-busy />;
  if (!me.data) {
    return (
      <div>
        {header}
        <EmptyState
          icon={ShoppingCart}
          title={t('pharmacy.checkout.signIn')}
          action={
            <Link
              href={`/login?next=${encodeURIComponent('/pharmacy/checkout')}`}
              className={buttonVariants()}
            >
              {t('pharmacy.addresses.signInCta')}
            </Link>
          }
        />
      </div>
    );
  }

  // The order exists but is not paid: the retry panel is all there is to do.
  if (pending) {
    return (
      <div className="space-y-5">
        {header}
        <PaymentRetryPanel
          order={pending.response.order}
          reason={pending.reason}
          showViewOrder
          onPaid={(order) => router.push(`/pharmacy/orders/${order.id}?placed=1`)}
        />
      </div>
    );
  }

  if (cart.isPending) return <Skeleton className="h-40 w-full rounded-3xl" aria-busy />;
  if (cart.isError) return <LoadError error={cart.error} onRetry={() => void cart.refetch()} />;
  const c = cart.data;
  if (c.lines.length === 0) {
    return (
      <div>
        {header}
        <EmptyState
          icon={ShoppingCart}
          title={t('pharmacy.checkout.empty')}
          action={
            <Link href="/pharmacy" className={buttonVariants()}>
              {t('pharmacy.checkout.emptyCta')}
            </Link>
          }
        />
      </div>
    );
  }

  const phoneDigits = digits ?? normaliseIndianDigits(me.data.phone);
  // While the server says the price moved, the bill shown is the one it sent back.
  const bill = problem?.kind === 'price_changed' ? problem.details.bill : c.bill;
  const submitting = create.isPending || pay.isPending;
  // The shop takes cash and the order is inside the limit; over it, the limit is explained.
  const codShop = mode === 'delivery' && Boolean(c.shop?.codEnabled);
  const codOver = bill.totalPaise > PHARMACY_COD_MAX_PAISE;
  const useCod = method === 'cod' && codShop && !codOver;

  async function submit(expectedTotalPaise: number, paymentMethod: 'online' | 'cod') {
    if (lock.current) return;
    const next: typeof errors = {};
    if (mode === 'delivery' && !addressId) next.address = t('pharmacy.checkout.errAddress');
    const phone = toE164(phoneDigits);
    if (!phone) next.phone = t('pharmacy.checkout.errPhone');
    setErrors(next);
    if ((mode === 'delivery' && !addressId) || !phone) return;

    lock.current = true;
    setProblem(undefined);
    try {
      const body: CreatePharmacyOrderRequest = {
        fulfilment: mode,
        ...(mode === 'delivery' && addressId ? { addressId } : {}),
        phone,
        paymentMethod,
        expectedTotalPaise,
        ...(note.trim() ? { note: note.trim() } : {}),
      };
      const response = await create.mutateAsync(body);
      if (!response.payment) {
        router.push(`/pharmacy/orders/${response.order.id}?placed=1`);
        return;
      }
      const result = await pay.mutateAsync({
        response,
        patientName: me.data?.name ?? '',
        patientPhone: me.data?.phone ?? '',
      });
      if (result.kind === 'paid') router.push(`/pharmacy/orders/${result.order.id}?placed=1`);
      else setPending({ response, reason: result.kind });
    } catch (err) {
      setProblem(checkoutProblemOf(err));
    } finally {
      lock.current = false;
    }
  }

  const priceChanged = problem?.kind === 'price_changed' ? problem.details : null;

  return (
    <div className="space-y-5">
      {header}

      <section aria-labelledby="co-delivery" className="neu-card space-y-4 rounded-3xl p-5">
        <div
          role="radiogroup"
          aria-label={t('pharmacy.checkout.fulfilmentLabel')}
          className="flex gap-2"
        >
          {(['delivery', 'pickup'] as const).map((m) => {
            const available =
              m === 'delivery'
                ? (c.shop?.deliveryEnabled ?? true)
                : (c.shop?.pickupEnabled ?? true);
            return (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                disabled={!available}
                onClick={() => {
                  setMode(m);
                  setProblem(undefined);
                }}
                className={`min-h-tap flex-1 rounded-2xl border px-3 text-sm font-medium disabled:opacity-50 ${
                  mode === m
                    ? 'border-brand-500 bg-brand-50 text-brand-700'
                    : 'border-line text-ink'
                }`}
              >
                {t(
                  m === 'delivery'
                    ? 'pharmacy.checkout.fulfilmentDelivery'
                    : 'pharmacy.checkout.fulfilmentPickup',
                )}
              </button>
            );
          })}
        </div>
        {mode === 'delivery' ? (
          <>
            <h2 id="co-delivery" className="text-lg font-semibold text-ink">
              {t('pharmacy.checkout.deliveryTitle')}
            </h2>
            <p className="text-sm text-ink-muted">{t('pharmacy.checkout.deliveryNote')}</p>
            <AddressPicker
              value={addressId}
              onChange={(id) => {
                setAddressId(id);
                setErrors((e) => ({ ...e, address: undefined }));
                // A different address can change what the pharmacy can deliver.
                if (problem?.kind === 'not_serviceable') setProblem(undefined);
              }}
            />
            {errors.address && (
              <p role="alert" className="text-sm text-danger">
                {errors.address}
              </p>
            )}
          </>
        ) : (
          <PickupInfo shop={pickupShop.data ?? null} />
        )}
        <Field
          label={t('pharmacy.checkout.phone')}
          hint={t('pharmacy.checkout.phoneHint')}
          error={errors.phone}
        >
          {({ id, describedBy, invalid }) => (
            <PhoneInput
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              defaultDigits={phoneDigits}
              onValueChange={(_e164, d) => setDigits(d)}
            />
          )}
        </Field>
        <Field label={t('pharmacy.checkout.note')} hint={t('pharmacy.checkout.noteHint')}>
          {({ id, describedBy }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              maxLength={PHARMACY_ORDER_NOTE_MAX}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
      </section>

      <section aria-labelledby="co-summary" className="neu-card space-y-3 rounded-3xl p-5">
        <h2 id="co-summary" className="text-lg font-semibold text-ink">
          {t('pharmacy.checkout.summary')}
        </h2>
        {c.shop && (
          <p className="text-sm text-ink-muted">
            {t('pharmacy.checkout.from', { shop: c.shop.name })}
          </p>
        )}
        <ul className="space-y-1 text-sm text-ink">
          {c.lines.map((l) => (
            <li key={l.productId} className="flex justify-between gap-3">
              <span className="min-w-0">
                {t('pharmacy.checkout.lineQty', { name: l.name, qty: l.qty })}
              </span>
              <span className="shrink-0">{money(l.linePaise)}</span>
            </li>
          ))}
        </ul>
        <BillSummary bill={bill} deliveryPending={mode === 'delivery' && !addressId} />
        {mode === 'delivery' && addressId && c.delivery?.deliverable === false && (
          <p role="alert" className="text-sm font-medium text-danger">
            {t('pharmacy.checkout.tooFar')}
          </p>
        )}
        {mode === 'delivery' &&
          addressId &&
          c.delivery?.deliverable &&
          c.delivery.distanceKm !== null && (
            <p className="text-xs text-ink-muted">
              {t('pharmacy.checkout.distanceNote', { km: c.delivery.distanceKm })}
            </p>
          )}
      </section>

      <ProblemNotice problem={problem} />

      <section aria-labelledby="co-pay" className="neu-card space-y-3 rounded-3xl p-5">
        <h2 id="co-pay" className="text-lg font-semibold text-ink">
          {t('pharmacy.checkout.payment')}
        </h2>
        {codShop ? (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-ink">
              {t('pharmacy.checkout.methodTitle')}
            </legend>
            {(['online', 'cod'] as const).map((m) => (
              <label key={m} className="flex min-h-tap items-center gap-3 text-sm text-ink">
                <input
                  type="radio"
                  name="co-method"
                  value={m}
                  checked={method === m}
                  disabled={m === 'cod' && codOver}
                  onChange={() => setMethod(m)}
                />
                {t(m === 'cod' ? 'pharmacy.checkout.methodCod' : 'pharmacy.checkout.methodOnline')}
              </label>
            ))}
            {codOver && (
              <p className="text-sm text-ink-muted">
                {t('pharmacy.checkout.codOverLimit', { limit: money(PHARMACY_COD_MAX_PAISE) })}
              </p>
            )}
          </fieldset>
        ) : null}
        <p className="text-sm text-ink-muted">
          {t(useCod ? 'pharmacy.checkout.codNote' : 'pharmacy.checkout.onlineOnly')}
        </p>
        {env.demoMode && !useCod && (
          <p className="text-xs text-ink-muted">{t('pharmacy.checkout.demoNote')}</p>
        )}
        <div>
          <p className="text-sm font-medium text-ink">{t('pharmacy.checkout.readTitle')}</p>
          <ul className="mt-1 space-y-0.5 text-sm">
            {(
              [
                ['returns', 'pharmacy.checkout.policyReturns'],
                ['delivery', 'pharmacy.checkout.policyDelivery'],
                ['privacy', 'pharmacy.checkout.policyPrivacy'],
              ] as const
            ).map(([anchor, key]) => (
              <li key={anchor}>
                <Link
                  href={`/pharmacy/policies#${anchor}`}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex min-h-tap items-center font-medium text-brand-700 underline-offset-2 hover:underline"
                >
                  {t(key)}
                </Link>
              </li>
            ))}
          </ul>
        </div>
        {priceChanged ? (
          <Button
            type="button"
            size="lg"
            loading={submitting}
            disabled={submitting}
            onClick={() => void submit(priceChanged.newTotalPaise, useCod ? 'cod' : 'online')}
          >
            {t('pharmacy.checkout.confirmNew', { amount: money(priceChanged.newTotalPaise) })}
          </Button>
        ) : (
          <Button
            type="button"
            size="lg"
            loading={submitting}
            disabled={submitting || !c.canCheckout}
            onClick={() => void submit(c.bill.totalPaise, useCod ? 'cod' : 'online')}
          >
            {t(useCod ? 'pharmacy.checkout.placeCod' : 'pharmacy.checkout.pay', {
              amount: money(c.bill.totalPaise),
            })}
          </Button>
        )}
        {!c.canCheckout && (
          <Link
            href="/pharmacy/cart"
            className="block text-center text-sm font-medium text-brand-700"
          >
            {t('pharmacy.checkout.blocked')} {t('pharmacy.checkout.fixCart')}
          </Link>
        )}
      </section>
    </div>
  );
}

type Hours = readonly { day: number; start: string; end: string }[];

/** Today's opening sessions of the shop in IST ("09:00 - 21:00"), or `null` when it is closed today. */
function todayHours(hours: Hours): string | null {
  const day = new Date(Date.now() + 5.5 * 3_600_000).getUTCDay();
  const blocks = hours
    .filter((h) => h.day === day)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map((h) => `${h.start} - ${h.end}`);
  return blocks.length > 0 ? blocks.join(', ') : null;
}

/** Pickup: where to go, today's hours, and the rule. No address is asked for. */
function PickupInfo({
  shop,
}: {
  shop: { name: string; addressLine: string; hours: Hours } | null;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-2" data-testid="pickup-info">
      <h2 id="co-delivery" className="flex items-center gap-2 text-lg font-semibold text-ink">
        <Store className="size-5 text-brand-700" aria-hidden />
        {t('pharmacy.checkout.pickupTitle')}
      </h2>
      {shop && (
        <>
          <p className="text-sm text-ink">
            {t('pharmacy.checkout.pickupShop', { shop: shop.name, address: shop.addressLine })}
          </p>
          <p className="text-sm text-ink-muted">
            {t('pharmacy.checkout.pickupHoursToday', {
              hours: todayHours(shop.hours) ?? t('pharmacy.closed'),
            })}
          </p>
        </>
      )}
      <p className="text-sm font-medium text-ink">{t('pharmacy.checkout.pickupNote')}</p>
      <p className="text-sm text-ink-muted">{t('pharmacy.checkout.pickupNoFee')}</p>
    </div>
  );
}

/** What went wrong at checkout, in plain words with the next step. */
function ProblemNotice({ problem }: { problem?: CheckoutProblem }) {
  const { t } = useI18n();
  const money = useMoney();
  if (!problem || problem.kind === 'unauthenticated') return null;

  let body: React.ReactNode;
  let title: string | undefined;
  switch (problem.kind) {
    case 'price_changed':
      title = t('pharmacy.checkout.priceChangedTitle');
      body = t('pharmacy.checkout.priceChangedBody', {
        old: money(problem.details.expectedTotalPaise),
        new: money(problem.details.newTotalPaise),
      });
      break;
    case 'out_of_stock':
      title = t('pharmacy.checkout.outOfStockTitle');
      body = (
        <>
          <ul className="list-disc space-y-0.5 pl-5">
            {problem.details.items.map((i) => (
              <li key={i.productId}>
                {i.availableQty > 0
                  ? t('pharmacy.checkout.outOfStockLine', { name: i.name, count: i.availableQty })
                  : t('pharmacy.checkout.outOfStockNone', { name: i.name })}
              </li>
            ))}
          </ul>
          <Link
            href="/pharmacy/cart"
            className="mt-2 inline-flex min-h-tap items-center font-medium text-brand-700 underline-offset-2 hover:underline"
          >
            {t('pharmacy.checkout.outOfStockCta')}
          </Link>
        </>
      );
      break;
    case 'not_serviceable':
      body = t(`pharmacy.checkout.notServiceable.${problem.details.reason}`);
      break;
    case 'below_minimum':
      body = t('pharmacy.checkout.belowMinimum', {
        min: money(problem.details.minOrderPaise),
        amount: money(problem.details.amountToMinimumPaise),
      });
      break;
    case 'shop_closed':
      body = t('pharmacy.checkout.shopClosed');
      break;
    case 'network':
      body = t('pharmacy.checkout.network');
      break;
    case 'conflict':
      body = t('pharmacy.checkout.conflict');
      break;
    case 'validation':
      body = t('pharmacy.checkout.validation');
      break;
    default:
      body = t('pharmacy.checkout.other');
  }
  return (
    <div
      role="alert"
      className="rounded-3xl border border-danger/30 bg-danger-bg p-4 text-sm text-danger"
    >
      {title && <p className="mb-1 font-semibold">{title}</p>}
      <div>{body}</div>
      {(problem.kind === 'not_serviceable' ||
        problem.kind === 'below_minimum' ||
        problem.kind === 'shop_closed') && (
        <Link
          href="/pharmacy/cart"
          className="mt-2 inline-flex min-h-tap items-center font-medium text-brand-700 underline-offset-2 hover:underline"
        >
          {t('pharmacy.checkout.fixCart')}
        </Link>
      )}
    </div>
  );
}
