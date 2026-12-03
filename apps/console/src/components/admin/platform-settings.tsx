'use client';

import {
  PAYMENT_WINDOW_MAX_MINUTES,
  PAYMENT_WINDOW_MIN_MINUTES,
  SETTINGS_REASON_MAX,
  UpdatePlatformSettingsRequestSchema,
  type PlatformSettings,
  type PlatformSettingValues,
  type UpdatePlatformSettingsRequest,
} from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input, Textarea } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '@/i18n/admin';
import { authErrorKey } from '@/lib/admin-api';
import {
  adminSettingsKey,
  settingsAdminClient,
  type SettingsAdminClient,
} from '@/lib/api/admin-settings';

const FIELDS = [
  'supportPhone',
  'supportEmail',
  'pharmacyPaymentWindowMinutes',
  'labPaymentWindowMinutes',
] as const;
type FieldName = (typeof FIELDS)[number];
type Draft = Record<FieldName, string>;

const isWindow = (f: FieldName) => f.endsWith('Minutes');
const toDraft = (v: PlatformSettingValues): Draft => ({
  supportPhone: v.supportPhone ?? '',
  supportEmail: v.supportEmail ?? '',
  pharmacyPaymentWindowMinutes: v.pharmacyPaymentWindowMinutes?.toString() ?? '',
  labPaymentWindowMinutes: v.labPaymentWindowMinutes?.toString() ?? '',
});
/** An empty box clears the value, so the current configuration applies again. */
const toBody = (d: Draft, reason: string) => ({
  ...Object.fromEntries(
    FIELDS.map((f) => {
      const v = d[f].trim();
      return [f, v === '' ? null : isWindow(f) ? Number(v) : v];
    }),
  ),
  reason,
});

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(iso));

/** Feature switches (read only), the editable business values and their history (AD-06). */
export function PlatformSettingsScreen({
  client = settingsAdminClient,
}: {
  client?: SettingsAdminClient;
}) {
  const t = useT();
  const settings = useQuery({ queryKey: [...adminSettingsKey], queryFn: () => client.get() });
  return (
    <>
      <PageHeader
        title={t('areas.settings.title')}
        description={t('areas.settings.description')}
      />
      {settings.data ? (
        <div className="space-y-4">
          <Status status={settings.data.status} />
          <Values data={settings.data} client={client} />
          <History history={settings.data.history} />
        </div>
      ) : settings.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      ) : (
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      )}
    </>
  );
}

function Status({ status }: { status: PlatformSettings['status'] }) {
  const t = useT();
  return (
    <Panel title={t('platformSettings.statusTitle')}>
      <p className="mb-2 text-sm text-ink-muted">{t('platformSettings.statusHint')}</p>
      <dl className="divide-y divide-line text-sm">
        <div className="flex justify-between gap-3 py-2">
          <dt>{t('platformSettings.providerMode')}</dt>
          <dd className="font-semibold">{t(`platformSettings.mode.${status.providerMode}`)}</dd>
        </div>
        {status.features.map((f) => (
          <div key={f.key} className="flex justify-between gap-3 py-2">
            <dt>{t(`platformSettings.feature.${f.key}`)}</dt>
            <dd>
              <StatusChip tone={f.on ? 'success' : 'warning'}>
                {t(f.on ? 'platformSettings.on' : 'platformSettings.off')}
              </StatusChip>
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function Values({ data, client }: { data: PlatformSettings; client: SettingsAdminClient }) {
  const t = useT();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(() => toDraft(data.values));
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState<FieldName | 'reason' | null>(null);
  const save = useMutation({
    mutationFn: (body: UpdatePlatformSettingsRequest) => client.save(body),
    onSuccess: (next) => {
      queryClient.setQueryData([...adminSettingsKey], next);
      setDraft(toDraft(next.values));
      setReason('');
    },
  });

  const hint = (f: FieldName) =>
    isWindow(f)
      ? t('platformSettings.windowHint', {
          min: PAYMENT_WINDOW_MIN_MINUTES,
          max: PAYMENT_WINDOW_MAX_MINUTES,
          now: data.defaults[f as keyof PlatformSettings['defaults']],
        })
      : t('platformSettings.supportHint');

  return (
    <Panel title={t('platformSettings.valuesTitle')}>
      <form
        className="max-w-xl space-y-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = UpdatePlatformSettingsRequestSchema.safeParse(toBody(draft, reason));
          if (!parsed.success) {
            setInvalid(parsed.error.issues[0]?.path[0] as FieldName | 'reason');
            return;
          }
          setInvalid(null);
          save.mutate(parsed.data);
        }}
      >
        {FIELDS.map((f) => (
          <Field
            key={f}
            label={t(`platformSettings.${f}`)}
            hint={hint(f)}
            error={invalid === f ? t(`platformSettings.invalid.${f}`) : undefined}
          >
            {({ id, describedBy, invalid: bad }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                invalid={bad}
                inputMode={isWindow(f) ? 'numeric' : f === 'supportPhone' ? 'tel' : 'email'}
                value={draft[f]}
                onChange={(e) => {
                  save.reset();
                  setDraft({ ...draft, [f]: e.target.value });
                }}
              />
            )}
          </Field>
        ))}
        <Field
          label={t('platformSettings.reason')}
          hint={t('platformSettings.reasonHint')}
          error={invalid === 'reason' ? t('platformSettings.invalid.reason') : undefined}
        >
          {({ id, describedBy, invalid: bad }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              invalid={bad}
              maxLength={SETTINGS_REASON_MAX}
              value={reason}
              onChange={(e) => {
                save.reset();
                setReason(e.target.value);
              }}
            />
          )}
        </Field>
        {save.isError && (
          <p role="alert" className="text-sm text-danger">
            {t(authErrorKey(save.error))}
          </p>
        )}
        {save.isSuccess && (
          <p role="status" className="text-sm text-success">
            {t('platformSettings.saved')}
          </p>
        )}
        <Button type="submit" loading={save.isPending} disabled={save.isPending}>
          {t('platformSettings.save')}
        </Button>
      </form>
    </Panel>
  );
}

function History({ history }: { history: PlatformSettings['history'] }) {
  const t = useT();
  const shown = (v: string | number | null) => v ?? t('platformSettings.notSet');
  return (
    <Panel title={t('platformSettings.historyTitle')}>
      {history.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('platformSettings.noHistory')}</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {history.map((h) => (
            <li key={h.at} className="space-y-1 py-2">
              <p className="flex flex-wrap justify-between gap-2">
                <span className="font-semibold text-ink">{h.by}</span>
                <span className="text-xs text-ink-muted">{when(h.at)}</span>
              </p>
              <p>{h.reason}</p>
              <ul className="text-ink-muted">
                {FIELDS.filter((f) => h.before[f] !== h.after[f]).map((f) => (
                  <li key={f}>
                    {t(`platformSettings.${f}`)}: {shown(h.before[f])} → {shown(h.after[f])}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
