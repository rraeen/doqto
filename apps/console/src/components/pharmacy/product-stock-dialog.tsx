'use client';

import { isApiError } from '@doqto/api-client';
import type { PharmacyProduct, PharmacyStockReason } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input, inputClass } from '@doqto/ui/input';
import { Sheet } from '@doqto/ui/sheet';
import { StatusChip } from '@doqto/ui/status-chip';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { pharmacyProductsKey } from '@/lib/api/pharmacy-products';
import { pharmacyMovementsKey, type PharmacyStockClient } from '@/lib/api/pharmacy-stock';
import {
  STOCK_REASON_CHOICES,
  buildAdjustment,
  reasonDirection,
  signedDelta,
  type StockProblem,
} from '@/lib/api/pharmacy-stock-logic';
import type { ProductMessageKey } from './product-messages';
import { useProductText } from './product-text';

const PROBLEM_KEYS: Record<StockProblem, ProductMessageKey> = {
  qtyInvalid: 'errQty',
  qtyTooBig: 'errQtyBig',
  belowZero: 'errBelowZero',
  invalid: 'errStockInvalid',
};

/** Change one product's stock with a reason, and read its history. */
export function ProductStockDialog({
  unitId,
  product,
  client,
  onClose,
  onChanged,
  localeOverride,
}: {
  unitId: string;
  product: PharmacyProduct;
  client: PharmacyStockClient;
  onClose: () => void;
  onChanged: (message: string) => void;
  localeOverride?: 'en' | 'hi';
}) {
  const m = useProductText(localeOverride);
  const queryClient = useQueryClient();
  const [stock, setStock] = useState(product.stock);
  const [reason, setReason] = useState<PharmacyStockReason>('received');
  const [direction, setDirection] = useState<'add' | 'remove'>('add');
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);

  const history = useInfiniteQuery({
    queryKey: pharmacyMovementsKey(unitId, product.id),
    queryFn: ({ pageParam }) => client.movements(unitId, product.id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const movements = history.data?.pages.flatMap((p) => p.items) ?? [];

  const adjust = useMutation({
    mutationFn: (request: Parameters<PharmacyStockClient['adjust']>[2]) =>
      client.adjust(unitId, product.id, request),
    onSuccess: async (result) => {
      setStock(result.product.stock);
      setQuantity('');
      setNote('');
      setError(undefined);
      setDone(true);
      onChanged(m('stockDone'));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: pharmacyMovementsKey(unitId, product.id) }),
        queryClient.invalidateQueries({ queryKey: pharmacyProductsKey(unitId) }),
      ]);
    },
    onError: (err) => {
      setDone(false);
      if (isApiError(err, 'CONFLICT') && typeof err.details.stock === 'number') {
        // Someone else changed the count: show the real number and keep what was typed.
        setStock(err.details.stock);
        setError(m('errBelowZeroNow', { count: err.details.stock }));
      } else if (isApiError(err, 'VALIDATION_FAILED')) {
        setError(m('errStockInvalid'));
      } else {
        setError(m('saveError'));
      }
    },
  });

  const attempt = buildAdjustment({ reason, quantity, direction, note, current: stock });

  function submit() {
    setDone(false);
    if (!attempt.ok) {
      setError(m(PROBLEM_KEYS[attempt.problem]));
      return;
    }
    setError(undefined);
    adjust.mutate(attempt.request);
  }

  const way = reasonDirection(reason);

  return (
    <Sheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={m('stockTitle', { name: product.name })}
      closeLabel={m('stockClose')}
      className="sm:max-w-lg"
    >
      <p className="mb-3 text-sm text-ink" aria-live="polite">
        {m('stockNow', { count: stock })}
      </p>
      <form
        className="space-y-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={m('stockReason')}>
          {({ id }) => (
            <select
              id={id}
              className={inputClass}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value as PharmacyStockReason);
                setError(undefined);
              }}
            >
              {STOCK_REASON_CHOICES.map((r) => (
                <option key={r} value={r}>
                  {m(('reason_' + r) as ProductMessageKey)}
                </option>
              ))}
            </select>
          )}
        </Field>
        {way === 'either' && (
          <Field label={m('stockDirection')}>
            {({ id }) => (
              <select
                id={id}
                className={inputClass}
                value={direction}
                onChange={(e) => setDirection(e.target.value as 'add' | 'remove')}
              >
                <option value="add">{m('stockAdd')}</option>
                <option value="remove">{m('stockRemove')}</option>
              </select>
            )}
          </Field>
        )}
        <Field label={m('stockQty')} error={error}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              inputMode="numeric"
              autoFocus
              aria-describedby={describedBy}
              aria-invalid={invalid}
              value={quantity}
              onChange={(e) => {
                setQuantity(e.target.value);
                setError(undefined);
                setDone(false);
              }}
            />
          )}
        </Field>
        <Field label={m('stockNote')}>
          {({ id }) => (
            <Input id={id} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          )}
        </Field>
        {attempt.ok && (
          <p className="text-sm text-ink-muted" aria-live="polite">
            {m('stockNext', { count: attempt.next })}
          </p>
        )}
        {done && (
          <p role="status" className="text-sm text-success">
            {m('stockDone')}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="submit" loading={adjust.isPending}>
            {m('stockApply')}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            {m('stockClose')}
          </Button>
        </div>
      </form>

      <section className="mt-5" aria-labelledby="stock-history">
        <h3 id="stock-history" className="mb-2 text-sm font-semibold text-ink">
          {m('historyTitle')}
        </h3>
        {history.isPending ? (
          <p role="status" className="text-sm text-ink-muted">
            {m('loading')}
          </p>
        ) : history.isError ? (
          <div role="alert" className="space-y-2">
            <p className="text-sm text-danger">{m('historyError')}</p>
            <Button size="sm" variant="outline" onClick={() => history.refetch()}>
              {m('retry')}
            </Button>
          </div>
        ) : movements.length === 0 ? (
          <p className="text-sm text-ink-muted">{m('historyEmpty')}</p>
        ) : (
          <>
            <ul className="divide-y divide-line text-sm">
              {movements.map((mv) => (
                <li key={mv.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="text-ink">
                      <StatusChip tone={mv.delta > 0 ? 'success' : 'warning'}>
                        {signedDelta(mv.delta)}
                      </StatusChip>{' '}
                      {m(('reason_' + mv.reason) as ProductMessageKey)}
                    </p>
                    {mv.note && <p className="text-ink-muted">{mv.note}</p>}
                    <p className="text-xs text-ink-muted">
                      {new Date(mv.at).toLocaleString()}
                      {mv.actorName ? ' · ' + m('historyBy', { name: mv.actorName }) : ''}
                    </p>
                  </div>
                  <span className="text-ink-muted">
                    {m('historyAfter', { count: mv.stockAfter })}
                  </span>
                </li>
              ))}
            </ul>
            {history.hasNextPage && (
              <div className="mt-2 text-center">
                <Button
                  size="sm"
                  variant="outline"
                  loading={history.isFetchingNextPage}
                  onClick={() => history.fetchNextPage()}
                >
                  {m('loadMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </section>
    </Sheet>
  );
}
