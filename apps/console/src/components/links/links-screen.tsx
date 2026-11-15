'use client';

import { isApiError } from '@doqto/api-client';
import {
  AFFILIATION_TITLE_MAX,
  FRONT_DESK_LEVELS,
  type Affiliation,
  type FrontDeskLevel,
} from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { cn } from '@doqto/ui/cn';
import { EmptyState } from '@doqto/ui/empty-state';
import { Field, Input, inputClass } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Stethoscope } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useUnitOf } from '@/components/doctor/schedule-editor';
import { useT } from '@/i18n/provider';
import {
  affiliationsKey,
  authErrorKey,
  createAffiliation,
  endAffiliation,
  getAffiliations,
  respondAffiliation,
  updateAffiliation,
} from '@/lib/auth';

type Side = 'facility' | 'doctor';
type Message = { ok: boolean; text: string };

/** Why a request failed, in the person's language. */
function useErrorText() {
  const t = useT();
  return (err: unknown): string => {
    if (isApiError(err, 'NOT_FOUND')) return t('links.err.notFound');
    if (isApiError(err, 'CONFLICT')) return t('links.err.conflict');
    if (isApiError(err, 'VALIDATION_FAILED')) return t('links.err.invalid');
    return t(authErrorKey(err));
  };
}

/** Everything a link changes on screen: the list, the doctor's places and their hours. */
function useRefresh(unitId: string) {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: affiliationsKey(unitId) });
    await queryClient.invalidateQueries({ queryKey: ['console', 'places'] });
    await queryClient.invalidateQueries({ queryKey: ['console', 'schedule'] });
  };
}

/** Starts a link: a clinic names a doctor (ID and title), a doctor names a clinic (its address). */
function AddLink({
  side,
  unitId,
  onDone,
}: {
  side: Side;
  unitId: string;
  onDone: (m: Message) => void;
}) {
  const t = useT();
  const refresh = useRefresh(unitId);
  const errorText = useErrorText();
  const [who, setWho] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string>();

  const create = useMutation({
    mutationFn: () =>
      createAffiliation(
        unitId,
        side === 'facility'
          ? { doctor: who.trim(), ...(title.trim() ? { title: title.trim() } : {}) }
          : { facility: who.trim() },
      ),
    onSuccess: async () => {
      await refresh();
      setWho('');
      setTitle('');
      setError(undefined);
      onDone({ ok: true, text: t(side === 'facility' ? 'links.invited' : 'links.requested') });
    },
    onError: (err) => setError(errorText(err)),
  });

  const minimum = side === 'facility' ? 6 : 2;
  return (
    <Panel title={t(`links.add.${side}.title`)} description={t(`links.add.${side}.hint`)}>
      <form
        className="grid gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (who.trim().length < minimum) setError(t('links.err.invalid'));
          else create.mutate();
        }}
      >
        <Field label={t(`links.add.${side}.who`)}>
          {({ id, describedBy }) => (
            <Input
              id={id}
              autoComplete="off"
              autoCapitalize="none"
              value={who}
              aria-describedby={describedBy}
              onChange={(e) => setWho(e.target.value)}
            />
          )}
        </Field>
        {side === 'facility' && (
          <Field label={t('links.add.facility.titleLabel')} hint={t('links.titleHint')}>
            {({ id, describedBy }) => (
              <Input
                id={id}
                maxLength={AFFILIATION_TITLE_MAX}
                value={title}
                aria-describedby={describedBy}
                onChange={(e) => setTitle(e.target.value)}
              />
            )}
          </Field>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger sm:col-span-2">
            {error}
          </p>
        )}
        <div className="sm:col-span-2">
          <Button type="submit" loading={create.isPending}>
            {t(`links.add.${side}.submit`)}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

