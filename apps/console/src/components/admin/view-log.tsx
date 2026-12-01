'use client';

import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useT } from '@/i18n/admin';
import { listViewLog, viewLogKey } from '@/lib/admin-api';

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
                {t('views.order')} {row.orderId} · {row.field === 'phone' ? t('views.phone') : t('views.address')} ·{' '}
                {row.at}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
