'use client';

import {
  PHARMACY_COMMISSION_NOTE_MAX,
  PHARMACY_SUSPEND_REASON_MAX,
  PHARMACY_SUSPEND_REASON_MIN,
  PharmacyCommissionPercentSchema,
  type AdminPharmacyDetail,
} from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input, Textarea } from '@doqto/ui/input';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '@/i18n/admin';
import { authErrorKey } from '@/lib/admin-api';
import { pharmacyAdminKey, type PharmacyAdminClient } from '@/lib/api/pharmacy-admin';

/**
 * The commission of one shop with its history, and suspend / reinstate (PH-64). A new percent
 * applies to orders delivered afterwards; a suspended shop is hidden and takes no new orders.
 */
export function PharmacyAdminControls({
  unitId,
  detail,
  client,
}: {
  unitId: string;
  detail: AdminPharmacyDetail;
  client: PharmacyAdminClient;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [percent, setPercent] = useState('');
  const [note, setNote] = useState('');
  const [percentError, setPercentError] = useState<string>();
  const [noteError, setNoteError] = useState<string>();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string>();
  const history = useQuery({
    queryKey: [...pharmacyAdminKey, 'commission', unitId],
    queryFn: () => client.commissionHistory(unitId),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: [...pharmacyAdminKey] });
  const setCommission = useMutation({
    mutationFn: (v: { percent: number; reason: string }) =>
      client.setCommission(unitId, v.percent, v.reason),
    onSuccess: async () => {
      setPercent('');
      setNote('');
      await refresh();
    },
  });
  const suspend = useMutation({
    mutationFn: (r: string) => client.suspend(unitId, r),
    onSuccess: async () => {
      setReason('');
      await refresh();
    },
  });
  const reinstate = useMutation({
    mutationFn: () => client.reinstate(unitId),
    onSuccess: refresh,
  });

  function submitCommission() {
    const parsed = PharmacyCommissionPercentSchema.safeParse(
      percent.trim() === '' ? Number.NaN : Number(percent),
    );
    if (!parsed.success) {
      setPercentError(t('pharmacyControls.percentInvalid'));
      return;
    }
    if (note.trim().length < 5) {
      setNoteError(t('pharmacyControls.reasonShort'));
      return;
    }
    setNoteError(undefined);
    setCommission.mutate({ percent: parsed.data, reason: note.trim() });
  }
  function submitSuspend() {
    if (reason.trim().length < PHARMACY_SUSPEND_REASON_MIN) {
      setReasonError(t('pharmacyControls.reasonShort'));
      return;
    }
    setReasonError(undefined);
    suspend.mutate(reason.trim());
  }

  const current = history.data?.percent ?? detail.commissionPercent ?? 0;
  const suspension = detail.suspension;
  const failure = setCommission.error ?? suspend.error ?? reinstate.error;

  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      <Panel
        title={t('pharmacyControls.commission')}
        description={t('pharmacyControls.commissionHint')}
      >
        <div className="space-y-3 p-4 text-sm">
          <p>
            {t('pharmacyControls.current')}: <strong>{current}%</strong>
          </p>
          <Field label={t('pharmacyControls.newPercent')} error={percentError}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                inputMode="decimal"
                className="max-w-32"
                value={percent}
                onChange={(e) => setPercent(e.target.value)}
              />
            )}
          </Field>
          <Field label={t('pharmacyControls.note')} error={noteError}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                maxLength={PHARMACY_COMMISSION_NOTE_MAX}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          <Button size="sm" loading={setCommission.isPending} onClick={submitCommission}>
            {t('pharmacyControls.save')}
          </Button>
          {setCommission.isSuccess && (
            <p role="status" className="text-success">
              {t('pharmacyControls.saved')}
            </p>
          )}
          <h3 className="pt-2 font-semibold">{t('pharmacyControls.history')}</h3>
          {history.data && history.data.items.length > 0 ? (
            <ul className="divide-y divide-line">
              {history.data.items.map((c) => (
                <li key={c.id} className="py-2">
                  {c.previousPercent}% → {c.percent}%
                  <span className="ml-2 text-xs text-ink-muted">
                    {new Date(c.at).toLocaleDateString('en-IN')} · {c.changedByName ?? '—'}
                    {c.note ? ` · ${c.note}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-muted">{t('pharmacyControls.noHistory')}</p>
          )}
        </div>
      </Panel>

      <Panel
        title={t('pharmacyControls.suspension')}
        description={t('pharmacyControls.suspensionHint')}
      >
        <div className="space-y-3 p-4 text-sm">
          {suspension ? (
            <>
              <StatusChip tone="danger">{t('pharmacyControls.suspended')}</StatusChip>
              <p>
                {t('pharmacyControls.reasonLine', { reason: suspension.reason })}{' '}
                <span className="text-xs text-ink-muted">
                  {new Date(suspension.at).toLocaleDateString('en-IN')}
                </span>
              </p>
              <Button
                size="sm"
                variant="secondary"
                loading={reinstate.isPending}
                onClick={() => reinstate.mutate()}
              >
                {t('pharmacyControls.reinstate')}
              </Button>
            </>
          ) : (
            <>
              <StatusChip tone="success">{t('pharmacyControls.active')}</StatusChip>
              <Field label={t('pharmacyControls.reason')} error={reasonError}>
                {({ id, describedBy, invalid }) => (
                  <Textarea
                    id={id}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    maxLength={PHARMACY_SUSPEND_REASON_MAX}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                )}
              </Field>
              <Button
                size="sm"
                variant="danger"
                loading={suspend.isPending}
                onClick={submitSuspend}
              >
                {t('pharmacyControls.suspend')}
              </Button>
            </>
          )}
          {failure && (
            <p role="alert" className="text-danger">
              {t(authErrorKey(failure))}
            </p>
          )}
        </div>
      </Panel>
    </div>
  );
}
