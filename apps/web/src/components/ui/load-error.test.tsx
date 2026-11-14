import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/errors';
import { renderWithProviders } from '@/test/render';
import { LoadError } from './load-error';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

describe('LoadError', () => {
  it('says Doqto cannot be reached when the network is down, and retries', () => {
    const onRetry = vi.fn();
    renderWithProviders(<LoadError error={new TypeError('Failed to fetch')} onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toContain('You seem to be offline');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('says something went wrong for a server error, and never asks to sign in', () => {
    renderWithProviders(
      <LoadError error={new ApiError(500, 'INTERNAL', 'boom', {})} onRetry={() => undefined} />,
    );
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong');
    expect(screen.queryByText(/sign in/i)).toBeNull();
  });

  it('speaks Hindi when the language is Hindi', () => {
    renderWithProviders(<LoadError error={new TypeError('x')} onRetry={() => undefined} />, {
      locale: 'hi',
    });
    expect(screen.getByRole('alert').textContent).toContain('ऑफ़लाइन');
    expect(screen.getByRole('button', { name: 'फिर से कोशिश करें' })).toBeTruthy();
  });
});
