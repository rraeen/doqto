'use client';

import type { PharmacyRevenue } from '@doqto/shared';
import { isApiError } from '@doqto/api-client';
import { Button } from '@doqto/ui/button';
import { EmptyState } from '@doqto/ui/empty-state';
import { Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { cn } from '@doqto/ui/cn';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, TrendingUp } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  getPharmacyRevenueClient,
  pharmacyRevenueKey,
  type PharmacyRevenueClient,
} from '@/lib/api/pharmacy-revenue';
import {
  RANGE_PRESETS,
  bars,
  dashboardRights,
  formatRupees,
  granularityFor,
  periodLabel,
  presetRange,
  rangeProblem,
  type DashboardRights,
  type DateRange,
  type RangePreset,
} from '@/lib/api/pharmacy-revenue-logic';
import {
  getPharmacyAlertsClient,
  pharmacyAlertsKey,
  type PharmacyAlertsClient,
} from '@/lib/api/pharmacy-alerts';
import { getMe, meKey } from '@/lib/auth';
import { useDashboardText, type DashboardText } from './dashboard-text';

/** The approved pharmacy of the signed-in account and what this person may see of it. */
export function usePharmacyDashboardAccess(): {
  unitId: string | undefined;
  loading: boolean;
  rights: DashboardRights;
} {
  const me = useQuery({ queryKey: meKey, queryFn: getMe, retry: false });
  const ws = me.data?.workspaces.find((w) => w.kind === 'pharmacy' && w.status === 'verified');
  return {
    unitId: ws?.id,
    loading: me.isPending,
    rights: ws
      ? dashboardRights({ role: ws.role, permissions: ws.permissions })
      : { revenue: false, orders: false, dispatch: false, products: false },
  };
}

/** The pharmacy dashboard: money for the owner and managers, quick links for everyone. */
export function PharmacyDashboardScreen({ client }: { client?: PharmacyRevenueClient }) {
  const t = useDashboardText();
  const { unitId, loading, rights } = usePharmacyDashboardAccess();
  if (loading) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        {t('loading')}
      </p>
    );
  }
  if (!unitId) {
    return (
      <p role="alert" className="text-sm text-danger">
        {t('noShop')}
      </p>
    );
  }
  return <PharmacyDashboardPanel unitId={unitId} rights={rights} client={client} />;
}

export function PharmacyDashboardPanel({
  unitId,
  rights,
  client = getPharmacyRevenueClient(),
  alertsClient = getPharmacyAlertsClient(),
  localeOverride,
  nowOverride,
}: {
  unitId: string;
  rights: DashboardRights;
  client?: PharmacyRevenueClient;
  alertsClient?: PharmacyAlertsClient;
  localeOverride?: 'en' | 'hi';
  nowOverride?: Date;
}) {
  const t = useDashboardText(localeOverride);
  return (
    <>
      <PageHeader title={t('title')} description={t('intro')} />
      <QuickLinks rights={rights} t={t} />
      {rights.products && <StockAlerts unitId={unitId} client={alertsClient} t={t} />}
      {rights.revenue ? (
        <Revenue unitId={unitId} client={client} t={t} nowOverride={nowOverride} />
      ) : (
        <p className="mt-4 text-sm text-ink-muted">{t('moneyHidden')}</p>
      )}
    </>
  );
}

function QuickLinks({ rights, t }: { rights: DashboardRights; t: DashboardText }) {
  const links = [
    rights.orders && {
      href: '/pharmacy/orders',
      label: t('linkOrders'),
      hint: t('linkOrdersHint'),
    },
    rights.dispatch && {
      href: '/pharmacy/dispatch',
      label: t('linkDispatch'),
      hint: t('linkDispatchHint'),
    },
    rights.products && {
      href: '/pharmacy/products',
      label: t('linkProducts'),
      hint: t('linkProductsHint'),
    },
  ].filter((l): l is { href: string; label: string; hint: string } => l !== false);
  if (links.length === 0) return null;
  return (
    <nav aria-label={t('quickLinks')} className="mb-4 grid gap-3 sm:grid-cols-3">
      {links.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          className="flex min-h-11 items-center justify-between gap-3 rounded-sm border border-line bg-white p-4 hover:border-brand-600"
        >
          <span>
            <span className="block font-semibold text-ink">{l.label}</span>
            <span className="block text-sm text-ink-muted">{l.hint}</span>
          </span>
          <ArrowRight className="size-4 shrink-0 text-ink-muted" aria-hidden />
        </Link>
      ))}
    </nav>
  );
}

