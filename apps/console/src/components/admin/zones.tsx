'use client';

import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { PHARMACY_PINCODE_REGEX, ZONE_PINCODES_MAX, type Zone } from '@doqto/shared';
import { isApiError } from '@doqto/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useT } from '@/i18n/admin';
import {
  authErrorKey,
  createZone,
  deleteZone,
  listUnassignedShops,
  listZones,
  unassignedShopsKey,
  updateZone,
  zonesKey,
} from '@/lib/admin-api';

interface Draft {
  id?: string;
  name: string;
  city: string;
  pincodes: string;
  active: boolean;
}

const empty: Draft = { name: '', city: '', pincodes: '', active: true };

function parsePincodes(text: string): string[] {
  return text.split(/[\s,]+/).filter(Boolean);
}

/** Zones: named groups of PIN codes. Create, edit and delete them. */
export function ZonesManager() {
  const t = useT();
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: zonesKey, queryFn: listZones });
  const unassigned = useQuery({ queryKey: unassignedShopsKey, queryFn: listUnassignedShops });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string>();

  const fail = (err: unknown) =>
    setError(
      isApiError(err) && err.code === 'CONFLICT' && err.message
        ? err.message
        : isApiError(err) && err.code === 'VALIDATION_FAILED'
          ? t('zones.invalid')
          : t(authErrorKey(err)),
    );

  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = {
        name: d.name.trim(),
        city: d.city.trim(),
        pincodes: parsePincodes(d.pincodes),
        active: d.active,
      };
      return d.id ? updateZone(d.id, body) : createZone(body);
    },
    onSuccess: async () => {
      setDraft(null);
      setError(undefined);
      await queryClient.invalidateQueries({ queryKey: zonesKey });
    },
    onError: fail,
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteZone(id),
    onSuccess: async () => {
      setError(undefined);
      await queryClient.invalidateQueries({ queryKey: zonesKey });
    },
    onError: fail,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const pins = parsePincodes(draft.pincodes);
    if (
      draft.name.trim().length < 2 ||
      draft.city.trim().length < 2 ||
      pins.length < 1 ||
      pins.length > ZONE_PINCODES_MAX ||
      new Set(pins).size !== pins.length ||
      pins.some((p) => !PHARMACY_PINCODE_REGEX.test(p))
    ) {
      setError(t('zones.invalid'));
      return;
    }
    setError(undefined);
    save.mutate(draft);
  }

  function confirmDelete(z: Zone) {
    if (window.confirm(t('zones.confirmDelete', { name: z.name }))) remove.mutate(z.id);
  }

  return (
    <>
      <PageHeader title={t('areas.zones.title')} description={t('areas.zones.description')} />
      {error ? (
        <p role="alert" className="mb-4 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {draft ? (
        <Panel title={draft.id ? t('zones.editTitle') : t('zones.createTitle')} className="mb-4">
          <form onSubmit={submit} className="space-y-4 p-4">
            <Field label={t('zones.name')}>
              {(ids) => (
                <Input
                  id={ids.id}
                  value={draft.name}
                  maxLength={80}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              )}
            </Field>
            <Field label={t('zones.city')}>
              {(ids) => (
                <Input
                  id={ids.id}
                  value={draft.city}
                  maxLength={80}
                  onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                />
              )}
            </Field>
            <Field label={t('zones.pincodes')} hint={t('zones.pincodesHint')}>
              {(ids) => (
                <Input
                  id={ids.id}
                  aria-describedby={ids.describedBy}
                  value={draft.pincodes}
                  onChange={(e) => setDraft({ ...draft, pincodes: e.target.value })}
                />
              )}
            </Field>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={draft.active}
                onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
              />
              {t('zones.active')}
            </label>
            <div className="flex gap-2">
              <Button type="submit" loading={save.isPending}>
                {t('zones.save')}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDraft(null);
                  setError(undefined);
                }}
              >
                {t('zones.cancel')}
              </Button>
            </div>
          </form>
        </Panel>
      ) : (
        <div className="mb-4">
          <Button onClick={() => setDraft(empty)}>{t('zones.add')}</Button>
        </div>
      )}
      <Panel>
        {q.isError ? (
          <p role="alert" className="p-4 text-sm text-danger">
            {t('common.somethingWrong')}
          </p>
        ) : q.isPending ? (
          <p role="status" className="p-4 text-sm text-ink-muted">
            {t('common.loading')}
          </p>
        ) : q.data.items.length === 0 ? (
          <p className="p-6 text-center text-sm text-ink-muted">{t('zones.empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-line text-xs uppercase tracking-wide text-ink-muted">
                <tr>
                  <th className="px-4 py-2 font-semibold">{t('zones.name')}</th>
                  <th className="px-4 py-2 font-semibold">{t('zones.city')}</th>
                  <th className="px-4 py-2 font-semibold">{t('zones.pincodes')}</th>
                  <th className="px-4 py-2 font-semibold">{t('zones.shops')}</th>
                  <th className="px-4 py-2 font-semibold">{t('zones.people')}</th>
                  <th className="px-4 py-2 font-semibold">{t('zones.openOrders')}</th>
                  <th className="px-4 py-2 font-semibold">{t('zones.active')}</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {q.data.items.map((z) => (
                  <tr key={z.id} className="hover:bg-surface">
                    <td className="px-4 py-3 font-semibold text-ink">{z.name}</td>
                    <td className="px-4 py-3 text-ink-muted">{z.city}</td>
                    <td className="max-w-xs px-4 py-3 text-ink-muted">{z.pincodes.join(', ')}</td>
                    <td className="px-4 py-3 text-ink-muted">{z.shopCount}</td>
                    <td className="px-4 py-3 text-ink-muted">{z.peopleCount}</td>
                    <td className="px-4 py-3 text-ink-muted">{z.openOrderCount}</td>
                    <td className="px-4 py-3 text-ink-muted">
                      {z.active ? t('zones.yes') : t('zones.no')}
                    </td>
                    <td className="space-x-3 whitespace-nowrap px-4 py-3 text-right">
                      <button
                        type="button"
                        className="font-semibold text-brand-700 hover:underline"
                        onClick={() => {
                          setError(undefined);
                          setDraft({
                            id: z.id,
                            name: z.name,
                            city: z.city,
                            pincodes: z.pincodes.join(', '),
                            active: z.active,
                          });
                        }}
                      >
                        {t('zones.edit')}
                      </button>
                      <button
                        type="button"
                        className="font-semibold text-danger hover:underline"
                        onClick={() => confirmDelete(z)}
                      >
                        {t('zones.delete')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {unassigned.data && unassigned.data.items.length > 0 ? (
        <Panel title={t('zones.noZoneShops')} className="mt-6">
          <ul className="divide-y divide-line text-sm">
            {unassigned.data.items.map((shop) => (
              <li key={shop.unitId} className="px-4 py-3 text-ink">
                {shop.name} <span className="text-ink-muted">{shop.pincode || t('dashboard.noZone')}</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </>
  );
}
