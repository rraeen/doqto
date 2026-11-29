import { MY_ADDRESSES_MAX, type CreatePharmacyAddressRequest } from '@doqto/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '@/lib/api/pharmacy';
import { requestOtp, verifyOtp } from '@/lib/api/auth';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { resetAddressMock } from '@/mocks/handlers-addresses';
import { renderWithProviders } from '@/test/render';
import { AddressBookPage } from './address-book-page';
import { AddressPicker } from './address-picker';

vi.setConfig({ testTimeout: 20_000 });
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/env', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/env')>();
  return { ...original, env: { ...original.env, pharmacyEnabled: true } };
});

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  resetMockDb();
  resetAddressMock();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function signIn() {
  await requestOtp('+919876543210');
  await verifyOtp({ phone: '+919876543210', code: '123456' });
}

const body = (label: string): CreatePharmacyAddressRequest => ({
  label,
  name: 'Asha Verma',
  phone: '+919876543210',
  line1: '12 MG Road',
  line2: null,
  city: 'Bareilly',
  state: 'Uttar Pradesh',
  pincode: '243001',
  isDefault: false,
});

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

function fillForm(label = 'Home') {
  type(/^Label/, label);
  type('Receiver name', 'Asha Verma');
  fireEvent.change(screen.getByPlaceholderText('98765 43210'), { target: { value: '9876543210' } });
  type('PIN code', '243001');
  type('House, street and area', '12 MG Road');
  type('City', 'Bareilly');
  type('State', 'Uttar Pradesh');
}

