import { MY_ADDRESSES_MAX, type CreatePharmacyAddressRequest } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMockDb } from '@/mocks/db';
import { handlers } from '@/mocks/handlers';
import { resetAddressMock } from '@/mocks/handlers-addresses';
import { env } from '@/lib/env';
import { requestOtp, verifyOtp } from './api/auth';
import { ApiError } from './api/errors';
import * as api from './api/pharmacy';
import { useCreateAddress, useDeleteAddress, useMyAddresses, useUpdateAddress } from './addresses';

vi.mock('@/lib/env', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/env')>();
  return { ...original, env: { ...original.env, pharmacyEnabled: true } };
});

const flag = env as { pharmacyEnabled: boolean };
const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  flag.pharmacyEnabled = true;
  resetMockDb();
  resetAddressMock();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function signIn(phone = '+919876543210') {
  await requestOtp(phone);
  await verifyOtp({ phone, code: '123456' });
}

const body = (label: string, patch: Partial<CreatePharmacyAddressRequest> = {}) =>
  ({
    label,
    name: 'Asha Verma',
    phone: '+919876543210',
    line1: '12 MG Road',
    city: 'Bareilly',
    state: 'Uttar Pradesh',
    pincode: '243001',
    isDefault: false,
    ...patch,
  }) as CreatePharmacyAddressRequest;

const errorOf = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ApiError);
  return e as ApiError;
};

describe('address book mock rules', () => {
  it('needs sign-in', async () => {
    expect((await errorOf(api.listMyAddresses())).code).toBe('UNAUTHENTICATED');
  });
  it('makes the first address the default whatever isDefault says', async () => {
    await signIn();
    const first = await api.createMyAddress(body('Home', { isDefault: false }));
    expect(first.isDefault).toBe(true);
    const second = await api.createMyAddress(body('Work'));
    expect(second.isDefault).toBe(false);
  });
  it('lists the default first, then newest first', async () => {
    await signIn();
    await api.createMyAddress(body('Home'));
    await new Promise((r) => setTimeout(r, 5));
    await api.createMyAddress(body('Work'));
    await new Promise((r) => setTimeout(r, 5));
    await api.createMyAddress(body('Mother'));
    expect((await api.listMyAddresses()).items.map((a) => a.label)).toEqual([
      'Home',
      'Mother',
      'Work',
    ]);
  });
  it('making another address the default clears the old one, and there is always exactly one', async () => {
    await signIn();
    await api.createMyAddress(body('Home'));
    const work = await api.createMyAddress(body('Work'));
    await api.updateMyAddress(work.id, { isDefault: true });
    const items = (await api.listMyAddresses()).items;
    expect(items.filter((a) => a.isDefault).map((a) => a.label)).toEqual(['Work']);
    await api.createMyAddress(body('Third', { isDefault: true }));
    expect((await api.listMyAddresses()).items.filter((a) => a.isDefault)).toHaveLength(1);
  });
  it('refuses turning the current default off directly', async () => {
    await signIn();
    const home = await api.createMyAddress(body('Home'));
    const err = await errorOf(api.updateMyAddress(home.id, { isDefault: false }));
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(err.details.issues).toEqual([expect.objectContaining({ path: 'isDefault' })]);
  });
  it('edits fields, and refuses a bad PIN code', async () => {
    await signIn();
    const home = await api.createMyAddress(body('Home'));
    const edited = await api.updateMyAddress(home.id, { city: 'Delhi', pincode: '110001' });
    expect(edited).toMatchObject({ city: 'Delhi', pincode: '110001' });
    expect((await errorOf(api.updateMyAddress(home.id, { pincode: '026001' }))).code).toBe(
      'VALIDATION_FAILED',
    );
    expect((await errorOf(api.createMyAddress(body('Bad', { pincode: '12345' })))).code).toBe(
      'VALIDATION_FAILED',
    );
  });
  it('deleting the default promotes the newest other address; deleting the last leaves none', async () => {
    await signIn();
    const home = await api.createMyAddress(body('Home'));
    await new Promise((r) => setTimeout(r, 5));
    await api.createMyAddress(body('Work'));
    await new Promise((r) => setTimeout(r, 5));
    await api.createMyAddress(body('Mother'));
    await api.deleteMyAddress(home.id);
    const items = (await api.listMyAddresses()).items;
    expect(items.find((a) => a.isDefault)?.label).toBe('Mother');
    for (const a of items) await api.deleteMyAddress(a.id);
    expect((await api.listMyAddresses()).items).toEqual([]);
    expect((await errorOf(api.deleteMyAddress(home.id))).code).toBe('NOT_FOUND');
  });
  it('refuses an 11th address with a conflict', async () => {
    await signIn();
    for (let i = 0; i < MY_ADDRESSES_MAX; i++) await api.createMyAddress(body(`Place ${i}`));
    const err = await errorOf(api.createMyAddress(body('One too many')));
    expect(err.code).toBe('CONFLICT');
    expect((await api.listMyAddresses()).items).toHaveLength(MY_ADDRESSES_MAX);
  });
  it('keeps each patient to their own addresses', async () => {
    await signIn('+919876543210');
    const mine = await api.createMyAddress(body('Home'));
    resetMockDb();
    await signIn('+919123456780');
    expect((await api.listMyAddresses()).items).toEqual([]);
    expect((await errorOf(api.updateMyAddress(mine.id, { city: 'X1' }))).code).toBe('NOT_FOUND');
  });
  it('is kept in localStorage so a reload does not lose it', async () => {
    await signIn();
    await api.createMyAddress(body('Home'));
    expect(JSON.parse(localStorage.getItem('doqto_mock_pharmacy_addresses') ?? '[]')).toHaveLength(
      1,
    );
  });
  it('answers like a missing route when the pharmacy flag is off', async () => {
    flag.pharmacyEnabled = false;
    await signIn();
    expect((await errorOf(api.listMyAddresses())).code).toBe('NOT_FOUND');
  });
});

