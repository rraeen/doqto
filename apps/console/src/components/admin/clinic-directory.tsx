'use client';

import type { PlatformClinic } from '@doqto/shared';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useT } from '@/i18n/admin';
import { basePath } from '@/lib/admin-config';
import { adminClinicsKey, getClinic, listClinics, moderateClinic } from '@/lib/api/admin-clinics';
import { day, ProviderChips, ProviderDirectoryList, SuspensionPanel } from './provider-directory';

/** Hospitals and clinics in the viewer's zones (AD-02). */
export function ClinicDirectoryList() {
  const t = useT();
  return (
    <ProviderDirectoryList
      title={t('areas.clinics.title')}
      description={t('clinicDirectory.description')}
      queryKey={adminClinicsKey}
      load={listClinics}
      href={(c) => `${basePath}/clinics/${c.id}`}
      detail={(c) => (c.type ? t(`clinicDirectory.type.${c.type}`) : '')}
    />
  );
}

/** One hospital or clinic: profile, places, linked doctors, booking counts, suspend or restore. */
export function ClinicDirectoryDetail({ id }: { id: string }) {
  const t = useT();
  const one = useQuery({ queryKey: [...adminClinicsKey, id], queryFn: () => getClinic(id) });
  return (
    <div>
      <Link
        href={`${basePath}/clinics`}
        className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t('clinicDirectory.back')}
      </Link>
      {one.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : one.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : (
        <Detail clinic={one.data} />
      )}
    </div>
  );
}

function Detail({ clinic }: { clinic: PlatformClinic }) {
  const t = useT();
  const client = useQueryClient();
  const none = t('doctorDirectory.none');
  return (
    <>
      <PageHeader
        title={clinic.name}
        description={clinic.type ? t(`clinicDirectory.type.${clinic.type}`) : undefined}
        actions={<ProviderChips row={clinic} />}
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Panel title={t('doctorDirectory.profile')}>
            <Facts
              rows={[
                [t('doctorDirectory.owner'), clinic.ownerName ?? none],
                [t('doctorDirectory.ownerPhone'), clinic.ownerPhone ?? none],
                [t('clinicDirectory.phone'), clinic.phone ?? none],
                [
                  t('clinicDirectory.address'),
                  [clinic.addressLine, clinic.city, clinic.state, clinic.pincode]
                    .filter(Boolean)
                    .join(', ') || none,
                ],
                [t('doctorDirectory.about'), clinic.about ?? none],
              ]}
            />
          </Panel>
          <Panel title={t('doctorDirectory.verification')}>
            <Facts
              rows={[
                [t('doctorDirectory.state'), t(`directory.status.${clinic.verificationStatus}`)],
                [t('clinicDirectory.authority'), clinic.registration.authority ?? none],
                [t('doctorDirectory.number'), clinic.registration.number ?? none],
                [t('doctorDirectory.verifiedAt'), clinic.verifiedAt ? day(clinic.verifiedAt) : none],
                [t('doctorDirectory.notes'), clinic.verificationNotes ?? none],
              ]}
            />
          </Panel>
          <Panel title={t('doctorDirectory.places')}>
            {clinic.places.length === 0 ? (
              <p className="text-sm text-ink-muted">{t('doctorDirectory.noPlaces')}</p>
            ) : (
              <ul className="divide-y divide-line">
                {clinic.places.map((place) => (
                  <li key={place.id} className="py-2 text-sm">
                    <p className="font-semibold text-ink">{place.name}</p>
                    <p className="text-ink-muted">
                      {[place.addressLine, place.city, place.pincode].filter(Boolean).join(', ')}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title={t('clinicDirectory.doctors')}>
            {clinic.doctors.length === 0 ? (
              <p className="text-sm text-ink-muted">{t('clinicDirectory.noDoctors')}</p>
            ) : (
              <ul className="divide-y divide-line">
                {clinic.doctors.map((doctor) => (
                  <li key={doctor.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                    <Link
                      href={`${basePath}/doctors/${doctor.id}`}
                      className="font-semibold text-brand-700 underline underline-offset-4"
                    >
                      {doctor.name}
                    </Link>
                    {doctor.title && <span className="text-ink-muted">{doctor.title}</span>}
                    {!doctor.listed && (
                      <StatusChip tone="neutral">{t('directory.notListed')}</StatusChip>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <div className="space-y-4">
          {clinic.slug === null ? (
            <Panel title={t('directory.suspension')}>
              <p className="text-sm text-ink-muted">{t('clinicDirectory.notPublished')}</p>
            </Panel>
          ) : (
            <SuspensionPanel
              id={clinic.id}
              name={clinic.name}
              suspension={clinic.suspension}
              hint={t('clinicDirectory.suspendHint')}
              change={moderateClinic}
              onChanged={() => client.invalidateQueries({ queryKey: adminClinicsKey })}
            />
          )}
          <Panel title={t('doctorDirectory.bookings')}>
            <div className="space-y-2 text-sm">
              <p className="text-ink">
                {t('doctorDirectory.total', { count: clinic.bookings.total })}
              </p>
              <p className="text-ink">
                {t('doctorDirectory.upcoming', { count: clinic.bookings.upcoming })}
              </p>
              <Facts
                rows={clinic.bookings.byStatus.map((s) => [
                  t(`doctorDirectory.bookingStatus.${s.status}`),
                  s.count,
                ])}
              />
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-ink-muted">{label}</dt>
          <dd className="text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
