'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useI18n } from '@/i18n/provider';

/**
 * Short pharmacy notices linked from checkout. The full text is in `docs/legal/pharmacy/` and is a
 * draft that counsel has not reviewed (ADR 0011), so the page says so. It exists only while the
 * pharmacy flag is on, which stays off in live until the legal review is done.
 */
export function PoliciesPage() {
  const { t } = useI18n();
  const sections = [
    {
      id: 'returns',
      title: 'pharmacy.policies.returnsTitle',
      keys: ['r1', 'r2', 'r3', 'r4', 'r5'],
    },
    { id: 'delivery', title: 'pharmacy.policies.deliveryTitle', keys: ['d1', 'd2', 'd3', 'd4'] },
    { id: 'privacy', title: 'pharmacy.policies.privacyTitle', keys: ['p1', 'p2', 'p3', 'p4'] },
  ] as const;
  return (
    <div className="space-y-5">
      <Link
        href="/pharmacy"
        className="inline-flex min-h-tap items-center gap-1 text-sm font-medium text-brand-700"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t('pharmacy.addresses.back')}
      </Link>
      <h1 className="text-2xl font-bold tracking-tight text-ink">{t('pharmacy.policies.title')}</h1>
      <p
        role="note"
        className="rounded-2xl bg-warning-bg px-4 py-3 text-sm font-medium text-warning"
      >
        {t('pharmacy.policies.draft')}
      </p>
      {sections.map((s) => (
        <section
          key={s.id}
          id={s.id}
          aria-labelledby={`${s.id}-title`}
          className="neu-card space-y-2 rounded-3xl p-5"
        >
          <h2 id={`${s.id}-title`} className="text-lg font-semibold text-ink">
            {t(s.title)}
          </h2>
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink">
            {s.keys.map((k) => (
              <li key={k}>{t(`pharmacy.policies.${k}` as Parameters<typeof t>[0])}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
