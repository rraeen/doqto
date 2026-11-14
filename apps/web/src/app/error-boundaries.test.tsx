import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import ErrorPage from './error';
import GlobalError from './global-error';
import PatientError from './(patient)/error';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

describe('the error boundaries', () => {
  it('the app-wide one says something went wrong and resets on Try again', () => {
    const reset = vi.fn();
    renderWithProviders(<ErrorPage error={new Error('boom')} reset={reset} />);
    expect(screen.getByText('Something went wrong. Please try again.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('the patient one keeps the retry and speaks Hindi in Hindi', () => {
    const reset = vi.fn();
    renderWithProviders(<PatientError error={new Error('boom')} reset={reset} />, { locale: 'hi' });
    expect(screen.getByRole('alert').textContent).toContain('कुछ गड़बड़');
    fireEvent.click(screen.getByRole('button', { name: 'फिर से कोशिश करें' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('the patient one names a lost connection as such', () => {
    renderWithProviders(
      <PatientError error={new TypeError('Failed to fetch')} reset={() => undefined} />,
    );
    expect(screen.getByRole('alert').textContent).toContain('offline');
  });

  it('the last-resort page works with no app around it, in both languages', () => {
    const reset = vi.fn();
    // It renders its own <html>; mount it inside a fragment-friendly container.
    const { container } = renderWithProviders(
      <GlobalError error={new Error('boom')} reset={reset} />,
    );
    expect(container.ownerDocument.body.textContent).toContain('Something went wrong');
    expect(container.ownerDocument.body.textContent).toContain('कुछ गड़बड़ हो गई');
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