/** One link. The other side's name comes first; the actions depend on who the caller is. */
function LinkRow({
  side,
  unitId,
  item,
  onDone,
}: {
  side: Side;
  unitId: string;
  item: Affiliation;
  onDone: (m: Message) => void;
}) {
  const t = useT();
  const refresh = useRefresh(unitId);
  const errorText = useErrorText();
  const [error, setError] = useState<string>();
  const [title, setTitle] = useState(item.title ?? '');
  const fail = (err: unknown) => setError(errorText(err));

  const respond = useMutation({
    mutationFn: (decision: 'accept' | 'decline') => respondAffiliation(unitId, item.id, decision),
    onSuccess: async (_a, decision) => {
      await refresh();
      onDone({ ok: true, text: t(decision === 'accept' ? 'links.accepted' : 'links.declined') });
    },
    onError: fail,
  });
  const end = useMutation({
    mutationFn: () => endAffiliation(unitId, item.id),
    onSuccess: async () => {
      await refresh();
      onDone({ ok: true, text: t(item.status === 'active' ? 'links.ended' : 'links.withdrawn') });
    },
    onError: fail,
  });
  const update = useMutation({
    mutationFn: (body: { title?: string | null; frontDesk?: FrontDeskLevel }) =>
      updateAffiliation(unitId, item.id, body),
    onSuccess: async () => {
      await refresh();
      onDone({ ok: true, text: t('links.updated') });
    },
    onError: fail,
  });

  const mine = item.initiatedBy === side;
  const pending = item.status === 'invited' || item.status === 'requested';
  const otherName = side === 'facility' ? item.doctor.name : item.facility.name;
  const otherLine =
    side === 'facility'
      ? [item.doctor.reference, item.doctor.specialties.join(', ')].filter(Boolean).join(' · ')
      : [item.facility.city, item.place.addressLine].filter(Boolean).join(' · ');
  const titleChanged = title.trim() !== (item.title ?? '');

  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-ink">{otherName}</p>
          {otherLine && <p className="text-sm text-ink-muted">{otherLine}</p>}
          {item.title && side === 'facility' && (
            <p className="text-sm text-ink-muted">{item.title}</p>
          )}
          <div className="mt-1 flex flex-wrap gap-1">
            <StatusChip tone={item.status === 'active' ? 'success' : 'neutral'}>
              {t(`links.status.${item.status}`)}
            </StatusChip>
            {item.status === 'ended' && item.endedBy && (
              <StatusChip tone="neutral">{t(`links.endedBy.${item.endedBy}`)}</StatusChip>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {pending && !mine && (
            <>
              <Button
                size="sm"
                loading={respond.isPending}
                onClick={() => respond.mutate('accept')}
              >
                {t('links.accept')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                loading={respond.isPending}
                onClick={() => respond.mutate('decline')}
              >
                {t('links.decline')}
              </Button>
            </>
          )}
          {pending && mine && (
            <Button
              size="sm"
              variant="outline"
              loading={end.isPending}
              onClick={() => end.mutate()}
            >
              {t('links.withdraw')}
            </Button>
          )}
          {item.status === 'active' && side === 'doctor' && (
            <Link
              href={`/doctor/schedule?place=${item.place.id}`}
              className="inline-flex h-9 items-center rounded-sm border border-line px-3 text-sm font-medium text-ink hover:bg-surface-muted"
            >
              {t('links.hours')}
            </Link>
          )}
          {item.status === 'active' && (
            <Button
              size="sm"
              variant="danger"
              loading={end.isPending}
              onClick={() => {
                if (window.confirm(t('links.endConfirm', { name: otherName }))) end.mutate();
              }}
            >
              {t('links.end')}
            </Button>
          )}
        </div>
      </div>

      {item.status === 'active' && side === 'facility' && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            update.mutate({ title: title.trim() === '' ? null : title.trim() });
          }}
        >
          <Field label={t('links.titleLabel')}>
            {({ id, describedBy }) => (
              <Input
                id={id}
                maxLength={AFFILIATION_TITLE_MAX}
                value={title}
                aria-describedby={describedBy}
                onChange={(e) => setTitle(e.target.value)}
              />
            )}
          </Field>
          <Button size="sm" type="submit" disabled={!titleChanged} loading={update.isPending}>
            {t('links.saveTitle')}
          </Button>
        </form>
      )}

      {(item.status === 'active' || pending) && side === 'doctor' && (
        <label className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
          {t('links.frontDesk')}
          <select
            className={cn(inputClass, 'h-9 w-auto rounded-sm px-2 text-sm')}
            value={item.consent.frontDesk}
            onChange={(e) => update.mutate({ frontDesk: e.target.value as FrontDeskLevel })}
          >
            {FRONT_DESK_LEVELS.map((level) => (
              <option key={level} value={level}>
                {t(`links.desk.${level}`)}
              </option>
            ))}
          </select>
        </label>
      )}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </li>
  );
}

