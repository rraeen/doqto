'use client';

import { LAB_REVENUE_DEFAULT_DAYS } from '@doqto/shared';
import { EmptyState } from '@doqto/ui/empty-state';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatCard } from '@doqto/ui/stat-card';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Wallet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useT } from '@/i18n/provider';
import { getLabRevenue, labRevenueKey } from '@/lib/lab-invoices-api';
import { rupees, useLabUnit } from './lab-shared';

const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const minusDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/**
 * The lab owner's revenue (LB-38): by day and by test group, and the invoices of the range. Read
 * only. Online money comes through Doqto (less commission); money paid at the lab is the lab's.
 */
export function LabRevenueScreen() {
  const t = useT();
  const { unitId, unit, loading } = useLabUnit();
  const owner = unit?.role === 'owner';
  const [to, setTo] = useState(istToday);
  const [from, setFrom] = useState(() => minusDays(istToday(), LAB_REVENUE_DEFAULT_DAYS - 1));
  const q = useQuery({
    queryKey: labRevenueKey(unitId ?? '', from, to),
    queryFn: () => getLabRevenue(unitId!, from, to),
    enabled: Boolean(unitId) && owner && Boolean(from) && Boolean(to),
    placeholderData: keepPreviousData,
  });

  if (loading) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        {t('common.loading')}
      </p>
    );
  }
  if (!unitId || !owner) return <EmptyState icon={Wallet} title={t('lab.notApproved')} />;

  const r = q.data;
  const paidDays = r?.days.filter((d) => d.bookings > 0 || d.refundsPaise > 0) ?? [];
  return (
    <>
      <PageHeader title={t('lab.revenue.title')} description={t('lab.revenue.intro')} />
      <div className="mb-4 flex flex-wrap gap-3">
        <Field label={t('lab.revenue.from')}>
          {({ id }) => (
            <Input id={id} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          )}
        </Field>
        <Field label={t('lab.revenue.to')}>
          {({ id }) => (
            <Input id={id} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          )}
        </Field>
      </div>
      {q.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : q.isError || !r ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard label={t('lab.revenue.net')} value={rupees(r.totals.netPaise)} />
            <StatCard label={t('lab.revenue.online')} value={rupees(r.totals.onlinePaise)} />
            <StatCard label={t('lab.revenue.atLab')} value={rupees(r.totals.atLabPaise)} />
            <StatCard label={t('lab.revenue.refunds')} value={rupees(r.totals.refundsPaise)} />
            <StatCard label={t('lab.revenue.commission')} value={rupees(r.totals.commissionPaise)} />
          </div>

          <Panel title={t('lab.revenue.byDay')}>
            {paidDays.length === 0 ? (
              <p className="text-sm text-ink-muted">{t('lab.revenue.empty')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm tabular-nums">
                  <thead>
                    <tr className="border-b border-line text-left text-ink-muted">
                      <th className="py-1 font-medium">{t('lab.revenue.day')}</th>
                      <th className="py-1 text-right font-medium">{t('lab.revenue.bookings')}</th>
                      <th className="py-1 text-right font-medium">{t('lab.revenue.online')}</th>
                      <th className="py-1 text-right font-medium">{t('lab.revenue.atLab')}</th>
                      <th className="py-1 text-right font-medium">{t('lab.revenue.refunds')}</th>
                      <th className="py-1 text-right font-medium">{t('lab.revenue.commission')}</th>
                      <th className="py-1 text-right font-medium">{t('lab.revenue.net')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paidDays.map((d) => (
                      <tr key={d.day} className="border-b border-line">
                        <td className="py-1 text-ink">{d.day}</td>
                        <td className="py-1 text-right">{d.bookings}</td>
                        <td className="py-1 text-right">{rupees(d.onlinePaise)}</td>
                        <td className="py-1 text-right">{rupees(d.atLabPaise)}</td>
                        <td className="py-1 text-right">{rupees(d.refundsPaise)}</td>
                        <td className="py-1 text-right">{rupees(d.commissionPaise)}</td>
                        <td className="py-1 text-right font-semibold text-ink">{rupees(d.netPaise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel title={t('lab.revenue.byGroup')} description={t('lab.revenue.groupNote')}>
            {r.groups.length === 0 ? (
              <p className="text-sm text-ink-muted">{t('lab.revenue.empty')}</p>
            ) : (
              <table className="w-full text-sm tabular-nums">
                <thead>
                  <tr className="border-b border-line text-left text-ink-muted">
                    <th className="py-1 font-medium">{t('lab.revenue.group')}</th>
                    <th className="py-1 text-right font-medium">{t('lab.revenue.tests')}</th>
                    <th className="py-1 text-right font-medium">{t('lab.revenue.amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.groups.map((g) => (
                    <tr key={g.categoryId ?? 'none'} className="border-b border-line">
                      <td className="py-1 text-ink">{g.name ?? t('lab.revenue.noGroup')}</td>
                      <td className="py-1 text-right">{g.tests}</td>
                      <td className="py-1 text-right">{rupees(g.amountPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>

          <Panel title={t('lab.revenue.invoices')} description={t('lab.invoice.taxPending')}>
            {!r.invoicesEnabled ? (
              <p className="text-sm text-ink-muted">{t('lab.revenue.invoicesOff')}</p>
            ) : r.invoices.length === 0 ? (
              <p className="text-sm text-ink-muted">{t('lab.revenue.noInvoices')}</p>
            ) : (
              <ul className="divide-y divide-line rounded-sm border border-line text-sm">
                {r.invoices.map((i) => (
                  <li key={i.number} className="flex flex-wrap items-center gap-3 px-3 py-2 tabular-nums">
                    <span className="font-medium text-ink">{i.number}</span>
                    <span className="text-ink-muted">{i.bookingCode}</span>
                    <span className="text-ink-muted">{i.issuedOn}</span>
                    <span className="text-ink">{rupees(i.totalPaise)}</span>
                    {i.refundedPaise > 0 && (
                      <span className="text-danger">
                        {t('lab.revenue.refunded', { amount: rupees(i.refundedPaise) })}
                      </span>
                    )}
                    <Link
                      href={`/lab/invoices/${i.bookingId}`}
                      className="ml-auto font-semibold text-brand-700 underline"
                      aria-label={`${t('lab.revenue.open')} ${i.number}`}
                    >
                      {t('lab.revenue.open')}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}
    </>
  );
}
