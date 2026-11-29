'use client';

import { PHARMACY_CATEGORIES_MAX, type PharmacyCategory } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { EmptyState } from '@doqto/ui/empty-state';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Tags } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '@/i18n/provider';
import { getMe, meKey } from '@/lib/auth';
import {
  getPharmacyCategoriesClient,
  pharmacyCategoriesKey,
  type PharmacyCategoriesClient,
} from '@/lib/api/pharmacy-categories';
import {
  canAddCategory,
  moveItem,
  orderIds,
  renumber,
  sortByOrder,
  validateCategoryName,
  type CategoryNameProblem,
} from '@/lib/api/pharmacy-categories-logic';
import { categoriesMessages, fillMessage, type CategoriesMessageKey } from './categories-messages';

/** The approved pharmacy of the signed-in account. */
export function usePharmacyUnit() {
  const me = useQuery({ queryKey: meKey, queryFn: getMe, retry: false });
  const unit = me.data?.workspaces.find((w) => w.kind === 'pharmacy' && w.status === 'verified');
  return { unitId: unit?.id, loading: me.isPending };
}

/** The page: finds the pharmacy, then shows its categories. */
export function PharmacyCategoriesScreen({ client }: { client?: PharmacyCategoriesClient }) {
  const { locale } = useI18n();
  const m = categoriesMessages[locale === 'hi' ? 'hi' : 'en'];
  const { unitId, loading } = usePharmacyUnit();
  return (
    <>
      <PageHeader title={m.title} description={m.intro} />
      {loading ? (
        <p role="status" className="text-sm text-ink-muted">
          {m.loading}
        </p>
      ) : !unitId ? (
        <p role="alert" className="text-sm text-danger">
          {m.noShop}
        </p>
      ) : (
        <PharmacyCategoriesPanel unitId={unitId} client={client} />
      )}
    </>
  );
}

