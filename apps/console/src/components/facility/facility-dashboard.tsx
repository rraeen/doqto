'use client';

import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import Link from 'next/link';
import { useT } from '@/i18n/provider';

/** The Hospital / Clinic's first screen: what it is, and where to go next. */
export function FacilityDashboard() {
  const t = useT();
  return (
    <>
      <PageHeader title={t('areas.dashboard.title')} description={t('facility.dashboard.intro')} />
      <Panel>
        <ul className="space-y-3 text-sm text-ink">
          <li>
            <Link href="/facility/profile" className="font-semibold text-brand-700 hover:underline">
              {t('facility.dashboard.profile')}
            </Link>
          </li>
          <li>
            <Link href="/facility/staff" className="font-semibold text-brand-700 hover:underline">
              {t('facility.dashboard.staff')}
            </Link>
          </li>
        </ul>
      </Panel>
    </>
  );
}
