'use client';

import { MapPin, Plus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n/provider';
import {
  addressLines,
  addressPhoneDisplay,
  canAddAddress,
  pickInitialAddressId,
} from '@/lib/address-logic';
import { useMyAddresses } from '@/lib/addresses';
import { useMe } from '@/lib/session';
import { AddressForm } from './address-form';

/**
 * The address step of checkout (PH-48). Lists the saved addresses as one choice, preselects the
 * default, and lets the patient add one without leaving the page. It is controlled: `value` is the
 * chosen address id (or `null`), `onChange` reports a new choice, including the first preselection.
 */
export function AddressPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (addressId: string | null) => void;
}) {
  const { t } = useI18n();
  const me = useMe();
  const list = useMyAddresses(Boolean(me.data));
  const [adding, setAdding] = useState(false);
  const items = list.data?.items;

  // Choose the default (or keep the current choice) as soon as the list is known, and move off an
  // address that was deleted.
  useEffect(() => {
    if (!items) return;
    const next = pickInitialAddressId(items, value);
    if (next !== value) onChange(next);
  }, [items, value, onChange]);

  if (me.isPending || list.isPending)
    return <Skeleton className="h-28 w-full rounded-3xl" aria-busy />;
  if (list.isError) return <LoadError error={list.error} onRetry={() => void list.refetch()} />;
  const all = items ?? [];

  return (
    <fieldset className="space-y-3">
      <legend className="mb-1 text-lg font-semibold text-ink">
        {t('pharmacy.addresses.picker.title')}
      </legend>

      {all.length === 0 && !adding && (
        <p className="flex items-center gap-2 text-sm text-ink-muted">
          <MapPin className="size-4" aria-hidden />
          {t('pharmacy.addresses.picker.none')}
        </p>
      )}

      <ul className="space-y-2">
        {all.map((a) => {
          const lines = addressLines(a);
          const chosen = a.id === value;
          return (
            <li key={a.id}>
              <label
                className={
                  chosen
                    ? 'neu-inset flex min-h-tap cursor-pointer items-start gap-3 rounded-2xl p-4 ring-2 ring-brand-500/50'
                    : 'neu-card flex min-h-tap cursor-pointer items-start gap-3 rounded-2xl p-4'
                }
              >
                <input
                  type="radio"
                  name="pharmacy-address"
                  className="mt-1 size-5 shrink-0 accent-brand-600"
                  checked={chosen}
                  onChange={() => onChange(a.id)}
                />
                <span className="min-w-0 space-y-0.5 text-sm">
                  <span className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                    {a.label}
                    {a.isDefault && (
                      <Badge tone="success">{t('pharmacy.addresses.defaultBadge')}</Badge>
                    )}
                  </span>
                  <span className="block text-ink">{a.name}</span>
                  <span className="block text-ink-muted">{lines.street}</span>
                  <span className="block text-ink-muted">{lines.place}</span>
                  <span className="block text-ink-muted">{addressPhoneDisplay(a)}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>

      {adding ? (
        <AddressForm
          isFirst={all.length === 0}
          onCancel={() => setAdding(false)}
          onSaved={(saved) => {
            setAdding(false);
            onChange(saved.id);
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!canAddAddress(all.length)}
            onClick={() => setAdding(true)}
          >
            <Plus className="size-5" aria-hidden />
            {t('pharmacy.addresses.picker.addNew')}
          </Button>
          <Link
            href="/pharmacy/addresses"
            className="inline-flex min-h-tap items-center text-sm font-medium text-brand-700"
          >
            {t('pharmacy.addresses.picker.manage')}
          </Link>
        </div>
      )}
    </fieldset>
  );
}
