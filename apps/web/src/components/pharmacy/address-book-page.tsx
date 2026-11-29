'use client';

import { MY_ADDRESSES_MAX, type PharmacyAddress } from '@doqto/shared';
import { ArrowLeft, MapPin, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { ConfirmSheet } from '@/components/ui/confirm-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/provider';
import { addressLines, addressPhoneDisplay, canAddAddress } from '@/lib/address-logic';
import { useDeleteAddress, useMyAddresses, useUpdateAddress } from '@/lib/addresses';
import { useMe } from '@/lib/session';
import { AddressForm } from './address-form';

/** The patient's saved delivery addresses: add, edit, delete (with a confirm) and set the default. */
export function AddressBookPage() {
  const { t } = useI18n();
  const me = useMe();
  const list = useMyAddresses(Boolean(me.data));
  const update = useUpdateAddress();
  const remove = useDeleteAddress();
  const [editing, setEditing] = useState<{ address?: PharmacyAddress } | null>(null);
  const [deleting, setDeleting] = useState<PharmacyAddress>();

  const back = (
    <Link
      href="/pharmacy"
      className="inline-flex min-h-tap items-center gap-1 text-sm font-medium text-brand-700"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t('pharmacy.addresses.back')}
    </Link>
  );
  const title = (
    <h1 className="text-2xl font-bold tracking-tight text-ink">{t('pharmacy.addresses.title')}</h1>
  );

  if (me.isPending) return <Skeleton className="h-40 w-full rounded-3xl" aria-busy />;
  if (!me.data) {
    return (
      <div className="space-y-4">
        {back}
        {title}
        <EmptyState
          icon={MapPin}
          title={t('pharmacy.addresses.signIn')}
          action={
            <Link
              href={`/login?next=${encodeURIComponent('/pharmacy/addresses')}`}
              className={buttonVariants({ size: 'md' })}
            >
              {t('pharmacy.addresses.signInCta')}
            </Link>
          }
        />
      </div>
    );
  }
  if (list.isPending) return <Skeleton className="h-40 w-full rounded-3xl" aria-busy />;
  if (list.isError) return <LoadError error={list.error} onRetry={() => void list.refetch()} />;

  const items = list.data.items;
  const full = !canAddAddress(items.length);

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        {back}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {title}
            <p className="mt-1 text-sm text-ink-muted">{t('pharmacy.addresses.intro')}</p>
          </div>
          {!editing && (
            <Button type="button" disabled={full} onClick={() => setEditing({})}>
              <Plus className="size-5" aria-hidden />
              {t('pharmacy.addresses.add')}
            </Button>
          )}
        </div>
        {full && (
          <p role="status" className="text-sm text-ink-muted">
            {t('pharmacy.addresses.limit', { max: MY_ADDRESSES_MAX })}
          </p>
        )}
      </div>

      {editing && (
        <AddressForm
          key={editing.address?.id ?? 'new'}
          address={editing.address}
          isFirst={items.length === 0}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast(t('pharmacy.addresses.saved'));
          }}
        />
      )}

      {items.length === 0 && !editing ? (
        <EmptyState
          icon={MapPin}
          title={t('pharmacy.addresses.empty')}
          description={t('pharmacy.addresses.emptyHint')}
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {items.map((a) => {
            const lines = addressLines(a);
            return (
              <li key={a.id} className="neu-card flex flex-col gap-3 rounded-3xl p-5">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="min-w-0 break-words font-semibold text-ink">{a.label}</h2>
                  {a.isDefault && (
                    <Badge tone="success">{t('pharmacy.addresses.defaultBadge')}</Badge>
                  )}
                </div>
                <div className="space-y-0.5 text-sm text-ink-muted">
                  <p className="font-medium text-ink">{a.name}</p>
                  <p>{lines.street}</p>
                  <p>{lines.place}</p>
                  <p>{addressPhoneDisplay(a)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    aria-label={t('pharmacy.addresses.editLabel', { label: a.label })}
                    onClick={() => setEditing({ address: a })}
                  >
                    {t('pharmacy.addresses.edit')}
                  </Button>
                  {!a.isDefault && (
                    <Button
                      type="button"
                      variant="outline"
                      loading={update.isPending && update.variables?.id === a.id}
                      aria-label={t('pharmacy.addresses.setDefaultLabel', { label: a.label })}
                      onClick={() =>
                        update.mutate(
                          { id: a.id, body: { isDefault: true } },
                          { onError: () => toast(t('pharmacy.addresses.errGeneric')) },
                        )
                      }
                    >
                      {t('pharmacy.addresses.setDefault')}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={t('pharmacy.addresses.deleteLabel', { label: a.label })}
                    onClick={() => setDeleting(a)}
                  >
                    {t('pharmacy.addresses.delete')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmSheet
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(undefined)}
        title={t('pharmacy.addresses.deleteTitle')}
        description={
          deleting ? t('pharmacy.addresses.deleteBody', { label: deleting.label }) : undefined
        }
        confirmLabel={t('pharmacy.addresses.deleteConfirm')}
        cancelLabel={t('pharmacy.addresses.deleteKeep')}
        danger
        loading={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              setDeleting(undefined);
              toast(t('pharmacy.addresses.deleted'));
            },
            onError: () => {
              setDeleting(undefined);
              toast(t('pharmacy.addresses.errDelete'));
            },
          })
        }
      />
    </div>
  );
}
