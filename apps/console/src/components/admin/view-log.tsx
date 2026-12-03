'use client';

import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useT } from '@/i18n/admin';
import {
  labAuditKey,
  listLabAudit,
  listReportViews,
  listViewLog,
  reportViewsKey,
  viewLogKey,
} from '@/lib/admin-api';

/** Who viewed a patient phone or address, filtered by person and day (SC-02). */
export function ViewLog() {
  const t = useT();
  const [accountId, setAccountId] = useState('');
  const [day, setDay] = useState('');
  const [filter, setFilter] = useState<{ accountId?: string; day?: string }>({});
  const list = useQuery({
    queryKey: [...viewLogKey, filter],
    queryFn: () => listViewLog(filter),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setFilter({
      ...(accountId.trim() ? { accountId: accountId.trim() } : {}),
      ...(day ? { day } : {}),
    });
  }

  return (
    <div>
      <PageHeader title={t('areas.audit.title')} description={t('views.intro')} />
      <form className="mb-4 flex flex-wrap items-end gap-3" onSubmit={submit}>
        <Field label={t('views.person')}>
          {({ id }) => (
            <Input id={id} value={accountId} onChange={(e) => setAccountId(e.target.value)} />
          )}
        </Field>
        <Field label={t('views.day')}>
          {({ id }) => (
            <Input id={id} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          )}
        </Field>
        <Button type="submit">{t('views.show')}</Button>
      </form>
      {list.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : list.data.items.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('views.empty')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-sm border border-line bg-white">
          {list.data.items.map((row) => (
            <li key={`${row.accountId}-${row.orderId}-${row.field}-${row.at}`} className="px-4 py-3 text-sm">
              <p className="font-medium text-ink">{row.accountName}</p>
              <p className="text-ink-muted">
                {row.subject === 'labBooking' ? t('views.booking') : t('views.order')} {row.orderId} ·{' '}
                {t(`views.${row.field}`)} ·{' '}
                {row.at}
              </p>
            </li>
          ))}
        </ul>
      )}
      <ReportOpens />
      <LabActions />
    </div>
  );
}

function ReportOpens() {
  const t = useT();
  const [day, setDay] = useState('');
  const [filter, setFilter] = useState<{ day?: string }>({});
  const list = useQuery({
    queryKey: [...reportViewsKey, filter],
    queryFn: () => listReportViews(filter),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setFilter(day ? { day } : {});
  }

  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold text-ink">{t('views.reportsTitle')}</h2>
      <p className="mb-4 text-sm text-ink-muted">{t('views.reportsIntro')}</p>
      <form className="mb-4 flex flex-wrap items-end gap-3" onSubmit={submit}>
        <Field label={t('views.day')}>
          {({ id }) => (
            <Input id={id} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          )}
        </Field>
        <Button type="submit">{t('views.show')}</Button>
      </form>
      {list.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : list.data.items.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('views.reportsEmpty')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-sm border border-line bg-white">
          {list.data.items.map((row) => (
            <li key={`${row.bookingId}-${row.role}-${row.action}-${row.at}`} className="px-4 py-3 text-sm">
              <p className="font-medium text-ink">{row.actorName}</p>
              <p className="text-ink-muted">
                {row.role === 'patient' ? t('views.rolePatient') : t('views.roleLab')}
                {' · '}
                {row.action === 'open' ? t('views.actionOpen') : t('views.actionDownload')}
                {' · '}
                {t('views.booking')} {row.bookingId}
                {' · '}
                {row.at}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function LabActions() {
  const t = useT();
  const [unitId, setUnitId] = useState('');
  const [day, setDay] = useState('');
  const [filter, setFilter] = useState<{ unitId: string; day?: string } | null>(null);
  const list = useQuery({
    queryKey: [...labAuditKey, filter],
    queryFn: () => listLabAudit(filter!),
    enabled: Boolean(filter?.unitId),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = unitId.trim();
    if (id.length !== 24) return;
    setFilter({ unitId: id, ...(day ? { day } : {}) });
  }

  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold text-ink">{t('views.labTitle')}</h2>
      <p className="mb-4 text-sm text-ink-muted">{t('views.labIntro')}</p>
      <form className="mb-4 flex flex-wrap items-end gap-3" onSubmit={submit}>
        <Field label={t('views.lab')}>
          {({ id }) => (
            <Input id={id} value={unitId} onChange={(e) => setUnitId(e.target.value)} />
          )}
        </Field>
        <Field label={t('views.day')}>
          {({ id }) => (
            <Input id={id} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          )}
        </Field>
        <Button type="submit">{t('views.show')}</Button>
      </form>
      {!filter ? null : list.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : list.data.items.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('views.labEmpty')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-sm border border-line bg-white">
          {list.data.items.map((row) => (
            <li key={`${row.actorId}-${row.action}-${row.at}`} className="px-4 py-3 text-sm">
              <p className="font-medium text-ink">{row.action}</p>
              <p className="text-ink-muted">
                {row.code ?? '—'}
                {row.from || row.to ? ` · ${row.from ?? '—'} → ${row.to ?? '—'}` : ''}
                {' · '}
                {row.at}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