/** Low-stock and expiring products (PH-65), for anyone who manages products. */
function StockAlerts({
  unitId,
  client,
  t,
}: {
  unitId: string;
  client: PharmacyAlertsClient;
  t: DashboardText;
}) {
  const q = useQuery({
    queryKey: pharmacyAlertsKey(unitId),
    queryFn: () => client.get(unitId),
  });
  const a = q.data;
  return (
    <section aria-label={t('alertsTitle')} className="mb-4">
      <Panel title={t('alertsTitle')}>
        {q.isPending ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('loading')}
          </p>
        ) : q.isError || !a ? (
          <div role="alert" className="text-sm text-danger">
            {t('alertsError')}{' '}
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              onClick={() => void q.refetch()}
            >
              {t('retry')}
            </Button>
          </div>
        ) : a.lowStockCount === 0 && a.expiringCount === 0 ? (
          <p className="text-sm text-ink-muted">{t('alertsNone')}</p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <h3 className="text-sm font-semibold">{t('alertsLow', { n: a.lowStockCount })}</h3>
              <ul className="mt-1 divide-y divide-line text-sm">
                {a.lowStock.map((p) => (
                  <li key={p.productId} className="flex justify-between gap-2 py-1">
                    <span>{p.name}</span>
                    <span className="text-ink-muted">
                      {t('alertsStock', { stock: p.stock, at: p.lowStockAt })}
                    </span>
                  </li>
                ))}
              </ul>
              {a.lowStockCount > a.lowStock.length && (
                <p className="mt-1 text-xs text-ink-muted">
                  {t('alertsMore', { n: a.lowStockCount - a.lowStock.length })}
                </p>
              )}
              {a.lowStockCount > 0 && (
                <Link
                  href="/pharmacy/products?stock=low"
                  className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-brand-700 underline"
                >
                  {t('alertsSeeLow')}
                </Link>
              )}
            </div>
            <div>
              <h3 className="text-sm font-semibold">
                {t('alertsExpiring', { n: a.expiringCount })}
              </h3>
              <ul className="mt-1 divide-y divide-line text-sm">
                {a.expiring.map((p) => (
                  <li key={p.productId} className="flex justify-between gap-2 py-1">
                    <span>{p.name}</span>
                    <span className={p.expired ? 'text-danger' : 'text-ink-muted'}>
                      {t(p.expired ? 'alertsExpiredOn' : 'alertsExpiresOn', {
                        date: p.nearestExpiry,
                        stock: p.stock,
                      })}
                    </span>
                  </li>
                ))}
              </ul>
              {a.expiringCount > a.expiring.length && (
                <p className="mt-1 text-xs text-ink-muted">
                  {t('alertsMore', { n: a.expiringCount - a.expiring.length })}
                </p>
              )}
            </div>
          </div>
        )}
      </Panel>
    </section>
  );
}

const PRESET_LABEL = {
  today: 'rangeToday',
  '7d': 'range7d',
  '30d': 'range30d',
  custom: 'rangeCustom',
} as const;

