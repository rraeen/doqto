import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MockPharmacyAdmin } from '@/lib/api/pharmacy-admin-mock';
import { licenceState, reasonProblem } from '@/lib/pharmacy-admin-logic';
import { PharmacyAdminDetail, PharmacyAdminList } from './pharmacy-admin';

vi.mock('@/i18n/admin', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key,
}));
vi.mock('@/lib/admin-api', () => ({ authErrorKey: () => 'authError.generic' }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const UNIT = '0'.repeat(23) + '1';

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

afterEach(cleanup);

describe('licence state', () => {
  const now = new Date('2026-11-27T12:00:00+05:30');
  it('is expired after the last valid day, soon within 30 days, else ok', () => {
    expect(licenceState('2026-11-26', now)).toBe('expired');
    expect(licenceState('2026-11-27', now)).toBe('soon');
    expect(licenceState('2026-12-26', now)).toBe('soon');
    expect(licenceState('2026-12-28', now)).toBe('ok');
    expect(licenceState(null, now)).toBe('unknown');
    expect(licenceState('soon', now)).toBe('unknown');
  });
  it('a reason needs 5 characters after trimming', () => {
    expect(reasonProblem('  no ')).toBe('short');
    expect(reasonProblem('valid reason')).toBeNull();
  });
});

describe('admin pharmacy list', () => {
  it('shows each pharmacy with its licence and status', async () => {
    wrap(<PharmacyAdminList client={new MockPharmacyAdmin()} />);
    expect(await screen.findByText('Sharma Medical Store')).toBeTruthy();
    expect(screen.getByText('City Chemist')).toBeTruthy();
    expect(screen.getAllByText(/UP\/LKO\/20B\//).length).toBe(3);
  });

  it('filters by status', async () => {
    wrap(<PharmacyAdminList client={new MockPharmacyAdmin()} />);
    await screen.findByText('Sharma Medical Store');
    fireEvent.click(screen.getByRole('tab', { name: 'unitStatus.pending' }));
    await waitFor(() => expect(screen.queryByText('Sharma Medical Store')).toBeNull());
    expect(await screen.findByText('City Chemist')).toBeTruthy();
  });
});

describe('admin pharmacy detail', () => {
  it('shows the licence, pharmacist registration and GST for the reviewer, and warns about an expired licence', async () => {
    const client = new MockPharmacyAdmin();
    const city = (await client.list('pending')).items[0]!;
    wrap(<PharmacyAdminDetail unitId={city.unitId} client={client} now={new Date('2026-11-27')} />);
    expect(await screen.findByText('UP/LKO/20B/1002')).toBeTruthy();
    expect(screen.getByText('UPPC-5002')).toBeTruthy();
    expect(screen.getByText('09ABCDE1234F1Z5')).toBeTruthy();
    expect(screen.getByText('pharmacyAdmin.checkLicenceExpired')).toBeTruthy();
    expect(screen.getByText('pharmacyAdmin.checkNoDoc')).toBeTruthy();
  });

  it('needs a reason to hide a product, then hides it and can restore it', async () => {
    const client = new MockPharmacyAdmin();
    wrap(<PharmacyAdminDetail unitId={UNIT} client={client} />);
    const hideButton = await screen.findByRole('button', {
      name: /pharmacyAdmin\.hideLabel .*Paracetamol 500 1/,
    });
    fireEvent.click(hideButton);

    fireEvent.click(screen.getByRole('button', { name: 'pharmacyAdmin.confirmHide' }));
    expect(await screen.findByText('pharmacyAdmin.reasonShort')).toBeTruthy();
    expect((await client.products(UNIT, { hidden: true })).total).toBe(0);

    fireEvent.change(screen.getByLabelText('pharmacyAdmin.reasonLabel'), {
      target: { value: 'Not allowed to be sold online' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'pharmacyAdmin.confirmHide' }));
    expect(await screen.findByText('pharmacyAdmin.hidDone')).toBeTruthy();
    expect(
      await screen.findByText(/pharmacyAdmin\.hiddenReasonLine .*Not allowed to be sold online/),
    ).toBeTruthy();
    expect((await client.products(UNIT, { hidden: true })).total).toBe(1);

    fireEvent.click(
      await screen.findByRole('button', {
        name: /pharmacyAdmin\.restoreLabel .*Paracetamol 500 1/,
      }),
    );
    expect(await screen.findByText('pharmacyAdmin.restoredDone')).toBeTruthy();
    expect((await client.products(UNIT, { hidden: true })).total).toBe(0);
  });

  it('can list only the hidden products', async () => {
    const client = new MockPharmacyAdmin();
    await client.hide(UNIT, (await client.products(UNIT, {})).items[2]!.id, 'Listed by mistake');
    wrap(<PharmacyAdminDetail unitId={UNIT} client={client} />);
    await screen.findByText(/Paracetamol 500 1$/);
    fireEvent.click(screen.getByLabelText('pharmacyAdmin.onlyHidden'));
    await waitFor(() => expect(screen.queryByText(/Paracetamol 500 1$/)).toBeNull());
    expect(
      await screen.findByText(/pharmacyAdmin\.hiddenReasonLine .*Listed by mistake/),
    ).toBeTruthy();
  });
});

describe('pharmacy tables on a phone (AD-08)', () => {
  const box = () => document.querySelector('table')!.parentElement!.className;

  it('the list table scrolls inside its own box', async () => {
    wrap(<PharmacyAdminList client={new MockPharmacyAdmin()} />);
    await screen.findByText('Sharma Medical Store');
    expect(box()).toContain('overflow-x-auto');
  });

  it('so does the product table of one pharmacy', async () => {
    wrap(<PharmacyAdminDetail unitId={UNIT} client={new MockPharmacyAdmin()} />);
    await waitFor(() => expect(document.querySelector('table')).not.toBeNull());
    expect(box()).toContain('overflow-x-auto');
  });
});
