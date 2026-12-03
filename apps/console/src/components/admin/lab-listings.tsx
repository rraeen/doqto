'use client';

import { isApiError } from '@doqto/api-client';
import { platformPermissionsFor, type AdminLabListing } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input, Textarea } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useT } from '@/i18n/admin';
import {
  adminLabListingsKey,
  changeLabListing,
  getLabListing,
  listLabListings,
} from '@/lib/api/admin-labs';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';
import { getMe, meKey } from '@/lib/auth';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN');

/** The labs in the caller's zones, with what Doqto has hidden (LB-23). */
export function LabListings() {
  const t = useT();
  const [search, setSearch] = useState('');
  const list = useQuery({ queryKey: adminLabListingsKey, queryFn: listLabListings });
  const needle = search.trim().toLowerCase();
  const items = (list.data?.items ?? []).filter((lab) =>
    `${lab.name} ${lab.city}`.toLowerCase().includes(needle),
  );

  return (
    <div>
      <PageHeader title={t('areas.labs.title')} description={t('areas.labs.description')} />
      <Input
        className="mb-4 max-w-sm"
        aria-label={t('labListings.search')}
        placeholder={t('labListings.search')}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {list.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : items.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('labListings.empty')}</p>
      ) : (
        <ul className="space-y-3">
          {items.map((lab) => (
            <li key={lab.unitId}>
              <Panel>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      href={`/admin/labs/${lab.unitId}`}
                      className="font-semibold text-brand-700 underline underline-offset-4"
                    >
                      {lab.name}
                    </Link>
                    <p className="text-sm text-ink-muted">{lab.city}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {lab.hidden && <StatusChip tone="danger">{t('labListings.hidden')}</StatusChip>}
                    {lab.hiddenTestCount > 0 && (
                      <StatusChip tone="warning">
                        {t('labListings.hiddenTests', { count: lab.hiddenTestCount })}
                      </StatusChip>
                    )}
                    {!lab.listed && (
                      <StatusChip tone="neutral">{t('labListings.notListed')}</StatusChip>
                    )}
                  </div>
                </div>
              </Panel>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One lab: hide or show it, or any one of its tests, each time with a reason (LB-23). */
export function LabListingDetail({ unitId }: { unitId: string }) {
  const t = useT();
  const me = useQuery({ queryKey: meKey, queryFn: getMe, staleTime: 60_000, retry: false });
  const one = useQuery({
    queryKey: [...adminLabListingsKey, unitId],
    queryFn: () => getLabListing(unitId),
  });
  const roles = [
    ...(me.data?.platformRole ? [me.data.platformRole] : []),
    ...(me.data?.platformRoles ?? []),
  ];
  const may = platformPermissionsFor(roles).includes('providers.hide');

  return (
    <div>
      <Link
        href="/admin/labs"
        className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t('labListings.back')}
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
        <Detail lab={one.data} may={may} />
      )}
    </div>
  );
}

function Detail({ lab, may }: { lab: AdminLabListing; may: boolean }) {
  const t = useT();
  return (
    <>
      <PageHeader title={lab.name} description={lab.address} />
      <Panel title={t('labListings.labPanel')} description={t('labListings.labHint')}>
        <div className="space-y-2">
          {!lab.listed && <p className="text-sm text-ink-muted">{t('labListings.notListedNote')}</p>}
          <Switch unitId={lab.unitId} name={lab.name} hidden={lab.hidden} may={may} />
        </div>
      </Panel>
      <Panel title={t('labListings.tests')} className="mt-4">
        {lab.tests.length === 0 ? (
          <p className="text-sm text-ink-muted">{t('labListings.noTests')}</p>
        ) : (
          <ul className="divide-y divide-line">
            {lab.tests.map((test) => (
              <li key={test.id} className="space-y-2 py-3">
                <p className="font-semibold text-ink">
                  {test.name}{' '}
                  <span className="font-normal text-ink-muted">
                    · {formatRupees(test.pricePaise)}
                  </span>
                </p>
                {!test.active && (
                  <p className="text-sm text-ink-muted">{t('labListings.offByLab')}</p>
                )}
                <Switch
                  unitId={lab.unitId}
                  testId={test.id}
                  name={test.name}
                  hidden={test.hidden}
                  may={may}
                />
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

function Switch({
  unitId,
  testId,
  name,
  hidden,
  may,
}: {
  unitId: string;
  testId?: string;
  name: string;
  hidden: AdminLabListing['hidden'];
  may: boolean;
}) {
  const t = useT();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [short, setShort] = useState(false);
  const change = useMutation({
    mutationFn: (text: string) =>
      changeLabListing({ unitId, testId, hide: !hidden, reason: text }),
    onSuccess: async (next) => {
      setOpen(false);
      setReason('');
      client.setQueryData([...adminLabListingsKey, unitId], next);
      await client.invalidateQueries({ queryKey: adminLabListingsKey, exact: true });
    },
  });
  const action = hidden ? t('labListings.show', { name }) : t('labListings.hide', { name });

  function submit(e: FormEvent) {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < 3) return setShort(true);
    setShort(false);
    change.mutate(text);
  }

  return (
    <div className="space-y-2 text-sm">
      {hidden && (
        <p className="flex flex-wrap items-center gap-2">
          <StatusChip tone="danger">{t('labListings.hidden')}</StatusChip>
          <span className="text-ink">{t('labListings.reasonLine', { reason: hidden.reason })}</span>
          <span className="text-ink-muted">
            {day(hidden.at)}
            {hidden.byName ? ` · ${hidden.byName}` : ''}
          </span>
        </p>
      )}
      {may && !open && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            change.reset();
            setOpen(true);
          }}
        >
          {action}
        </Button>
      )}
      {may && open && (
        <form className="space-y-2" onSubmit={submit} noValidate>
          <Field
            label={t('labListings.reason')}
            error={short ? t('labListings.reasonShort') : undefined}
          >
            {({ id, describedBy, invalid }) => (
              <Textarea
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button
              type="submit"
              size="sm"
              variant={hidden ? 'secondary' : 'danger'}
              loading={change.isPending}
            >
              {action}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
              {t('labListings.cancel')}
            </Button>
          </div>
        </form>
      )}
      {change.isError && (
        <p role="alert" className="text-danger">
          {isApiError(change.error) ? change.error.message : t('common.somethingWrong')}
        </p>
      )}
    </div>
  );
}
