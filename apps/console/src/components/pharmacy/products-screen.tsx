'use client';

import type { PharmacyProduct } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { EmptyState } from '@doqto/ui/empty-state';
import { Field, Input, inputClass } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pill } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getPharmacyCategoriesClient, pharmacyCategoriesKey } from '@/lib/api/pharmacy-categories';
import { sortByOrder } from '@/lib/api/pharmacy-categories-logic';
import {
  getPharmacyProductsClient,
  getPharmacyStockClient,
  pharmacyProductsKey,
  type PharmacyProductsClient,
} from '@/lib/api/pharmacy-products';
import { pharmacyShopKey, seedPharmacyStock } from '@/lib/api/pharmacy-shop';
import type { PharmacyStockClient } from '@/lib/api/pharmacy-stock';
import {
  NO_FILTERS,
  formatRupees,
  stockBadge,
  type ProductFilters,
} from '@/lib/api/pharmacy-products-logic';
import { usePharmacyUnit } from './categories-screen';
import { ProductForm } from './product-form';
import { ProductImportWizard } from './product-import-wizard';
import { ProductStockDialog } from './product-stock-dialog';
import { useProductText } from './product-text';

/** The page: finds the pharmacy, then shows its products. */
export function PharmacyProductsScreen({ client }: { client?: PharmacyProductsClient }) {
  const m = useProductText();
  const { unitId, loading } = usePharmacyUnit();
  return (
    <>
      {loading ? (
        <p role="status" className="text-sm text-ink-muted">
          {m('loading')}
        </p>
      ) : !unitId ? (
        <p role="alert" className="text-sm text-danger">
          {m('noShop')}
        </p>
      ) : (
        <PharmacyProductsPanel unitId={unitId} client={client} initialStock={stockFromUrl()} />
      )}
    </>
  );
}

/** `?stock=low` or `?stock=out` opens the list already filtered (the dashboard stock alerts link here, PH-65). */
function stockFromUrl(): ProductFilters['stock'] {
  if (typeof window === 'undefined') return 'all';
  const v = new URLSearchParams(window.location.search).get('stock');
  return v === 'low' || v === 'out' ? v : 'all';
}