describe('address book page', () => {
  it('asks a signed-out visitor to sign in', async () => {
    renderWithProviders(<AddressBookPage />);
    expect(await screen.findByText('Sign in to manage your addresses.')).toBeTruthy();
  });

  it('shows the empty state, then saves the first address as the default', async () => {
    await signIn();
    renderWithProviders(<AddressBookPage />);
    expect(await screen.findByText('No saved addresses yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add address' }));
    // The first address is always the default: the box is ticked and cannot be changed.
    const box = screen.getByLabelText('Use as my default address') as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(true);
    fillForm();
    fireEvent.click(screen.getByRole('button', { name: 'Save address' }));
    expect(await screen.findByText('12 MG Road')).toBeTruthy();
    expect(screen.getByText('Default')).toBeTruthy();
    expect(screen.getByText('+91 98765 43210')).toBeTruthy();
  });

  it('shows a message under each bad field and does not call the API', async () => {
    await signIn();
    renderWithProviders(<AddressBookPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add address' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save address' }));
    expect(
      await screen.findByText('Enter a 6-digit PIN code that does not start with 0.'),
    ).toBeTruthy();
    expect(screen.getByText('Enter a 10-digit mobile number.')).toBeTruthy();
    expect(screen.getByText('Enter a short label, for example Home.')).toBeTruthy();
    expect((await api.listMyAddresses()).items).toHaveLength(0);
    type('PIN code', '026001');
    fireEvent.click(screen.getByRole('button', { name: 'Save address' }));
    expect(
      await screen.findByText('Enter a 6-digit PIN code that does not start with 0.'),
    ).toBeTruthy();
  });

  it('edits an address', async () => {
    await signIn();
    await api.createMyAddress(body('Home'));
    renderWithProviders(<AddressBookPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Home' }));
    type('City', 'Delhi');
    fireEvent.click(screen.getByRole('button', { name: 'Save address' }));
    expect(await screen.findByText(/Delhi, Uttar Pradesh 243001/)).toBeTruthy();
  });

  it('sets another address as the default', async () => {
    await signIn();
    await api.createMyAddress(body('Home'));
    await api.createMyAddress(body('Work'));
    renderWithProviders(<AddressBookPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Make Work the default address' }));
    await waitFor(async () => {
      const items = (await api.listMyAddresses()).items;
      expect(items.find((a) => a.isDefault)?.label).toBe('Work');
    });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Make Work the default address' })).toBeNull(),
    );
    expect(screen.getByRole('button', { name: 'Make Home the default address' })).toBeTruthy();
  });

  it('asks before deleting, and the default moves to another address', async () => {
    await signIn();
    await api.createMyAddress(body('Home'));
    await api.createMyAddress(body('Work'));
    renderWithProviders(<AddressBookPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Home' }));
    expect(await screen.findByText('Delete this address?')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Keep' }).at(-1)!);
    await waitFor(() => expect(screen.queryByText('Delete this address?')).toBeNull());
    expect((await api.listMyAddresses()).items).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Delete Home' }));
    await screen.findByText('Delete this address?');
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' }).at(-1)!);
    await waitFor(async () => expect((await api.listMyAddresses()).items).toHaveLength(1));
    expect((await api.listMyAddresses()).items[0]).toMatchObject({
      label: 'Work',
      isDefault: true,
    });
  });

  it('stops adding at the limit and says why', async () => {
    await signIn();
    for (let i = 0; i < MY_ADDRESSES_MAX; i++) await api.createMyAddress(body(`Place ${i}`));
    renderWithProviders(<AddressBookPage />);
    await screen.findByText(/You have saved the most addresses allowed \(10\)/);
    expect(
      (screen.getByRole('button', { name: 'Add address' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('address picker', () => {
  function Harness({ onPick }: { onPick: (id: string | null) => void }) {
    const [value, setValue] = useState<string | null>(null);
    return (
      <AddressPicker
        value={value}
        onChange={(id) => {
          setValue(id);
          onPick(id);
        }}
      />
    );
  }

  it('preselects the default address and reports it', async () => {
    await signIn();
    await api.createMyAddress(body('Home'));
    const work = await api.createMyAddress(body('Work'));
    await api.updateMyAddress(work.id, { isDefault: true });
    const onPick = vi.fn();
    renderWithProviders(<Harness onPick={onPick} />);
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(work.id));
    const radios = (await screen.findAllByRole('radio')) as HTMLInputElement[];
    expect(radios.find((r) => r.checked)?.closest('label')?.textContent).toContain('Work');
  });

  it('lets the patient pick another address', async () => {
    await signIn();
    const home = await api.createMyAddress(body('Home'));
    await api.createMyAddress(body('Work'));
    const onPick = vi.fn();
    renderWithProviders(<Harness onPick={onPick} />);
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(home.id));
    const work = (await screen.findAllByRole('radio')).find((r) =>
      r.closest('label')?.textContent?.includes('Work'),
    )!;
    fireEvent.click(work);
    await waitFor(() => expect((work as HTMLInputElement).checked).toBe(true));
    expect(onPick).toHaveBeenLastCalledWith(expect.not.stringMatching(home.id));
  });

  it('adds an address inline and selects it', async () => {
    await signIn();
    const home = await api.createMyAddress(body('Home'));
    const onPick = vi.fn();
    renderWithProviders(<Harness onPick={onPick} />);
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(home.id));
    fireEvent.click(await screen.findByRole('button', { name: 'Add a new address' }));
    fillForm('Office');
    fireEvent.click(screen.getByRole('button', { name: 'Save address' }));
    await waitFor(async () => {
      const office = (await api.listMyAddresses()).items.find((a) => a.label === 'Office');
      expect(office).toBeTruthy();
      expect(onPick).toHaveBeenLastCalledWith(office!.id);
    });
    const checked = (await screen.findAllByRole('radio')).find(
      (r) => (r as HTMLInputElement).checked,
    )!;
    expect(within(checked.closest('label')!).getByText('Office')).toBeTruthy();
  });

  it('with no addresses asks for one and reports none', async () => {
    await signIn();
    const onPick = vi.fn();
    renderWithProviders(<Harness onPick={onPick} />);
    expect(await screen.findByText('Add an address to continue.')).toBeTruthy();
    expect(onPick).not.toHaveBeenCalledWith(expect.stringMatching(/./));
  });

  it('moves off an address that was deleted', async () => {
    await signIn();
    const home = await api.createMyAddress(body('Home'));
    const work = await api.createMyAddress(body('Work'));
    const onPick = vi.fn();
    const { client } = renderWithProviders(<Harness onPick={onPick} />);
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(home.id));
    await api.deleteMyAddress(home.id);
    // Re-reading the list (as checkout does when the tab regains focus) moves the choice to the new default.
    await client.invalidateQueries({ queryKey: ['pharmacy', 'addresses'] });
    await waitFor(() => expect(onPick).toHaveBeenLastCalledWith(work.id));
  });
});