function Revenue({
  unitId,
  client,
  t,
  nowOverride,
}: {
  unitId: string;
  client: PharmacyRevenueClient;
  t: DashboardText;
  nowOverride?: Date;
}) {
  const now = nowOverride ?? new Date();
  const [preset, setPreset] = useState<RangePreset>('30d');
  const [range, setRange] = useState<DateRange>(() => presetRange('30d', now));
  const [custom, setCustom] = useState<DateRange>(() => presetRange('30d', now));
  const [problem, setProblem] = useState<string>();

  function choose(p: RangePreset) {
    setPreset(p);
    setProblem(undefined);
    if (p !== 'custom') setRange(presetRange(p, now));
  }
  function applyCustom() {
    const bad = rangeProblem(custom.from, custom.to);
    if (bad) {
      setProblem(
        t(
          bad === 'missing'
            ? 'rangeMissing'
            : bad === 'reversed'
              ? 'rangeReversed'
              : 'rangeTooLong',
        ),
      );
      return;
    }
    setProblem(undefined);
    setRange(custom);
  }

  const granularity = granularityFor(range);
  const q = useQuery({
    queryKey: [...pharmacyRevenueKey(unitId), range.from, range.to, granularity],
    queryFn: () => client.get(unitId, { ...range, granularity }),
  });

  return (
    <section aria-label={t('kpiSales')} className="space-y-4">
      <div role="radiogroup" aria-label={t('rangeLabel')} className="flex flex-wrap gap-2">
        {RANGE_PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={preset === p}
            onClick={() => choose(p)}
            className={cn(
              'inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors',
              preset === p
                ? 'border-brand-600 bg-brand-50 text-brand-700'
                : 'border-line bg-white text-ink-muted hover:border-ink-muted',
            )}
          >
            {t(PRESET_LABEL[p])}
          </button>
        ))}
      </div>
      {preset === 'custom' && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-ink-muted">{t('from')}</span>
            <Input
              type="date"
              className="min-h-11"
              value={custom.from}
              onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-ink-muted">{t('to')}</span>
            <Input
              type="date"
              className="min-h-11"
              value={custom.to}
              onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
            />
          </label>
          <Button className="min-h-11 px-4" onClick={applyCustom}>
            {t('apply')}
          </Button>
          {problem && (
            <p role="alert" className="w-full text-sm text-danger">
              {problem}
            </p>
          )}
        </div>
      )}

      {q.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('loading')}
        </p>
      ) : q.isError ? (
        <div role="alert" className="text-sm text-danger">
          {isApiError(q.error, 'FORBIDDEN') ? t('forbidden') : t('error')}{' '}
          {!isApiError(q.error, 'FORBIDDEN') && (
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              onClick={() => void q.refetch()}
            >
              {t('retry')}
            </Button>
          )}
        </div>
      ) : (
        <RevenueView r={q.data} t={t} />
      )}
    </section>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-sm border border-line bg-white p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-ink">{value}</p>
      {hint && <p className="mt-1 text-xs text-ink-muted">{hint}</p>}
    </div>
  );
}

const UNIT = { day: 'unitDay', week: 'unitWeek', month: 'unitMonth' } as const;

