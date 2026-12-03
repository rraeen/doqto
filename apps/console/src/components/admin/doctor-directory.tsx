'use client';

import { SPECIALTIES, type PlatformDoctor, type SpecialtyKey } from '@doqto/shared';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useI18n } from '@/i18n/admin';
import { basePath } from '@/lib/admin-config';
import { adminDoctorsKey, getDoctor, listDoctors, moderateDoctor } from '@/lib/api/admin-doctors';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';
import { day, ProviderChips, ProviderDirectoryList, SuspensionPanel } from './provider-directory';

function useSpecialties() {
  const { locale } = useI18n();
  return (keys: SpecialtyKey[]) =>
    keys.map((k) => SPECIALTIES.find((s) => s.key === k)?.[locale] ?? k).join(', ');
}

/** Doctors in the viewer's zones (AD-01). */
export function DoctorDirectoryList() {
  const { t } = useI18n();
  const specialties = useSpecialties();
  return (
    <ProviderDirectoryList
      title={t('areas.doctors.title')}
      description={t('areas.doctors.description')}
      queryKey={adminDoctorsKey}
      load={listDoctors}
      href={(d) => `${basePath}/doctors/${d.id}`}
      detail={(d) => specialties(d.specialties)}
    />
  );
}

/** One doctor: profile, verification, places, booking counts, and suspend or restore. */
export function DoctorDirectoryDetail({ id }: { id: string }) {
  const { t } = useI18n();
  const one = useQuery({ queryKey: [...adminDoctorsKey, id], queryFn: () => getDoctor(id) });
  return (
    <div>
      <Link
        href={`${basePath}/doctors`}
        className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t('doctorDirectory.back')}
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
        <Detail doctor={one.data} />
      )}
    </div>
  );
}

function Detail({ doctor }: { doctor: PlatformDoctor }) {
  const { t } = useI18n();
  const specialties = useSpecialties();
  const client = useQueryClient();
  const none = t('doctorDirectory.none');
  const money = (paise: number | null) => (paise === null ? none : formatRupees(paise));
  return (
    <>
      <PageHeader
        title={doctor.name}
        description={specialties(doctor.specialties)}
        actions={<ProviderChips row={doctor} />}
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Panel title={t('doctorDirectory.profile')}>
            <Facts
              rows={[
                [t('doctorDirectory.owner'), doctor.ownerName ?? none],
                [t('doctorDirectory.ownerPhone'), doctor.ownerPhone ?? none],
                [t('doctorDirectory.qualifications'), doctor.qualifications.join('; ') || none],
                [t('doctorDirectory.experience'), doctor.experienceYears ?? none],
                [t('doctorDirectory.languages'), doctor.languages.join(', ') || none],
                [t('doctorDirectory.consultFee'), money(doctor.consultFeePaise)],
                [t('doctorDirectory.bookingFee'), money(doctor.bookingFeePaise)],
                [t('doctorDirectory.about'), doctor.bio ?? none],
              ]}
            />
          </Panel>
          <Panel title={t('doctorDirectory.verification')}>
            <Facts
              rows={[
                [t('doctorDirectory.state'), t(`directory.status.${doctor.verificationStatus}`)],
                [t('doctorDirectory.council'), doctor.registration.council],
                [t('doctorDirectory.number'), doctor.registration.number],
                [t('doctorDirectory.year'), doctor.registration.year],
                [t('doctorDirectory.verifiedAt'), doctor.verifiedAt ? day(doctor.verifiedAt) : none],
                [t('doctorDirectory.notes'), doctor.verificationNotes ?? none],
              ]}
            />
          </Panel>
          <Panel title={t('doctorDirectory.places')}>
            {doctor.places.length === 0 ? (
              <p className="text-sm text-ink-muted">{t('doctorDirectory.noPlaces')}</p>
            ) : (
              <ul className="divide-y divide-line">
                {doctor.places.map((place) => (
                  <li key={place.id} className="py-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-ink">{place.name}</p>
                      {place.primary && (
                        <StatusChip tone="info">{t('doctorDirectory.primary')}</StatusChip>
                      )}
                    </div>
                    <p className="text-ink-muted">
                      {[place.addressLine, place.city, place.pincode].filter(Boolean).join(', ')}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <div className="space-y-4">
          <SuspensionPanel
            id={doctor.id}
            name={doctor.name}
            suspension={doctor.suspension}
            hint={t('doctorDirectory.suspendHint')}
            change={moderateDoctor}
            onChanged={() => client.invalidateQueries({ queryKey: adminDoctorsKey })}
          />
          <Panel title={t('doctorDirectory.bookings')}>
            <div className="space-y-2 text-sm">
              <p className="text-ink">
                {t('doctorDirectory.total', { count: doctor.bookings.total })}
              </p>
              <p className="text-ink">
                {t('doctorDirectory.upcoming', { count: doctor.bookings.upcoming })}
              </p>
              <Facts
                rows={doctor.bookings.byStatus.map((s) => [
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