describe('address hooks', () => {
  const wrapper = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
  };

  it('create, update and delete refresh the list', async () => {
    await signIn();
    const { result } = renderHook(
      () => ({
        list: useMyAddresses(true),
        create: useCreateAddress(),
        update: useUpdateAddress(),
        remove: useDeleteAddress(),
      }),
      { wrapper: wrapper() },
    );
    await waitFor(() => expect(result.current.list.data?.items).toEqual([]));
    let first = '';
    await act(async () => {
      first = (await result.current.create.mutateAsync(body('Home'))).id;
    });
    await waitFor(() => expect(result.current.list.data?.items).toHaveLength(1));
    await act(async () => {
      await result.current.create.mutateAsync(body('Work'));
    });
    await waitFor(() => expect(result.current.list.data?.items).toHaveLength(2));
    await act(async () => {
      await result.current.update.mutateAsync({ id: first, body: { label: 'House' } });
    });
    await waitFor(() => expect(result.current.list.data?.items[0]?.label).toBe('House'));
    await act(async () => {
      await result.current.remove.mutateAsync(first);
    });
    await waitFor(() => expect(result.current.list.data?.items).toHaveLength(1));
    expect(result.current.list.data?.items[0]).toMatchObject({ label: 'Work', isDefault: true });
  });

  it('does nothing while the flag is off', async () => {
    flag.pharmacyEnabled = false;
    const { result } = renderHook(
      () => ({ list: useMyAddresses(true), create: useCreateAddress() }),
      { wrapper: wrapper() },
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(result.current.list.fetchStatus).toBe('idle');
    await act(async () => {
      await result.current.create.mutateAsync(body('Home')).catch(() => {});
    });
    await waitFor(() =>
      expect(result.current.create.error?.message).toBe('Pharmacy is not enabled'),
    );
  });
});
