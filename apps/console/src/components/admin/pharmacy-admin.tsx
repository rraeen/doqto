'use client';

import { Button } from '@doqto/ui/button';
import { Checkbox } from '@doqto/ui/checkbox';
import { Field, Input, Textarea } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { cn } from '@doqto/ui/cn';
import {
  PHARMACY_HIDE_REASON_MAX,
  type AdminPharmacyProduct,
  type UnitStatus,
} from '@doqto/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useT } from '@/i18n/admin';
import { basePath } from '@/lib/admin-config';
import { authErrorKey } from '@/lib/admin-api';
import {
  pharmacyAdminClient,
  pharmacyAdminKey,
  type PharmacyAdminClient,
} from '@/lib/api/pharmacy-admin';
import { PharmacyAdminControls } from './pharmacy-admin-controls';
import { licenceState, reasonProblem } from '@/lib/pharmacy-admin-logic';
import { unitStatusTone } from '@/lib/unit-status';

const TABS: (UnitStatus | 'all')[] = [
  'all',
  'pending',
  'changes_requested',
  'verified',
  'rejected',
];

const rupees = (paise: number): string =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);

/** Every pharmacy that applied, with its status and licence. */
export function PharmacyAdminList({ client }: { client?: PharmacyAdminClient }) {
  const t = useT();
  const api = client ?? pharmacyAdminClient();
  const [tab, setTab] = useState<UnitStatus | 'all'>('all');
  const q = useQuery({
    queryKey: [...pharmacyAdminKey, 'list', tab],
    queryFn: () => api.list(tab),
  });
  return (
    <>
      <PageHeader title={t('areas.pharmacies.title')} description={t('pharmacyAdmin.listIntro')} />
      <div role="tablist" className="mb-4 flex flex-wrap gap-2">
        {TABS.map((s) => (
          <button
            key={s}
            role="tab"
            type="button"
            aria-selected={tab === s}
            onClick={() => setTab(s)}
            className={cn(
              'inline-flex h-9 items-center rounded-full border px-3 text-sm font-medium transition-colors',
              tab === s
                ? 'border-brand-600 bg-brand-50 text-brand-700'
                : 'border-line bg-white text-ink-muted hover:border-ink-muted',
            )}
          >
            {t(
              s === 'all'
                ? 'pharmacyAdmin.tabAll'
                : (('unitStatus.' + s) as Parameters<typeof t>[0]),
            )}
          </button>
        ))}
      </div>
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
          <p className="p-4 text-sm text-ink-muted">{t('pharmacyAdmin.empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-ink-muted">
                <tr>
                  <th className="px-4 py-2">{t('pharmacyAdmin.colName')}</th>
                  <th className="px-4 py-2">{t('pharmacyAdmin.colLicence')}</th>
                  <th className="px-4 py-2">{t('pharmacyAdmin.colProducts')}</th>
                  <th className="px-4 py-2">{t('pharmacyAdmin.colHidden')}</th>
                  <th className="px-4 py-2">{t('pharmacyAdmin.colStatus')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {q.data.items.map((p) => (
                  <tr key={p.unitId}>
                    <td className="px-4 py-3">
                      <Link
                        href={basePath + '/pharmacies/' + p.unitId}
                        className="font-semibold text-brand-700 hover:underline"
                      >
                        {p.name}
                      </Link>
                      <div className="text-xs text-ink-muted">{p.city ?? '—'}</div>
                    </td>
                    <td className="px-4 py-3 text-ink">{p.licenceNumber ?? '—'}</td>
                    <td className="px-4 py-3 tabular-nums">{p.productCount}</td>
                    <td className="px-4 py-3 tabular-nums">{p.hiddenCount}</td>
                    <td className="px-4 py-3">
                      <StatusChip tone={unitStatusTone[p.status]}>
                        {t(('unitStatus.' + p.status) as Parameters<typeof t>[0])}
                      </StatusChip>
                      <div className="mt-1 text-xs text-ink-muted">
                        {t(p.listed ? 'pharmacyAdmin.listed' : 'pharmacyAdmin.notListed')}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-sm text-ink">{children}</dd>
    </div>
  );
}

/** One pharmacy: what the reviewer checks (ADR 0011), and its products with the takedown. */
export function PharmacyAdminDetail({
  unitId,
  client,
  now,
}: {
  unitId: string;
  client?: PharmacyAdminClient;
  now?: Date;
}) {
  const t = useT();
  const api = client ?? pharmacyAdminClient();
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: [...pharmacyAdminKey, 'detail', unitId],
    queryFn: () => api.get(unitId),
  });
  const [search, setSearch] = useState('');
  const [onlyHidden, setOnlyHidden] = useState(false);
  const products = useInfiniteQuery({
    queryKey: [...pharmacyAdminKey, 'products', unitId, search, onlyHidden],
    queryFn: ({ pageParam }) =>
      api.products(unitId, {
        q: search.trim() || undefined,
        hidden: onlyHidden,
        cursor: pageParam,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const [target, setTarget] = useState<AdminPharmacyProduct>();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: [...pharmacyAdminKey] });
  };
  const hide = useMutation({
    mutationFn: (p: { id: string; reason: string }) => api.hide(unitId, p.id, p.reason),
    onSuccess: async () => {
      setTarget(undefined);
      setReason('');
      setNotice(t('pharmacyAdmin.hidDone'));
      await refresh();
    },
  });
  const restore = useMutation({
    mutationFn: (id: string) => api.restore(unitId, id),
    onSuccess: async () => {
      setNotice(t('pharmacyAdmin.restoredDone'));
      await refresh();
    },
  });

  const back = (
    <Link
      href={basePath + '/pharmacies'}
      className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t('pharmacyAdmin.back')}
    </Link>
  );
  if (detail.isPending) {
    return (
      <>
        {back}
        <p role="status" className="text-sm text-ink-muted">
          {t('common.loading')}
        </p>
      </>
    );
  }
  if (detail.isError) {
    return (
      <>
        {back}
        <p role="alert" className="text-sm text-danger">
          {t('common.somethingWrong')}
        </p>
      </>
    );
  }
  const d = detail.data;
  const lic = licenceState(d.licenceValidUntil, now ?? new Date());
  const rows = products.data?.pages.flatMap((p) => p.items) ?? [];

  function submitHide() {
    if (!target) return;
    if (reasonProblem(reason)) {
      setReasonError(t('pharmacyAdmin.reasonShort'));
      return;
    }
    setReasonError(undefined);
    hide.mutate({ id: target.id, reason: reason.trim() });
  }

  return (
    <>
      {back}
      <PageHeader
        eyebrow={t('kinds.pharmacy')}
        title={d.name}
        actions={
          <span className="flex items-center gap-2">
            {d.suspension && (
              <StatusChip tone="danger">{t('pharmacyControls.suspended')}</StatusChip>
            )}
            <StatusChip tone={unitStatusTone[d.status]}>
              {t(('unitStatus.' + d.status) as Parameters<typeof t>[0])}
            </StatusChip>
          </span>
        }
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Panel title={t('pharmacyAdmin.checks')}>
            <dl className="grid gap-x-6 gap-y-3 p-4 sm:grid-cols-2">
              <Row label={t('pharmacyAdmin.checkLicence')}>{d.licenceNumber ?? '—'}</Row>
              <Row label={t('pharmacyAdmin.checkLicenceUntil')}>
                {d.licenceValidUntil ?? '—'}
                {lic === 'expired' && (
                  <p role="alert" className="text-danger">
                    {t('pharmacyAdmin.checkLicenceExpired')}
                  </p>
                )}
                {lic === 'soon' && (
                  <p className="text-warning">{t('pharmacyAdmin.checkLicenceSoon')}</p>
                )}
              </Row>
              <Row label={t('pharmacyAdmin.checkLicenceDoc')}>
                {d.licenceDocumentUrl ? (
                  <a
                    href={d.licenceDocumentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-brand-700 hover:underline"
                  >
                    {t('pharmacyAdmin.checkLicenceDoc')}
                  </a>
                ) : (
                  t('pharmacyAdmin.checkNoDoc')
                )}
              </Row>
              <Row label={t('pharmacyAdmin.checkPharmacist')}>{d.pharmacistName ?? '—'}</Row>
              <Row label={t('pharmacyAdmin.checkPharmacistReg')}>
                {d.pharmacistRegistrationNumber ?? '—'}
              </Row>
              <Row label={t('pharmacyAdmin.checkGst')}>{d.gstNumber ?? '—'}</Row>
              <div className="sm:col-span-2">
                <Row label={t('pharmacyAdmin.checkAddress')}>
                  {[d.addressLine, d.city, d.state, d.pincode].filter(Boolean).join(', ') || '—'}
                </Row>
              </div>
            </dl>
          </Panel>
        </div>
        <Panel title={t('pharmacyAdmin.review')}>
          <div className="space-y-3 p-4 text-sm">
            <p className="text-ink-muted">{t('pharmacyAdmin.reviewHint')}</p>
            <Link
              href={basePath + '/requests/' + d.unitId}
              className="inline-flex font-semibold text-brand-700 hover:underline"
            >
              {t('pharmacyAdmin.review')}
            </Link>
          </div>
        </Panel>
      </div>

      <PharmacyAdminControls unitId={unitId} detail={d} client={api} />

      <Panel
        className="mt-4"
        title={t('pharmacyAdmin.products')}
        description={t('pharmacyAdmin.productsHint')}
      >
        <div className="space-y-4 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <Input
              className="max-w-sm"
              value={search}
              placeholder={t('pharmacyAdmin.search')}
              aria-label={t('pharmacyAdmin.search')}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Checkbox
              checked={onlyHidden}
              onChange={(e) => setOnlyHidden(e.target.checked)}
              label={t('pharmacyAdmin.onlyHidden')}
            />
          </div>
          {notice && (
            <p role="status" className="text-sm text-success">
              {notice}
            </p>
          )}
          {(hide.isError || restore.isError) && (
            <p role="alert" className="text-sm text-danger">
              {t(authErrorKey(hide.error ?? restore.error))}
            </p>
          )}

          {target && (
            <div
              className="rounded-md border border-line p-4"
              role="group"
              aria-label={t('pharmacyAdmin.hideTitle')}
            >
              <p className="mb-2 text-sm font-semibold text-ink">
                {t('pharmacyAdmin.hideTitle')}: {target.name}
              </p>
              <Field
                label={t('pharmacyAdmin.reasonLabel')}
                hint={t('pharmacyAdmin.reasonHint')}
                error={reasonError}
              >
                {({ id, describedBy, invalid }) => (
                  <Textarea
                    id={id}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    maxLength={PHARMACY_HIDE_REASON_MAX}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                )}
              </Field>
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="danger" loading={hide.isPending} onClick={submitHide}>
                  {t('pharmacyAdmin.confirmHide')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => (setTarget(undefined), setReason(''), setReasonError(undefined))}
                >
                  {t('pharmacyAdmin.cancel')}
                </Button>
              </div>
            </div>
          )}

          {products.isPending ? (
            <p role="status" className="text-sm text-ink-muted">
              {t('common.loading')}
            </p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-ink-muted">{t('pharmacyAdmin.noProducts')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-ink-muted">
                  <tr>
                    <th className="py-2 pr-3">{t('pharmacyAdmin.colProduct')}</th>
                    <th className="py-2 pr-3 text-right">{t('pharmacyAdmin.colPrice')}</th>
                    <th className="py-2 pr-3">{t('pharmacyAdmin.colState')}</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 pr-3">
                        <span className="font-medium text-ink">{p.name}</span>
                        {p.prescriptionRequired && (
                          <span className="ml-2">
                            <StatusChip tone="warning">{t('pharmacyAdmin.rx')}</StatusChip>
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-right tabular-nums">{rupees(p.pricePaise)}</td>
                      <td className="py-3 pr-3">
                        {p.hidden ? (
                          <>
                            <StatusChip tone="danger">{t('pharmacyAdmin.hiddenBy')}</StatusChip>
                            <p className="mt-1 text-xs text-ink-muted">
                              {t('pharmacyAdmin.hiddenReasonLine', { reason: p.hidden.reason })}
                            </p>
                          </>
                        ) : (
                          <StatusChip tone={p.visible ? 'success' : 'neutral'}>
                            {t(p.visible ? 'pharmacyAdmin.visible' : 'pharmacyAdmin.shopHidden')}
                          </StatusChip>
                        )}
                      </td>
                      <td className="py-3 text-right">
                        {p.hidden ? (
                          <Button
                            size="sm"
                            variant="outline"
                            aria-label={t('pharmacyAdmin.restoreLabel', { name: p.name })}
                            disabled={restore.isPending}
                            onClick={() => (setNotice(undefined), restore.mutate(p.id))}
                          >
                            {t('pharmacyAdmin.restore')}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            aria-label={t('pharmacyAdmin.hideLabel', { name: p.name })}
                            onClick={() => (setNotice(undefined), setReason(''), setTarget(p))}
                          >
                            {t('pharmacyAdmin.hide')}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {products.hasNextPage && (
            <Button
              size="sm"
              variant="ghost"
              loading={products.isFetchingNextPage}
              onClick={() => void products.fetchNextPage()}
            >
              {t('pharmacyAdmin.loadMore')}
            </Button>
          )}
        </div>
      </Panel>
    </>
  );
}
