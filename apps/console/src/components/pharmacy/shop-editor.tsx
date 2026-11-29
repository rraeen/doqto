'use client';

import { isApiError } from '@doqto/api-client';
import type { PharmacyShop } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { EmptyState } from '@doqto/ui/empty-state';
import { PageHeader } from '@doqto/ui/page-header';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Store } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { getPharmacyShop, pharmacyShopKey, putPharmacyShop } from '@/lib/api/pharmacy-shop';
import { getMe, meKey } from '@/lib/auth';
import {
  formToRequest,
  isDirty,
  shopToForm,
  type ShopForm,
  type ShopErrorCode,
  type ShopFormErrors,
  type ShopFormField,
} from './shop-form';
import { useShopText, type ShopTextKey } from './shop-text';

export interface ShopEditor {
  shop: PharmacyShop;
  unitId: string;
  form: ShopForm;
  errors: ShopFormErrors;
  update: (patch: Partial<ShopForm>) => void;
  /** Replaces the saved shop after a change made outside the form (the open toggle). */
  setSaved: (shop: PharmacyShop) => void;
}

/**
 * Loads the pharmacy shop of the signed-in account and holds the edits to it. The profile and
 * settings screens each show a part of the same form; every save sends the whole shop (PUT).
 */
function useShop() {
  const me = useQuery({ queryKey: meKey, queryFn: getMe, retry: false });
  const unit = me.data?.workspaces.find((w) => w.kind === 'pharmacy' && w.status === 'verified');
  const unitId = unit?.id;
  const shop = useQuery({
    queryKey: pharmacyShopKey(unitId ?? ''),
    queryFn: () => getPharmacyShop(unitId!),
    enabled: Boolean(unitId),
    retry: false,
  });
  return { unitId, shop };
}

/** The frame of a shop screen: heading, loading and empty states, and the save button. */
export function ShopScreen({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: (editor: ShopEditor) => ReactNode;
}) {
  const t = useShopText();
  const queryClient = useQueryClient();
  const { unitId, shop } = useShop();
  const [edits, setEdits] = useState<ShopForm | null>(null);
  const [errors, setErrors] = useState<ShopFormErrors>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();

  const save = useMutation({
    mutationFn: (body: Parameters<typeof putPharmacyShop>[1]) => putPharmacyShop(unitId!, body),
    onSuccess: (saved) => {
      queryClient.setQueryData(pharmacyShopKey(unitId!), saved);
      setEdits(null);
      setMessage({ ok: true, text: t('saved') });
    },
    onError: (err) =>
      setMessage({
        ok: false,
        text: isApiError(err, 'FORBIDDEN') ? t('forbidden') : t('saveFailed'),
      }),
  });

  const header = <PageHeader title={title} description={description} />;
  if (shop.isPending) {
    return (
      <>
        {header}
        <p role="status" className="text-sm text-ink-muted">
          {t('loading')}
        </p>
      </>
    );
  }
  if (!shop.data) {
    const missing = isApiError(shop.error, 'NOT_FOUND');
    return (
      <>
        {header}
        <EmptyState icon={Store} title={missing ? t('notPublished') : t('loadFailed')} />
      </>
    );
  }

  const saved = shop.data;
  const form = edits ?? shopToForm(saved);
  const editor: ShopEditor = {
    shop: saved,
    unitId: unitId!,
    form,
    errors,
    update: (patch) => {
      setEdits({ ...form, ...patch });
      setMessage(undefined);
    },
    setSaved: (next) => queryClient.setQueryData(pharmacyShopKey(unitId!), next),
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    const result = formToRequest(form, saved);
    if (!result.ok) {
      setErrors(result.errors);
      setMessage({ ok: false, text: t('fixErrors') });
      return;
    }
    setErrors({});
    save.mutate(result.request);
  }

  return (
    <>
      {header}
      <form onSubmit={submit} noValidate className="space-y-6">
        {children(editor)}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.isPending || !isDirty(form, saved)}>
            {save.isPending ? t('saving') : t('save')}
          </Button>
          {message && (
            <p
              role={message.ok ? 'status' : 'alert'}
              className={message.ok ? 'text-sm text-success' : 'text-sm text-danger'}
            >
              {message.text}
            </p>
          )}
        </div>
      </form>
    </>
  );
}

/** The message under an input, in the language shown. */
export function errorText(
  errors: ShopFormErrors,
  field: ShopFormField,
  t: (key: ShopTextKey) => string,
): string | undefined {
  const code: ShopErrorCode | undefined = errors[field];
  return code ? t(('err.' + code) as ShopTextKey) : undefined;
}