/** The figures of one answer. */
export function RevenueView({ r, t }: { r: PharmacyRevenue; t: DashboardText }) {
  const noSales =
    r.totals.orders === 0 && r.awaitingDelivery.salesPaise === 0 && r.payableNowPaise === 0;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Kpi
          label={t('kpiSales')}
          value={formatRupees(r.totals.deliveredSalesPaise)}
          hint={t('hintSales')}
        />
        <Kpi label={t('kpiOrders')} value={String(r.totals.orders)} />
        <Kpi label={t('kpiAverage')} value={formatRupees(r.totals.averageOrderPaise)} />
        <Kpi label={t('kpiCommission')} value={formatRupees(r.totals.commissionPaise)} />
        <Kpi label={t('kpiNet')} value={formatRupees(r.totals.netPaise)} hint={t('hintNet')} />
        <Kpi
          label={t('kpiAwaiting')}
          value={formatRupees(r.awaitingDelivery.salesPaise)}
          hint={t('hintAwaiting')}
        />
        <Kpi
          label={t('kpiPayable')}
          value={formatRupees(r.payableNowPaise)}
          hint={t('hintPayable')}
        />
      </div>

      {noSales ? (
        <Panel>
          <EmptyState icon={TrendingUp} title={t('empty')} description={t('emptyHint')} />
        </Panel>
      ) : (
        <>
          <SalesChart r={r} t={t} />
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title={t('topProducts')}>
              {r.topProducts.length === 0 ? (
                <p className="text-sm text-ink-muted">{t('noProducts')}</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-ink-muted">
                    <tr>
                      <th className="py-1 pr-2">{t('colProduct')}</th>
                      <th className="py-1 pr-2 text-right">{t('colQty')}</th>
                      <th className="py-1 text-right">{t('colSales')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {r.topProducts.map((p) => (
                      <tr key={p.productId}>
                        <td className="py-2 pr-2">{p.name}</td>
                        <td className="py-2 pr-2 text-right tabular-nums">{p.qty}</td>
                        <td className="py-2 text-right tabular-nums">
                          {formatRupees(p.salesPaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
            <Panel title={t('categories')}>
              {r.categories.length === 0 ? (
                <p className="text-sm text-ink-muted">{t('noProducts')}</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-ink-muted">
                    <tr>
                      <th className="py-1 pr-2">{t('colCategory')}</th>
                      <th className="py-1 pr-2 text-right">{t('colQty')}</th>
                      <th className="py-1 text-right">{t('colSales')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {r.categories.map((c) => (
                      <tr key={c.categoryId ?? 'none'}>
                        <td className="py-2 pr-2">{c.name ?? t('uncategorised')}</td>
                        <td className="py-2 pr-2 text-right tabular-nums">{c.qty}</td>
                        <td className="py-2 text-right tabular-nums">
                          {formatRupees(c.salesPaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          </div>
        </>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={t('ended')}>
          <dl className="grid grid-cols-3 gap-2 text-sm">
            <div>
              <dt className="text-ink-muted">{t('endedRejected')}</dt>
              <dd className="text-lg font-semibold tabular-nums">{r.ended.rejected}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">{t('endedCancelled')}</dt>
              <dd className="text-lg font-semibold tabular-nums">{r.ended.cancelled}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">{t('endedExpired')}</dt>
              <dd className="text-lg font-semibold tabular-nums">{r.ended.expired}</dd>
            </div>
          </dl>
          <p className="mt-2 text-sm text-ink-muted">
            {t('endedRate', { rate: r.ended.ratePercent })}
          </p>
        </Panel>
        <Panel title={t('deliveryFees')}>
          <p className="text-lg font-semibold tabular-nums">
            {formatRupees(r.totals.deliveryFeesPaise)}
          </p>
          <p className="text-sm text-ink-muted">{t('deliveryFeesHint')}</p>
        </Panel>
      </div>
    </div>
  );
}

/**
 * Sales by period as an SVG bar chart with a table of the same figures beside it (the chart is a
 * picture to a screen reader, so the table is the accessible form and is always on the page).
 */
export function SalesChart({ r, t }: { r: PharmacyRevenue; t: DashboardText }) {
  const data = bars(r.periods);
  const max = data.reduce((m, b) => Math.max(m, b.salesPaise), 0);
  const unit = t(UNIT[r.granularity]);
  const W = 600;
  const H = 160;
  const gap = 2;
  const barW = Math.max(2, (W - gap * (data.length - 1)) / data.length);
  return (
    <Panel title={t('chartTitle', { unit })}>
      {max === 0 ? (
        <p className="text-sm text-ink-muted">{t('chartNoSales')}</p>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={t('chartSummary', {
            unit,
            from: r.from,
            to: r.to,
            max: formatRupees(max),
          })}
          className="h-40 w-full"
          preserveAspectRatio="none"
        >
          {data.map((b, i) => {
            const h = Math.max(b.ratio * (H - 4), b.salesPaise > 0 ? 2 : 0);
            return (
              <rect
                key={b.start}
                data-testid="bar"
                x={i * (barW + gap)}
                y={H - h}
                width={barW}
                height={h}
                className="fill-brand-600"
              >
                <title>{`${periodLabel(b.start, r.granularity)}: ${formatRupees(b.salesPaise)}`}</title>
              </rect>
            );
          })}
        </svg>
      )}
      <div className="mt-3 max-h-64 overflow-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{t('tableCaption', { unit })}</caption>
          <thead className="sticky top-0 bg-white text-xs uppercase tracking-wide text-ink-muted">
            <tr>
              <th className="py-1 pr-2">{t('colPeriod')}</th>
              <th className="py-1 pr-2 text-right">{t('colOrders')}</th>
              <th className="py-1 pr-2 text-right">{t('colSales')}</th>
              <th className="py-1 pr-2 text-right">{t('colCommission')}</th>
              <th className="py-1 pr-2 text-right">{t('colRefunds')}</th>
              <th className="py-1 text-right">{t('colNet')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {r.periods.map((p) => (
              <tr key={p.start}>
                <th scope="row" className="py-1 pr-2 font-normal">
                  {periodLabel(p.start, r.granularity)}
                </th>
                <td className="py-1 pr-2 text-right tabular-nums">{p.orders}</td>
                <td className="py-1 pr-2 text-right tabular-nums">
                  {formatRupees(p.deliveredSalesPaise)}
                </td>
                <td className="py-1 pr-2 text-right tabular-nums">
                  {formatRupees(p.commissionPaise)}
                </td>
                <td className="py-1 pr-2 text-right tabular-nums">
                  {formatRupees(p.refundsPaise)}
                </td>
                <td className="py-1 text-right tabular-nums">{formatRupees(p.netPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