/** List, add, rename, reorder and hide. Works on any client (mock or real). */
export function PharmacyCategoriesPanel({
  unitId,
  client = getPharmacyCategoriesClient(),
  localeOverride,
}: {
  unitId: string;
  client?: PharmacyCategoriesClient;
  localeOverride?: 'en' | 'hi';
}) {
  const i18n = useI18n();
  const messages = categoriesMessages[(localeOverride ?? i18n.locale) === 'hi' ? 'hi' : 'en'];
  const m = (key: CategoriesMessageKey, vars?: Record<string, string | number>) =>
    fillMessage(messages[key], vars);
  const queryClient = useQueryClient();
  const key = pharmacyCategoriesKey(unitId);
  const query = useQuery({ queryKey: key, queryFn: () => client.list(unitId) });
  const items = sortByOrder(query.data?.items ?? []);

  const [newName, setNewName] = useState('');
  const [addError, setAddError] = useState<CategoryNameProblem | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const [renameError, setRenameError] = useState<CategoryNameProblem | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();

  const problemText = (p: CategoryNameProblem) =>
    m(p === 'tooShort' ? 'errTooShort' : p === 'tooLong' ? 'errTooLong' : 'errDuplicate');
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const fail = () => setMessage({ ok: false, text: m('saveError') });

  const add = useMutation({
    mutationFn: (name: string) => client.create(unitId, { name }),
    onSuccess: async () => {
      await refresh();
      setNewName('');
      setMessage({ ok: true, text: m('saved') });
    },
    onError: fail,
  });

  const update = useMutation({
    mutationFn: (v: { id: string; body: { name?: string; active?: boolean } }) =>
      client.update(unitId, v.id, v.body),
    onSuccess: async () => {
      await refresh();
      setRenaming(undefined);
      setMessage({ ok: true, text: m('saved') });
    },
    onError: fail,
  });

  const reorder = useMutation({
    mutationFn: (next: PharmacyCategory[]) => client.reorder(unitId, orderIds(next)),
    // Show the new order at once; the server answer replaces it, a failure rolls it back.
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, { items: renumber(next) });
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
      fail();
    },
    onSettled: refresh,
  });

  function submitAdd() {
    const problem = validateCategoryName(newName, items);
    setAddError(problem);
    if (!problem) add.mutate(newName.trim());
  }

  function submitRename() {
    if (!renaming) return;
    const problem = validateCategoryName(renaming.name, items, renaming.id);
    setRenameError(problem);
    if (!problem) update.mutate({ id: renaming.id, body: { name: renaming.name.trim() } });
  }

  const atLimit = !canAddCategory(items.length);

  return (
    <>
      {message && (
        <p
          role="status"
          className={message.ok ? 'mb-4 text-sm text-success' : 'mb-4 text-sm text-danger'}
        >
          {message.text}
        </p>
      )}

      <Panel className="mb-4">
        <form
          className="flex flex-wrap items-start gap-2"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submitAdd();
          }}
        >
          <Field
            label={m('addLabel')}
            error={addError ? problemText(addError) : undefined}
            className="min-w-56 flex-1"
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                maxLength={80}
                value={newName}
                disabled={atLimit}
                onChange={(e) => {
                  setNewName(e.target.value);
                  setAddError(null);
                }}
              />
            )}
          </Field>
          <Button
            type="submit"
            className="mt-6"
            loading={add.isPending}
            disabled={atLimit || newName.trim().length === 0}
          >
            {m('addButton')}
          </Button>
        </form>
        {atLimit && (
          <p className="mt-2 text-sm text-ink-muted">
            {m('limit', { max: PHARMACY_CATEGORIES_MAX })}
          </p>
        )}
      </Panel>

      <Panel>
        {query.isPending ? (
          <p role="status" className="text-sm text-ink-muted">
            {m('loading')}
          </p>
        ) : query.isError ? (
          <div role="alert" className="space-y-2">
            <p className="text-sm text-danger">{m('loadError')}</p>
            <Button size="sm" variant="outline" onClick={() => query.refetch()}>
              {m('retry')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon={Tags} title={m('emptyTitle')} description={m('emptyHint')} />
        ) : (
          <ul className="divide-y divide-line">
            {items.map((c, index) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 flex-1">
                  {renaming?.id === c.id ? (
                    <form
                      className="flex flex-wrap items-start gap-2"
                      noValidate
                      onSubmit={(e) => {
                        e.preventDefault();
                        submitRename();
                      }}
                    >
                      <Field
                        label={m('renameLabel')}
                        error={renameError ? problemText(renameError) : undefined}
                        className="min-w-48 flex-1"
                      >
                        {({ id, describedBy, invalid }) => (
                          <Input
                            id={id}
                            aria-describedby={describedBy}
                            aria-invalid={invalid}
                            maxLength={80}
                            autoFocus
                            value={renaming.name}
                            onChange={(e) => {
                              setRenaming({ id: c.id, name: e.target.value });
                              setRenameError(null);
                            }}
                          />
                        )}
                      </Field>
                      <div className="mt-6 flex gap-2">
                        <Button type="submit" size="sm" loading={update.isPending}>
                          {m('save')}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setRenaming(undefined)}
                        >
                          {m('cancel')}
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <p className="font-semibold text-ink">{c.name}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                        <span>{m('products', { count: c.productCount })}</span>
                        {!c.active && <StatusChip tone="neutral">{m('hiddenTag')}</StatusChip>}
                      </div>
                    </>
                  )}
                </div>
                {renaming?.id !== c.id && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={m('moveUp', { name: c.name })}
                      disabled={index === 0 || reorder.isPending}
                      onClick={() => reorder.mutate(moveItem(items, index, -1))}
                    >
                      <ArrowUp className="size-5" aria-hidden />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={m('moveDown', { name: c.name })}
                      disabled={index === items.length - 1 || reorder.isPending}
                      onClick={() => reorder.mutate(moveItem(items, index, 1))}
                    >
                      <ArrowDown className="size-5" aria-hidden />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setRenameError(null);
                        setRenaming({ id: c.id, name: c.name });
                      }}
                    >
                      {m('rename')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={m(c.active ? 'hideLabel' : 'showLabel', { name: c.name })}
                      loading={update.isPending && update.variables?.id === c.id && !renaming}
                      onClick={() => update.mutate({ id: c.id, body: { active: !c.active } })}
                    >
                      {m(c.active ? 'hide' : 'show')}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
