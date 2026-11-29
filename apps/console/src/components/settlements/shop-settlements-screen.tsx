'use client';

import { Button } from '@doqto/ui/button';
import { EmptyState } from '@doqto/ui/empty-state';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { useQuery } from '@tanstack/react-query';
import { Wallet } from 'lucide-react';
import Link from 'next/link';
import {
  getPharmacySettlementsClient,
  pharmacySettlementsKey,
  type PharmacySettlementsClient,
} from '@/lib/api/pharmacy-settlements';
import { formatRupees } from '@/lib/api/pharmacy-orders-logic';
import { getMe, meKey } from '@/lib/auth';
import { Lines, StatusBadge, Totals, downloadCsv } from './settlement-parts';
import { useSettlementText } from './settlement-text';

/** The pharmacy workspace this person owns. Settlements are the owner's: staff and managers never see them. */
function useOwnerShop() {
  const me = useQuery({ queryKey: meKey, queryFn: getMe, retry: false });
  const ws = me.data?.workspaces.find((w) => w.kind === 'pharmacy' && w.status === 'verified');
  return { loading: me.isPending, unitId: ws?.id, isOwner: ws?.role === 'owner' };
}

function Gate({ children }: { children: (unitId: string) => React.ReactNode }) {
  const t = useSettlementText();
  const { loading, unitId, isOwner } = useOwnerShop();
  if (loading)
    return (
      <p role="status" className="text-sm text-ink-muted">
        {t('loading')}
      </p>
    );
  if (!unitId) return <EmptyState title={t('noShop')} />;
  if (!isOwner) return <EmptyState title={t('ownerOnly')} />;
  return <>{children(unitId)}</>;
}

/** The shop's statements (PH-62): what is waiting for the next one, and every statement made. */
export function ShopSettlementsScreen({
  client = getPharmacySettlementsClient(),
}: {
  client?: PharmacySettlementsClient;
}) {
  const t = useSettlementText();
  return (
    <>
      <PageHeader title={t('shopTitle')} description={t('shopIntro')} />
      <Gate>{(unitId) => <List unitId={unitId} client={client} />}</Gate>
    </>
  );
}

function List({ unitId, client }: { unitId: string; client: PharmacySettlementsClient }) {
  const t = useSettlementText();
  const q = useQuery({
    queryKey: [...pharmacySettlementsKey, unitId],
    queryFn: () => client.list(unitId),
  });
  if (q.isPending)
    return (
      <p role="status" className="text-sm text-ink-muted">
        {t('loading')}
      </p>
    );
  if (q.isError)
    return (
      <p role="alert" className="text-sm text-danger">
        {t('error')}
      </p>
    );
  const { items, payableNowPaise } = q.data;
  return (
    <div className="grid gap-4">
      <Panel>
        <p className="text-sm text-ink-muted">{t('payableNow')}</p>
        <p className={`text-2xl font-bold ${payableNowPaise < 0 ? 'text-danger' : 'text-ink'}`}>
          {formatRupees(payableNowPaise)}
        </p>
        <p className="mt-1 text-xs text-ink-muted">
          {payableNowPaise < 0 ? t('payableNegative') : t('payableNote')}
        </p>
      </Panel>
      {items.length === 0 ? (
        <EmptyState icon={Wallet} title={t('empty')} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-ink-muted">
              <tr>
                <th className="py-1 pr-3">{t('colStatement')}</th>
                <th className="py-1 pr-3">{t('colPeriod')}</th>
                <th className="py-1 pr-3 text-right">{t('colOrders')}</th>
                <th className="py-1 pr-3 text-right">{t('colNet')}</th>
                <th className="py-1 pr-3">{t('colStatus')}</th>
                <th className="py-1" />
              </tr>
            </thead>
            <tbody>
              {items.map((s) => (
                <tr key={s.id} className="border-t border-line">
                  <td className="py-2 pr-3">{s.number}</td>
                  <td className="py-2 pr-3">
                    {s.periodFrom} – {s.periodTo}
                  </td>
                  <td className="py-2 pr-3 text-right">{s.orderCount}</td>
                  <td className="py-2 pr-3 text-right">{formatRupees(s.netPaise)}</td>
                  <td className="py-2 pr-3">
                    <StatusBadge status={s.status} t={t} />
                  </td>
                  <td className="py-2">
                    <Link
                      className="text-brand-700 underline"
                      href={`/pharmacy/settlements/${s.id}`}
                    >
                      {t('open')}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** One statement of the shop with its entries and a CSV download. */
export function ShopSettlementDetail({
  id,
  client = getPharmacySettlementsClient(),
}: {
  id: string;
  client?: PharmacySettlementsClient;
}) {
  const t = useSettlementText();
  return <Gate>{(unitId) => <Detail unitId={unitId} id={id} client={client} t={t} />}</Gate>;
}

function Detail({
  unitId,
  id,
  client,
  t,
}: {
  unitId: string;
  id: string;
  client: PharmacySettlementsClient;
  t: ReturnType<typeof useSettlementText>;
}) {
  const q = useQuery({
    queryKey: [...pharmacySettlementsKey, unitId, id],
    queryFn: () => client.get(unitId, id),
  });
  if (q.isPending)
    return (
      <p role="status" className="text-sm text-ink-muted">
        {t('loading')}
      </p>
    );
  if (q.isError)
    return (
      <p role="alert" className="text-sm text-danger">
        {t('error')}
      </p>
    );
  const s = q.data;
  return (
    <>
      <PageHeader
        title={s.number}
        description={
          s.paidAt
            ? t('paidOn', { date: s.paidAt.slice(0, 10) })
            : `${s.periodFrom} – ${s.periodTo}`
        }
        actions={
          <>
            <StatusBadge status={s.status} t={t} />
            <Button
              variant="outline"
              onClick={async () =>
                downloadCsv(
                  await client.exportCsv(unitId, id),
                  `${s.number.replace(/\//g, '-')}.csv`,
                )
              }
            >
              {t('download')}
            </Button>
          </>
        }
      />
      <Totals s={s} t={t} />
      <Lines lines={s.lines} t={t} />
      <p className="mt-4">
        <Link className="text-sm text-brand-700 underline" href="/pharmacy/settlements">
          {t('back')}
        </Link>
      </p>
    </>
  );
}
