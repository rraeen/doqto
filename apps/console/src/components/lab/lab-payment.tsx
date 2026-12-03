'use client';

import { LAB_PAYMENT_MODES, type LabConsoleBooking, type LabPaymentMode } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '@/i18n/provider';
import { labBookingsKey, recordLabPayment } from '@/lib/lab-api';
import { useLabErrorText } from './lab-shared';

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`;
const PAYABLE = ['accepted', 'sample_collected', 'processing', 'report_ready', 'completed'];

/** What the patient paid at the lab (LB-31), or that it was paid online (LB-35). */
export function LabPaymentRecord({ b, unitId }: { b: LabConsoleBooking; unitId: string }) {
  const t = useT();
  const queryClient = useQueryClient();
  const errorText = useLabErrorText();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String((b.payment?.amountPaise ?? b.totalPaise) / 100));
  const [mode, setMode] = useState<LabPaymentMode>(b.payment?.mode ?? 'cash');
  const [reason, setReason] = useState(b.payment?.reason ?? '');
  const paise = Math.round(Number(amount) * 100);
  const valid = amount.trim() !== '' && Number.isFinite(paise) && paise >= 0;
  const differs = valid && paise !== b.totalPaise;
  const ready = valid && (!differs || reason.trim().length >= 3);
  const save = useMutation({
    mutationFn: () =>
      recordLabPayment(unitId, b.id, {
        amountPaise: paise,
        mode,
        ...(differs ? { reason: reason.trim() } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: labBookingsKey(unitId) });
      setOpen(false);
    },
  });

  if (!PAYABLE.includes(b.status)) return null;
  // Paid online through Doqto (LB-35): the lab records nothing, and the API refuses it.
  if (b.paymentMethod === 'online') {
    return (
      <p className="text-sm font-semibold text-ink">
        {t('lab.payment.online', {
          amount: rupees(b.onlinePayment?.amountPaise ?? b.totalPaise),
        })}
      </p>
    );
  }
  const modeName = {
    cash: t('lab.payment.cash'),
    upi: t('lab.payment.upi'),
    card: t('lab.payment.card'),
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        {b.payment && (
          <p className="text-sm font-semibold text-ink">
            {t('lab.payment.paid', {
              amount: rupees(b.payment.amountPaise),
              mode: modeName[b.payment.mode],
            })}
          </p>
        )}
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          {b.payment ? t('lab.payment.change') : t('lab.payment.record')}
        </Button>
      </div>
      {open && (
        <form
          className="space-y-3 rounded-sm border border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) save.mutate();
          }}
        >
          <Field label={t('lab.payment.amount')}>
            {({ id }) => (
              <Input
                id={id}
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('lab.payment.mode')}>
            {LAB_PAYMENT_MODES.map((m) => (
              <Button
                key={m}
                type="button"
                size="sm"
                variant={mode === m ? 'primary' : 'outline'}
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
              >
                {modeName[m]}
              </Button>
            ))}
          </div>
          {differs && (
            <Field label={t('lab.payment.reason')}>
              {({ id }) => (
                <Input
                  id={id}
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </Field>
          )}
          <Button size="sm" type="submit" loading={save.isPending} disabled={!ready}>
            {t('lab.payment.save')}
          </Button>
          {save.isError && (
            <p role="alert" className="text-sm text-danger">
              {errorText(save.error)}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
