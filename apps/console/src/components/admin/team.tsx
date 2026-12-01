'use client';

import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import {
  PLATFORM_PERMISSIONS,
  PLATFORM_ROLES,
  type PlatformRole,
  type PlatformScope,
  type TeamDisable,
  type TeamMember,
} from '@doqto/shared';
import { isApiError } from '@doqto/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useT } from '@/i18n/admin';
import {
  authErrorKey,
  cancelTeamInvite,
  disableTeamMember,
  inviteTeamMember,
  resetTeamTotp,
  listTeam,
  listZones,
  resendTeamInvite,
  teamKey,
  updateTeamMember,
  zonesKey,
} from '@/lib/admin-api';

interface EditDraft {
  id: string;
  roles: PlatformRole[];
  mode: 'all' | 'scoped';
  zoneIds: string[];
  shops: string;
}

function shopIds(text: string): string[] {
  return text.split(/[\s,]+/).filter(Boolean);
}

/** The Doqto team: who is on it, and invites waiting to be accepted. */
export function TeamManager() {
  const t = useT();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'members' | 'matrix'>('members');
  const [filterRole, setFilterRole] = useState('');
  const [filterZone, setFilterZone] = useState('');
  const [filterPermission, setFilterPermission] = useState('');
  const team = useQuery({
    queryKey:
      tab === 'matrix' ? [...teamKey, 'matrix', filterRole, filterZone, filterPermission] : teamKey,
    queryFn: () => {
      if (tab !== 'matrix') return listTeam();
      const query = {
        ...(filterRole ? { role: filterRole } : {}),
        ...(filterZone ? { zoneId: filterZone } : {}),
        ...(filterPermission ? { permission: filterPermission } : {}),
      };
      return listTeam(Object.keys(query).length ? query : undefined);
    },
  });
  const zones = useQuery({ queryKey: zonesKey, queryFn: listZones });
  const [identifier, setIdentifier] = useState('');
  const [roles, setRoles] = useState<PlatformRole[]>([]);
  const [mode, setMode] = useState<'all' | 'scoped'>('all');
  const [zoneIds, setZoneIds] = useState<string[]>([]);
  const [shops, setShops] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [edit, setEdit] = useState<EditDraft | null>(null);
  const [editError, setEditError] = useState<string | undefined>();
  const [disableFor, setDisableFor] = useState<string | null>(null);
  const [openOrders, setOpenOrders] = useState<{ id: string; number: string }[]>([]);
  const [disableError, setDisableError] = useState<string | undefined>();
  const [disabledName, setDisabledName] = useState<string | undefined>();
  const [resetNote, setResetNote] = useState<string | undefined>();
  const superAdmin = roles.includes('super_admin');
  const resetTotp = useMutation({
    mutationFn: (id: string) => resetTeamTotp(id),
    onSuccess: () => setResetNote(t('team.totpReset')),
    onError: (err) => setResetNote(t(authErrorKey(err))),
  });

  function scope(): PlatformScope {
    if (superAdmin || mode === 'all') return { mode: 'all', zoneIds: [], shopUnitIds: [] };
    return { mode: 'scoped', zoneIds, shopUnitIds: shopIds(shops) };
  }

  function openEdit(member: TeamMember) {
    setEditError(undefined);
    setEdit({
      id: member.id,
      roles: [...member.roles],
      mode: member.scope.mode,
      zoneIds: [...member.scope.zoneIds],
      shops: member.scope.shopUnitIds.join(' '),
    });
  }

  function toggleRole(role: PlatformRole) {
    setRoles((current) =>
      current.includes(role) ? current.filter((item) => item !== role) : [...current, role],
    );
  }

  const invite = useMutation({
    mutationFn: () => inviteTeamMember({ identifier, roles, scope: scope() }),
    onSuccess: async (created) => {
      setLink(created.acceptPath);
      setError(undefined);
      setIdentifier('');
      setRoles([]);
      await queryClient.invalidateQueries({ queryKey: teamKey });
    },
    onError: (err) => setError(t(authErrorKey(err))),
  });
  const saveMember = useMutation({
    mutationFn: () => {
      if (!edit) throw new Error('edit');
      const scope: PlatformScope =
        edit.roles.includes('super_admin') || edit.mode === 'all'
          ? { mode: 'all', zoneIds: [], shopUnitIds: [] }
          : { mode: 'scoped', zoneIds: edit.zoneIds, shopUnitIds: shopIds(edit.shops) };
      return updateTeamMember(edit.id, { roles: edit.roles, scope });
    },
    onSuccess: async () => {
      setEdit(null);
      setEditError(undefined);
      await queryClient.invalidateQueries({ queryKey: teamKey });
    },
    onError: (err) => {
      if (isApiError(err) && err.details.reason === 'LAST_SUPER_ADMIN') {
        setEditError(t('team.lastSuperAdmin'));
        return;
      }
      setEditError(t(authErrorKey(err)));
    },
  });
  const disable = useMutation({
    mutationFn: (input: { id: string; body: TeamDisable }) => disableTeamMember(input.id, input.body),
    onSuccess: async (member) => {
      setOpenOrders([]);
      setDisableError(undefined);
      setDisabledName(member.name);
      await queryClient.invalidateQueries({ queryKey: teamKey });
    },
    onError: (err) => {
      if (isApiError(err) && err.details.reason === 'OPEN_DELIVERIES') {
        const orders = Array.isArray(err.details.orders) ? err.details.orders : [];
        setOpenOrders(
          orders.flatMap((order) => {
            if (!order || typeof order !== 'object') return [];
            const row = order as { id?: unknown; number?: unknown };
            return typeof row.id === 'string' && typeof row.number === 'string'
              ? [{ id: row.id, number: row.number }]
              : [];
          }),
        );
        setDisableError(undefined);
        return;
      }
      setOpenOrders([]);
      if (isApiError(err) && err.details.reason === 'LAST_SUPER_ADMIN') {
        setDisableError(t('team.lastSuperAdmin'));
        return;
      }
      if (isApiError(err) && err.details.reason === 'ALREADY_DISABLED') {
        setDisableError(t('team.alreadyDisabled'));
        return;
      }
      setDisableError(t(authErrorKey(err)));
    },
  });
  const resend = useMutation({
    mutationFn: resendTeamInvite,
    onSuccess: async (created) => {
      setLink(created.acceptPath);
      await queryClient.invalidateQueries({ queryKey: teamKey });
    },
  });
  const cancel = useMutation({
    mutationFn: cancelTeamInvite,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: teamKey });
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (roles.length === 0) return;
    setLink(null);
    invite.mutate();
  }

  return (
    <>
      <PageHeader title={t('areas.team.title')} description={t('areas.team.description')} />
      <div role="tablist" className="mb-4 flex gap-2">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'members'}
          className="rounded-md px-3 py-1 text-sm text-ink"
          onClick={() => setTab('members')}
        >
          {t('areas.team.title')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'matrix'}
          className="rounded-md px-3 py-1 text-sm text-ink"
          onClick={() => setTab('matrix')}
        >
          {t('team.matrix')}
        </button>
      </div>
      {tab === 'matrix' ? (
        <Panel>
          <div className="flex flex-wrap gap-3 p-4">
            <label className="flex flex-col gap-1 text-sm text-ink">
              {t('team.filterRole')}
              <select
                aria-label={t('team.filterRole')}
                value={filterRole}
                onChange={(event) => setFilterRole(event.target.value)}
              >
                <option value="" />
                {PLATFORM_ROLES.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm text-ink">
              {t('team.filterZone')}
              <select
                aria-label={t('team.filterZone')}
                value={filterZone}
                onChange={(event) => setFilterZone(event.target.value)}
              >
                <option value="" />
                {(zones.data?.items ?? []).map((zone) => (
                  <option key={zone.id} value={zone.id}>
                    {zone.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm text-ink">
              {t('team.filterPermission')}
              <select
                aria-label={t('team.filterPermission')}
                value={filterPermission}
                onChange={(event) => setFilterPermission(event.target.value)}
              >
                <option value="" />
                {PLATFORM_PERMISSIONS.map((permission) => (
                  <option key={permission} value={permission}>
                    {permission}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <ul className="divide-y divide-line">
            {(team.data?.members ?? [])
              .filter((member) => member.status !== 'suspended')
              .map((member) => (
                <li key={member.id} className="px-4 py-3 text-sm">
                  <span className="font-medium text-ink">{member.name}</span>
                  <span className="ml-2 text-ink-muted">{member.roles.join(', ')}</span>
                  <span className="ml-2 text-ink-muted">
                    {member.scope.mode === 'all' ? t('team.allAreas') : member.scope.zoneIds.join(', ')}
                  </span>
                  <span className="ml-2 text-ink">{t('team.lastSignIn')}</span>
                  <span className="ml-2 text-ink">{member.lastLoginAt ?? t('team.never')}</span>
                </li>
              ))}
          </ul>
        </Panel>
      ) : (
        <>
      <Panel className="mb-4">
        <form className="flex flex-col gap-3 p-4" onSubmit={onSubmit}>
          <Field label={t('team.identifier')}>
            {(ids) => (
              <Input
                id={ids.id}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                autoComplete="off"
              />
            )}
          </Field>
          <fieldset className="flex flex-wrap gap-3">
            <legend className="mb-1 text-sm font-medium text-ink">{t('team.roles')}</legend>
            {PLATFORM_ROLES.map((role) => (
              <label key={role} className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={roles.includes(role)}
                  onChange={() => toggleRole(role)}
                />
                {role}
              </label>
            ))}
          </fieldset>
          <fieldset className="flex flex-col gap-2" disabled={superAdmin}>
            <legend className="text-sm font-medium text-ink">{t('team.scope')}</legend>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="radio"
                name="scope"
                checked={superAdmin || mode === 'all'}
                onChange={() => setMode('all')}
              />
              {t('team.all')}
            </label>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="radio"
                name="scope"
                checked={!superAdmin && mode === 'scoped'}
                onChange={() => setMode('scoped')}
              />
              {t('team.scoped')}
            </label>
            {!superAdmin && mode === 'scoped' && (
              <>
                <div className="flex flex-col gap-1 pl-6">
                  {(zones.data?.items ?? []).map((zone) => (
                    <label key={zone.id} className="flex items-center gap-2 text-sm text-ink">
                      <input
                        type="checkbox"
                        checked={zoneIds.includes(zone.id)}
                        onChange={() =>
                          setZoneIds((current) =>
                            current.includes(zone.id)
                              ? current.filter((id) => id !== zone.id)
                              : [...current, zone.id],
                          )
                        }
                      />
                      {zone.name}
                    </label>
                  ))}
                </div>
                <Field label={t('team.shops')}>
                  {(ids) => (
                    <textarea
                      id={ids.id}
                      className="min-h-16 w-full rounded-md border border-line px-3 py-2 text-sm"
                      value={shops}
                      onChange={(e) => setShops(e.target.value)}
                    />
                  )}
                </Field>
              </>
            )}
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" loading={invite.isPending} disabled={roles.length === 0}>
            {t('team.invite')}
          </Button>
        </form>
      </Panel>
      {link && (
        <Panel className="mb-4">
          <div className="flex flex-col gap-2 p-4">
            <p className="text-sm text-ink">{t('team.sent')}</p>
            <Field label={t('team.link')}>
              {(ids) => <Input id={ids.id} readOnly value={link} />}
            </Field>
          </div>
        </Panel>
      )}
      {resetNote && <p className="mb-3 text-sm text-ink">{resetNote}</p>}
      <Panel>
        <ul className="divide-y divide-line">
          {(team.data?.members ?? []).map((member) => (
            <li key={member.id} className="px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-ink">{member.name}</span>
                <span className="text-ink-muted">{member.roles.join(', ')}</span>
                {member.flaggedNoScope && <span className="text-danger">{t('team.noScope')}</span>}
                {member.status === 'suspended' ? (
                  <span className="text-ink-muted">{member.status}</span>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setDisableFor(member.id);
                      setDisabledName(undefined);
                      setDisableError(undefined);
                      setOpenOrders([]);
                      disable.mutate({ id: member.id, body: {} });
                    }}
                  >
                    {t('team.disable')}
                  </Button>
                )}
                <Button type="button" variant="outline" size="sm" onClick={() => openEdit(member)}>
                  {t('team.edit')}
                </Button>
                {(member.roles.includes('super_admin') || member.roles.includes('finance')) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={resetTotp.isPending}
                    onClick={() => resetTotp.mutate(member.id)}
                  >
                    {t('team.resetTotp')}
                  </Button>
                )}
              </div>
              {disabledName === member.name && (
                <p className="mt-2 text-sm text-ink">{t('team.disabled').replaceAll('{name}', member.name)}</p>
              )}
              {disableFor === member.id && disableError && (
                <p role="alert" className="mt-2 text-sm text-danger">
                  {disableError}
                </p>
              )}
              {disableFor === member.id && openOrders.length > 0 && (
                <div className="mt-3 flex flex-col gap-2">
                  <p className="text-sm text-ink">{t('team.openDeliveries')}</p>
                  <ul>
                    {openOrders.map((order) => (
                      <li key={order.id}>{order.number}</li>
                    ))}
                  </ul>
                  <label className="flex flex-col gap-1 text-sm text-ink">
                    {t('team.reassign')}
                    <select
                      aria-label={t('team.reassign')}
                      className="rounded-md border border-line px-2 py-1"
                      defaultValue=""
                      onChange={(event) => {
                        const reassignTo = event.target.value;
                        if (!reassignTo) return;
                        disable.mutate({ id: member.id, body: { reassignTo } });
                      }}
                    >
                      <option value="" />
                      {(team.data?.members ?? [])
                        .filter(
                          (candidate) =>
                            candidate.id !== member.id &&
                            candidate.status !== 'suspended' &&
                            candidate.roles.includes('delivery'),
                        )
                        .map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {candidate.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => disable.mutate({ id: member.id, body: { release: true } })}
                  >
                    {t('team.release')}
                  </Button>
                </div>
              )}
              {edit?.id === member.id && (
                <form
                  data-testid="member-edit"
                  className="mt-3 flex flex-col gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (edit.roles.length === 0) return;
                    saveMember.mutate();
                  }}
                >
                  <div className="flex flex-wrap gap-3">
                    {PLATFORM_ROLES.map((role) => (
                      <label key={role} className="flex items-center gap-2 text-sm text-ink">
                        <input
                          type="checkbox"
                          checked={edit.roles.includes(role)}
                          onChange={() =>
                            setEdit({
                              ...edit,
                              roles: edit.roles.includes(role)
                                ? edit.roles.filter((item) => item !== role)
                                : [...edit.roles, role],
                            })
                          }
                        />
                        {role}
                      </label>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-sm text-ink">
                    <input
                      type="radio"
                      name={`scope-${member.id}`}
                      checked={edit.roles.includes('super_admin') || edit.mode === 'all'}
                      onChange={() => setEdit({ ...edit, mode: 'all' })}
                    />
                    {t('team.all')}
                  </label>
                  <label className="flex items-center gap-2 text-sm text-ink">
                    <input
                      type="radio"
                      name={`scope-${member.id}`}
                      checked={!edit.roles.includes('super_admin') && edit.mode === 'scoped'}
                      onChange={() => setEdit({ ...edit, mode: 'scoped' })}
                    />
                    {t('team.scoped')}
                  </label>
                  {!edit.roles.includes('super_admin') && edit.mode === 'scoped' && (
                    <div className="flex flex-col gap-1 pl-6">
                      {(zones.data?.items ?? []).map((zone) => (
                        <label key={zone.id} className="flex items-center gap-2 text-sm text-ink">
                          <input
                            type="checkbox"
                            checked={edit.zoneIds.includes(zone.id)}
                            onChange={() =>
                              setEdit({
                                ...edit,
                                zoneIds: edit.zoneIds.includes(zone.id)
                                  ? edit.zoneIds.filter((id) => id !== zone.id)
                                  : [...edit.zoneIds, zone.id],
                              })
                            }
                          />
                          {zone.name}
                        </label>
                      ))}
                    </div>
                  )}
                  {editError && (
                    <p role="alert" className="text-sm text-danger">
                      {editError}
                    </p>
                  )}
                  <Button type="submit" size="sm" loading={saveMember.isPending}>
                    {t('team.save')}
                  </Button>
                </form>
              )}
            </li>
          ))}
          {(team.data?.invites ?? []).map((invite) => (
            <li key={invite.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
              <span className="font-medium text-ink">{invite.identifier}</span>
              <span className="text-ink-muted">{invite.roles.join(', ')}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => resend.mutate(invite.id)}>
                {t('team.resend')}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => cancel.mutate(invite.id)}>
                {t('team.cancel')}
              </Button>
            </li>
          ))}
        </ul>
      </Panel>
        </>
      )}
    </>
  );
}
