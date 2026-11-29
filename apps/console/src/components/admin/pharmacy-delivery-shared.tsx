'use client';

import { PHARMACY_REASON_MAX, type PharmacyOrderStatus } from '@doqto/shared';
import { ConfirmSheet } from '@doqto/ui/confirm-sheet';
import { Field, Textarea } from '@doqto/ui/input';
import { useEffect, useState } from 'react';
import { useT } from '@/i18n/admin';
import { reasonProblem } from '@/lib/api/pharmacy-orders-logic';

export type DeliveryT = ReturnType<typeof useT>;
type Key = Parameters<DeliveryT>[0];

export const statusLabel = (t: DeliveryT, s: PharmacyOrderStatus): string =>
  t(`pharmacyDelivery.st_${s}` as Key);

/** A clock for the "waiting" counters: moves every 15 seconds, or is fixed in tests. */
export function useNow(fixed?: Date, everyMs = 15_000): Date {
  const [now, setNow] = useState(() => fixed ?? new Date());
  useEffect(() => {
    if (fixed) return;
    const t = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(t);
  }, [fixed, everyMs]);
  return fixed ?? now;
}

/** Asks for the reason a cancel or an unlock needs, in a dialog. */
export function ReasonDialog({
  kind,
  busy,
  onConfirm,
  onClose,
}: {
  kind: 'cancel' | 'unlock';
  busy: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  function confirm() {
    const problem = reasonProblem(reason);
    if (problem) {
      setError(
        t(problem === 'short' ? 'pharmacyDelivery.reasonShort' : 'pharmacyDelivery.reasonLong'),
      );
      return;
    }
    setError(undefined);
    onConfirm(reason.trim());
  }
  return (
    <ConfirmSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(kind === 'cancel' ? 'pharmacyDelivery.cancelTitle' : 'pharmacyDelivery.unlockTitle')}
      description={t(
        kind === 'cancel' ? 'pharmacyDelivery.cancelHint' : 'pharmacyDelivery.unlockHint',
      )}
      confirmLabel={t(
        kind === 'cancel' ? 'pharmacyDelivery.confirmCancel' : 'pharmacyDelivery.confirmUnlock',
      )}
      cancelLabel={t('pharmacyDelivery.keep')}
      onConfirm={confirm}
      loading={busy}
      danger={kind === 'cancel'}
    >
      <Field label={t('pharmacyDelivery.reasonLabel')} error={error}>
        {({ id, describedBy, invalid }) => (
          <Textarea
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            maxLength={PHARMACY_REASON_MAX}
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
    </ConfirmSheet>
  );
}
