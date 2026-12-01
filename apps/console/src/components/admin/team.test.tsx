import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@doqto/api-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamManager } from './team';

const zoneId = 'a'.repeat(24);
const listTeam = vi.fn();
const inviteTeamMember = vi.fn();
const updateTeamMember = vi.fn();
const disableTeamMember = vi.fn();
const listZones = vi.fn();

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string) => key,
}));
vi.mock('@/lib/admin-api', () => ({
  teamKey: ['admin', 'team'],
  zonesKey: ['admin', 'zones'],
  listTeam: (...a: unknown[]) => listTeam(...a),
  inviteTeamMember: (...a: unknown[]) => inviteTeamMember(...a),
  resendTeamInvite: vi.fn(),
  cancelTeamInvite: vi.fn(),
  listZones: (...a: unknown[]) => listZones(...a),
  updateTeamMember: (...a: unknown[]) => updateTeamMember(...a),
  disableTeamMember: (...a: unknown[]) => disableTeamMember(...a),
  resetTeamTotp: vi.fn(),
  authErrorKey: () => 'authError.generic',
}));

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TeamManager />
    </QueryClientProvider>,
  );
}

describe('admin team (TM-02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listTeam.mockResolvedValue({ members: [], invites: [] });
    listZones.mockResolvedValue({
      items: [
        {
          id: zoneId,
          name: 'Central Lucknow',
          city: 'Lucknow',
          pincodes: ['226001'],
          active: true,
          shopCount: 1,
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
    });
    inviteTeamMember.mockResolvedValue({
      id: 'b'.repeat(24),
      expiresAt: '2026-12-06T00:00:00.000Z',
      roles: ['verifier'],
      acceptPath: '/join-team?token=once',
    });
  });

  it('sends an invite and shows the one-time link', async () => {
    renderIt();
    fireEvent.change(await screen.findByLabelText('team.identifier'), {
      target: { value: 'a@doqto.test' },
    });
    fireEvent.click(screen.getByLabelText('verifier'));
    fireEvent.click(screen.getByLabelText('team.scoped'));
    fireEvent.click(screen.getByLabelText('Central Lucknow'));
    fireEvent.click(screen.getByRole('button', { name: 'team.invite' }));
    await waitFor(() =>
      expect(inviteTeamMember).toHaveBeenCalledWith({
        identifier: 'a@doqto.test',
        roles: ['verifier'],
        scope: { mode: 'scoped', zoneIds: [zoneId], shopUnitIds: [] },
      }),
    );
    expect(await screen.findByText('team.sent')).toBeTruthy();
    expect(screen.getByText('team.link')).toBeTruthy();
    expect(screen.getByDisplayValue('/join-team?token=once')).toBeTruthy();
  });

  it('saves a role change and shows the last-super-admin refusal (TM-03)', async () => {
    const member = {
      id: 'c'.repeat(24),
      name: 'Boss',
      roles: ['super_admin'],
      scope: { mode: 'all', zoneIds: [], shopUnitIds: [] },
      flaggedNoScope: false,
    };
    listTeam.mockResolvedValue({ members: [member], invites: [] });
    updateTeamMember.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'last', { reason: 'LAST_SUPER_ADMIN' }),
    );
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'team.edit' }));
    const form = screen.getByTestId('member-edit');
    fireEvent.click(within(form).getByLabelText('super_admin'));
    fireEvent.click(within(form).getByLabelText('verifier'));
    fireEvent.click(within(form).getByLabelText('team.scoped'));
    fireEvent.click(within(form).getByLabelText('Central Lucknow'));
    fireEvent.click(within(form).getByRole('button', { name: 'team.save' }));
    await waitFor(() =>
      expect(updateTeamMember).toHaveBeenCalledWith(member.id, {
        roles: ['verifier'],
        scope: { mode: 'scoped', zoneIds: [zoneId], shopUnitIds: [] },
      }),
    );
    expect(await screen.findByText('team.lastSuperAdmin')).toBeTruthy();
  });
});

const all = { mode: 'all' as const, zoneIds: [] as string[], shopUnitIds: [] as string[] };

function person(
  id: string,
  name: string,
  roles: string[],
  status: 'active' | 'suspended' = 'active',
) {
  return { id, name, roles, scope: all, flaggedNoScope: false, status };
}

