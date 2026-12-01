import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@doqto/api-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JoinTeamCard } from './join-team-card';

const replace = vi.fn();
const previewTeamInvite = vi.fn();
const acceptTeamInvite = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => ({ get: () => 'once-token' }),
}));
vi.mock('@/components/shell/language-switch', () => ({ LanguageSwitch: () => null }));
vi.mock('@/i18n/provider', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key,
}));
vi.mock('@/lib/admin-api', () => ({
  previewTeamInvite: (...a: unknown[]) => previewTeamInvite(...a),
  acceptTeamInvite: (...a: unknown[]) => acceptTeamInvite(...a),
}));

describe('join team (TM-02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    previewTeamInvite.mockResolvedValue({
      roles: ['verifier', 'support'],
      expiresAt: '2026-12-06T00:00:00.000Z',
    });
    acceptTeamInvite.mockResolvedValue({ id: 'a'.repeat(24) });
  });

  it('shows the invited roles and posts the chosen password', async () => {
    render(<JoinTeamCard />);
    expect(await screen.findByText(/teamJoin.roles/)).toBeTruthy();
    expect(screen.getByText(/verifier/)).toBeTruthy();
    expect(screen.getByText(/support/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('teamJoin.name'), { target: { value: 'Anita Rao' } });
    fireEvent.change(screen.getByLabelText('teamJoin.password'), {
      target: { value: 'Correcthorse1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'teamJoin.submit' }));
    await waitFor(() =>
      expect(acceptTeamInvite).toHaveBeenCalledWith({
        token: 'once-token',
        name: 'Anita Rao',
        password: 'Correcthorse1',
      }),
    );
    expect(replace).toHaveBeenCalledWith('/login');
  });

  it('does not call a network failure an already-used invite', async () => {
    previewTeamInvite.mockRejectedValue(new Error('offline'));
    render(<JoinTeamCard />);
    expect(await screen.findByText('common.somethingWrong')).toBeTruthy();
    expect(screen.queryByText('teamJoin.used')).toBeNull();
  });

  it('shows an expired invite with no password field', async () => {
    previewTeamInvite.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'expired', { reason: 'INVITE_EXPIRED' }),
    );
    render(<JoinTeamCard />);
    expect(await screen.findByText('teamJoin.expired')).toBeTruthy();
    expect(screen.queryByLabelText('teamJoin.password')).toBeNull();
  });
});
