'use client';

import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import Link from 'next/link';
import { useT } from '@/i18n/provider';
import { canOpenArea } from '@/lib/app-config';
import { useLabBookings, useLabUnit } from './lab-shared';

/** Today at a glance: what needs the lab's attention, linking to the screen that deals with it. */
export function LabDashboard() {
  const t = useT();
  const { unitId, unit } = useLabUnit();
  // Only someone who can open a booking screen may ask for the bookings (the API says the same).
  const allowed = Boolean(
    unit &&
    (canOpenArea('labBookings', unit) ||
      canOpenArea('collection', unit) ||
      canOpenArea('reports', unit)),
  );
  const bookings = useLabBookings(unitId, allowed);
  const items = bookings.data?.items ?? [];
  const count = (...s: string[]) => items.filter((b) => s.includes(b.status)).length;

  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const weekStart = (() => {
    const day = new Date(`${today}T00:00:00Z`).getUTCDay();
    const back = (day + 6) % 7;
    return new Date(Date.parse(`${today}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
  })();
  const completedWeek = items.filter((b) => {
    if (b.status !== 'completed') return false;
    const done = [...b.history].reverse().find((h) => h.status === 'completed');
    const day = (done?.at ?? b.createdAt).slice(0, 10);
    return day >= weekStart && day <= today;
  });
  const cards = [
    {
      label: t('lab.dash.today'),
      n: items.filter((b) => b.collection.date === today).length,
      href: '/lab/bookings',
      area: 'labBookings' as const,
    },
    {
      label: t('lab.dash.requests'),
      n: count('requested'),
      href: '/lab/bookings',
      area: 'labBookings' as const,
    },
    {
      label: t('lab.dash.toCollect'),
      n: count('accepted'),
      href: '/lab/collection',
      area: 'collection' as const,
    },
    {
      label: t('lab.dash.processing'),
      n: count('sample_collected', 'processing'),
      href: '/lab/reports',
      area: 'reports' as const,
    },
    {
      label: t('lab.dash.ready'),
      n: count('report_ready'),
      href: '/lab/bookings',
      area: 'labBookings' as const,
    },
    {
      label: t('lab.dash.week'),
      n: completedWeek.length,
      href: '/lab/bookings',
      area: 'labBookings' as const,
    },
    {
      label: t('lab.dash.weekValue'),
      n: `₹${(completedWeek.reduce((sum, b) => sum + b.totalPaise, 0) / 100).toLocaleString('en-IN')}`,
      href: '/lab/bookings',
      area: 'labBookings' as const,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('areas.dashboard.title')}
        description={t('areas.dashboard.description')}
      />
      {bookings.isError && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      )}
      {allowed ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {cards.map((c) => (
            <li key={c.label}>
              <Panel>
                <p className="text-3xl font-bold text-ink">{bookings.isPending ? '–' : c.n}</p>
                <p className="mt-1 text-sm text-ink-muted">{c.label}</p>
                {unit && canOpenArea(c.area, unit) && (
                  <Link
                    href={c.href}
                    className="mt-2 inline-block text-sm font-semibold text-brand-700 underline underline-offset-4"
                  >
                    {t('lab.dash.open')}
                  </Link>
                )}
              </Panel>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