function Group({
  title,
  side,
  unitId,
  items,
  onDone,
}: {
  title: string;
  side: Side;
  unitId: string;
  items: Affiliation[];
  onDone: (m: Message) => void;
}) {
  if (items.length === 0) return null;
  return (
    <Panel title={title}>
      <ul className="divide-y divide-line">
        {items.map((i) => (
          <LinkRow key={i.id} side={side} unitId={unitId} item={i} onDone={onDone} />
        ))}
      </ul>
    </Panel>
  );
}

/**
 * Doctors at a Hospital / Clinic (ADR 0009), from either side. A clinic invites a doctor by their
 * Doqto ID, or a doctor asks to join a clinic by its address; the other side accepts; either side
 * can end it. The doctor decides what the clinic's front desk may do for them.
 */
export function LinksScreen({ side }: { side: Side }) {
  const t = useT();
  const { unitId, loading } = useUnitOf(side);
  const list = useQuery({
    queryKey: affiliationsKey(unitId ?? ''),
    queryFn: () => getAffiliations(unitId!),
    enabled: Boolean(unitId),
  });
  const [message, setMessage] = useState<Message>();
  const header = (
    <PageHeader title={t(`links.${side}.title`)} description={t(`links.${side}.intro`)} />
  );

  if (loading || (unitId && list.isPending)) {
    return (
      <>
        {header}
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      </>
    );
  }
  if (!unitId) {
    return (
      <>
        {header}
        <Panel>
          <p className="p-4 text-sm text-ink-muted">{t('links.notApproved')}</p>
        </Panel>
      </>
    );
  }
  if (list.isError) {
    return (
      <>
        {header}
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      </>
    );
  }

  const items = list.data?.items ?? [];
  const mineOf = (i: Affiliation) => i.initiatedBy === side;
  const pending = (i: Affiliation) => i.status === 'invited' || i.status === 'requested';
  const answer = items.filter((i) => pending(i) && !mineOf(i));
  const waiting = items.filter((i) => pending(i) && mineOf(i));
  const active = items.filter((i) => i.status === 'active');
  const history = items.filter((i) => i.status === 'declined' || i.status === 'ended');
  const groups = [
    { key: 'answer', items: answer },
    { key: 'active', items: active },
    { key: 'waiting', items: waiting },
    { key: 'history', items: history },
  ] as const;

  return (
    <>
      {header}
      {message && (
        <p
          role="status"
          className={message.ok ? 'mb-4 text-sm text-success' : 'mb-4 text-sm text-danger'}
        >
          {message.text}
        </p>
      )}
      <div className="space-y-4">
        <AddLink side={side} unitId={unitId} onDone={setMessage} />
        {groups.map((g) => (
          <Group
            key={g.key}
            title={t(`links.group.${g.key}`)}
            side={side}
            unitId={unitId}
            items={g.items}
            onDone={setMessage}
          />
        ))}
        {items.length === 0 && (
          <Panel>
            <EmptyState
              icon={side === 'facility' ? Stethoscope : Building2}
              title={t(`links.${side}.empty`)}
            />
          </Panel>
        )}
      </div>
    </>
  );
}