/** Search, filters, the table and the add / edit form. Works on any client (mock or real). */
export function PharmacyProductsPanel({
  unitId,
  client = getPharmacyProductsClient(),
  stockClient = getPharmacyStockClient(),
  localeOverride,
  initialStock = 'all',
}: {
  unitId: string;
  client?: PharmacyProductsClient;
  stockClient?: PharmacyStockClient;
  localeOverride?: 'en' | 'hi';
  initialStock?: ProductFilters['stock'];
}) {
  const m = useProductText(localeOverride);
  const [filters, setFilters] = useState<ProductFilters>({ ...NO_FILTERS, stock: initialStock });
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ product?: PharmacyProduct }>();
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [stockFor, setStockFor] = useState<PharmacyProduct>();
  const [importing, setImporting] = useState(false);

  // Typing waits a moment before it asks the server.
  useEffect(() => {
    const timer = setTimeout(() => setFilters((f) => ({ ...f, q: search })), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const categories = useQuery({
    queryKey: pharmacyCategoriesKey(unitId),
    queryFn: () => getPharmacyCategoriesClient().list(unitId),
  });
  const categoryList = sortByOrder(categories.data?.items ?? []);

  const products = useInfiniteQuery({
    queryKey: [...pharmacyProductsKey(unitId), filters],
    queryFn: ({ pageParam }) => client.list(unitId, { ...filters, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = products.data?.pages.flatMap((p) => p.items) ?? [];
  const total = products.data?.pages[0]?.total ?? 0;
  const filtered =
    filters.q.trim() !== '' ||
    filters.categoryId !== '' ||
    filters.status !== 'all' ||
    filters.stock !== 'all';

  const queryClient = useQueryClient();
  const seed = useMutation({
    mutationFn: () => seedPharmacyStock(unitId),
    onSuccess: async (r) => {
      await queryClient.invalidateQueries({ queryKey: pharmacyProductsKey(unitId) });
      await queryClient.invalidateQueries({ queryKey: pharmacyCategoriesKey(unitId) });
      await queryClient.invalidateQueries({ queryKey: pharmacyShopKey(unitId) });
      setMessage({
        ok: true,
        text: `Demo data ready: ${r.categories} categories, ${r.products} products with stock. The shop is open.`,
      });
    },
    onError: () => setMessage({ ok: false, text: 'Could not add the demo data.' }),
  });

  function clearFilters() {
    setSearch('');
    setFilters(NO_FILTERS);
  }

  return (
    <>
      <PageHeader
        title={m('title')}
        description={m('intro')}
        actions={
          !editing && !importing ? (
            <>
              {process.env.NEXT_PUBLIC_DEMO_MODE === 'true' && (
                <Button variant="outline" loading={seed.isPending} onClick={() => seed.mutate()}>
                  Add demo categories and stock (temporary)
                </Button>
              )}
              <Button variant="outline" onClick={() => (setMessage(undefined), setImporting(true))}>
                {m('importBtn')}
              </Button>
              <Button onClick={() => (setMessage(undefined), setEditing({}))}>
                {m('addProduct')}
              </Button>
            </>
          ) : undefined
        }
      />
      {message && (
        <p
          role="status"
          className={message.ok ? 'mb-4 text-sm text-success' : 'mb-4 text-sm text-danger'}
        >
          {message.text}
        </p>
      )}

      {importing && (
        <ProductImportWizard
          unitId={unitId}
          client={stockClient}
          localeOverride={localeOverride}
          onClose={() => setImporting(false)}
          onDone={(text) => setMessage({ ok: true, text })}
        />
      )}

      {stockFor && (
        <ProductStockDialog
          key={stockFor.id}
          unitId={unitId}
          product={stockFor}
          client={stockClient}
          localeOverride={localeOverride}
          onClose={() => setStockFor(undefined)}
          onChanged={(text) => setMessage({ ok: true, text })}
        />
      )}

      {editing && (
        <ProductForm
          key={editing.product?.id ?? 'new'}
          unitId={unitId}
          client={client}
          categories={categoryList}
          product={editing.product}
          localeOverride={localeOverride}
          onCancel={() => setEditing(undefined)}
          onDone={(result) => {
            setMessage(result);
            setEditing(undefined);
          }}
        />
      )}

      <Panel className="mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={m('search')} className="sm:col-span-2 lg:col-span-1">
            {({ id }) => (
              <Input
                id={id}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
          </Field>
          <Field label={m('category')}>
            {({ id }) => (
              <select
                id={id}
                className={inputClass}
                value={filters.categoryId}
                onChange={(e) => setFilters((f) => ({ ...f, categoryId: e.target.value }))}
              >
                <option value="">{m('allCategories')}</option>
                {categoryList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={m('status')}>
            {({ id }) => (
              <select
                id={id}
                className={inputClass}
                value={filters.status}
                onChange={(e) =>
                  setFilters((f) => ({ ...f, status: e.target.value as ProductFilters['status'] }))
                }
              >
                <option value="all">{m('statusAll')}</option>
                <option value="active">{m('statusActive')}</option>
                <option value="hidden">{m('statusHidden')}</option>
              </select>
            )}
          </Field>
          <Field label={m('stockFilter')}>
            {({ id }) => (
              <select
                id={id}
                className={inputClass}
                value={filters.stock}
                onChange={(e) =>
                  setFilters((f) => ({ ...f, stock: e.target.value as ProductFilters['stock'] }))
                }
              >
                <option value="all">{m('stockAll')}</option>
                <option value="low">{m('stockLow')}</option>
                <option value="out">{m('stockOut')}</option>
              </select>
            )}
          </Field>
        </div>
      </Panel>

      <Panel>
        {products.isPending ? (
          <p role="status" className="text-sm text-ink-muted">
            {m('loading')}
          </p>
        ) : products.isError ? (
          <div role="alert" className="space-y-2">
            <p className="text-sm text-danger">{m('loadError')}</p>
            <Button size="sm" variant="outline" onClick={() => products.refetch()}>
              {m('retry')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={Pill}
              title={m('noMatchTitle')}
              description={m('noMatchHint')}
              action={
                <Button variant="outline" onClick={clearFilters}>
                  {m('clearFilters')}
                </Button>
              }
            />
          ) : (
            <EmptyState icon={Pill} title={m('emptyTitle')} description={m('emptyHint')} />
          )
        ) : (
          <>
            <p className="mb-2 text-sm text-ink-muted">{m('count', { count: total })}</p>
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="text-ink-muted">
                  <tr>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {m('colProduct')}
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {m('colCategory')}
                    </th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">
                      {m('colMrp')}
                    </th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">
                      {m('colPrice')}
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {m('colStock')}
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {m('colStatus')}
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      <span className="sr-only">{m('colActions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {items.map((p) => {
                    const badge = stockBadge(p);
                    return (
                      <tr key={p.id}>
                        <th scope="row" className="py-3 pr-3 text-left font-semibold text-ink">
                          {p.name}
                          <span className="block text-xs font-normal text-ink-muted">
                            {[p.brand, p.strength, p.packSize].filter(Boolean).join(' · ')}
                          </span>
                          {p.prescriptionRequired && (
                            <StatusChip tone="warning">{m('badgeRx')}</StatusChip>
                          )}
                        </th>
                        <td className="py-3 pr-3 text-ink-muted">{p.categoryName ?? '-'}</td>
                        <td className="py-3 pr-3 text-right text-ink-muted">
                          {formatRupees(p.mrpPaise)}
                        </td>
                        <td className="py-3 pr-3 text-right text-ink">
                          {formatRupees(p.pricePaise)}
                        </td>
                        <td className="py-3 pr-3">
                          <span className="mr-2">{p.stock}</span>
                          {badge === 'out' && (
                            <StatusChip tone="danger">{m('badgeOut')}</StatusChip>
                          )}
                          {badge === 'low' && (
                            <StatusChip tone="warning">{m('badgeLow')}</StatusChip>
                          )}
                        </td>
                        <td className="py-3 pr-3">
                          {p.adminHidden ? (
                            <>
                              <StatusChip tone="danger">{m('badgeAdminHidden')}</StatusChip>
                              <p className="mt-1 max-w-48 text-xs text-ink-muted">
                                {m('adminHiddenReason', { reason: p.adminHidden.reason })}
                              </p>
                            </>
                          ) : (
                            <StatusChip tone={p.active ? 'success' : 'neutral'}>
                              {m(p.active ? 'badgeVisible' : 'badgeHidden')}
                            </StatusChip>
                          )}
                        </td>
                        <td className="py-3 text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={m('stockBtnLabel', { name: p.name })}
                            onClick={() => (setMessage(undefined), setStockFor(p))}
                          >
                            {m('stockBtn')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            aria-label={m('editLabel', { name: p.name })}
                            onClick={() => (setMessage(undefined), setEditing({ product: p }))}
                          >
                            {m('edit')}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {products.hasNextPage && (
              <div className="mt-3 text-center">
                <Button
                  variant="outline"
                  loading={products.isFetchingNextPage}
                  onClick={() => products.fetchNextPage()}
                >
                  {m('loadMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </Panel>
    </>
  );
}