describe('admin team disable (TM-04)', () => {
  const rider = person('d'.repeat(24), 'Anita Rao', ['delivery']);
  const other = person('e'.repeat(24), 'Ravi', ['delivery']);
  const verifier = person('f'.repeat(24), 'Vera', ['verifier']);

  beforeEach(() => {
    vi.clearAllMocks();
    listZones.mockResolvedValue({ items: [] });
    listTeam.mockResolvedValue({ members: [rider, other, verifier], invites: [] });
    disableTeamMember.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'open', {
        reason: 'OPEN_DELIVERIES',
        orders: [{ id: '1'.repeat(24), number: 'PH-20261129-0001' }],
      }),
    );
  });

  async function openRider() {
    renderIt();
    const row = (await screen.findByText('Anita Rao')).closest('li');
    if (!row) throw new Error('row');
    fireEvent.click(within(row).getByRole('button', { name: 'team.disable' }));
    await waitFor(() => expect(disableTeamMember).toHaveBeenCalledWith(rider.id, {}));
    expect(await screen.findByText('team.openDeliveries')).toBeTruthy();
    expect(screen.getByText('PH-20261129-0001')).toBeTruthy();
  }

  it('returns open deliveries to the queue, then keeps the person (TM-04)', async () => {
    disableTeamMember
      .mockRejectedValueOnce(
        new ApiError(409, 'CONFLICT', 'open', {
          reason: 'OPEN_DELIVERIES',
          orders: [{ id: '1'.repeat(24), number: 'PH-20261129-0001' }],
        }),
      )
      .mockResolvedValueOnce({ ...rider, status: 'suspended' });
    await openRider();
    fireEvent.click(screen.getByRole('button', { name: 'team.release' }));
    await waitFor(() =>
      expect(disableTeamMember).toHaveBeenLastCalledWith(rider.id, { release: true }),
    );
    expect(await screen.findByText('team.disabled')).toBeTruthy();
    expect(screen.getByText('Anita Rao')).toBeTruthy();
  });

  it('re-assigns open deliveries to another delivery person (TM-04)', async () => {
    disableTeamMember
      .mockRejectedValueOnce(
        new ApiError(409, 'CONFLICT', 'open', {
          reason: 'OPEN_DELIVERIES',
          orders: [{ id: '1'.repeat(24), number: 'PH-20261129-0001' }],
        }),
      )
      .mockResolvedValueOnce({ ...rider, status: 'suspended' });
    await openRider();
    const select = screen.getByLabelText('team.reassign');
    expect(within(select).queryByRole('option', { name: 'Vera' })).toBeNull();
    expect(within(select).queryByRole('option', { name: 'Anita Rao' })).toBeNull();
    fireEvent.change(select, { target: { value: other.id } });
    await waitFor(() =>
      expect(disableTeamMember).toHaveBeenLastCalledWith(rider.id, { reassignTo: other.id }),
    );
  });

  it('shows the last-super-admin refusal (TM-04)', async () => {
    const boss = person('c'.repeat(24), 'Boss', ['super_admin']);
    listTeam.mockResolvedValue({ members: [boss], invites: [] });
    disableTeamMember.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'last', { reason: 'LAST_SUPER_ADMIN' }),
    );
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'team.disable' }));
    expect(await screen.findByText('team.lastSuperAdmin')).toBeTruthy();
  });

  it('shows a suspended person with no disable control (TM-04)', async () => {
    const former = person('a'.repeat(24), 'Former', ['delivery'], 'suspended');
    listTeam.mockResolvedValue({ members: [former], invites: [] });
    renderIt();
    const row = (await screen.findByText('Former')).closest('li');
    if (!row) throw new Error('row');
    expect(within(row).queryByRole('button', { name: 'team.disable' })).toBeNull();
    expect(within(row).getByText('suspended')).toBeTruthy();
  });
});

describe('admin team matrix (TM-05)', () => {
  const finance = {
    ...person('e'.repeat(24), 'Fiona', ['finance']),
    lastLoginAt: '2026-11-29T08:00:00.000Z',
  };
  const never = {
    ...person('f'.repeat(24), 'Ned', ['analyst']),
    lastLoginAt: null,
    scope: { mode: 'scoped' as const, zoneIds: [zoneId], shopUnitIds: [] as string[] },
  };
  const former = { ...person('a'.repeat(24), 'Former', ['finance'], 'suspended'), lastLoginAt: null };

  beforeEach(() => {
    vi.clearAllMocks();
    listZones.mockResolvedValue({
      items: [
        {
          id: zoneId,
          name: 'Central Lucknow',
          city: 'Lucknow',
          pincodes: ['226001'],
          active: true,
          shopCount: 1,
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
    });
    listTeam.mockImplementation(async (query?: { permission?: string }) => {
      if (query?.permission === 'payments.read') return { members: [finance], invites: [] };
      return { members: [finance, never, former], invites: [] };
    });
  });

  it('shows who holds a permission and when they last signed in (TM-05)', async () => {
    renderIt();
    fireEvent.click(await screen.findByRole('tab', { name: 'team.matrix' }));
    expect(await screen.findByText('Ned')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'team.disable' })).toBeNull();
    expect(screen.queryByText('Former')).toBeNull();
    expect(screen.getByText('team.never')).toBeTruthy();
    expect(screen.getByText('team.allAreas')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('team.filterPermission'), {
      target: { value: 'payments.read' },
    });
    await waitFor(() => expect(listTeam).toHaveBeenCalledWith({ permission: 'payments.read' }));
    expect(await screen.findByText('Fiona')).toBeTruthy();
    expect(screen.getByText('team.lastSignIn')).toBeTruthy();
    expect(screen.getByText('2026-11-29T08:00:00.000Z')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Ned')).toBeNull());
  });
});