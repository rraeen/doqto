'use client';

import type { CreatePharmacyAddressRequest, UpdatePharmacyAddressRequest } from '@doqto/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { pharmacyApi } from './api/lazy';
import { env } from './env';

/**
 * The patient's saved delivery addresses (PH-42), for the address book and the checkout picker.
 * Inert while `PHARMACY_ENABLED` is off.
 */

export const myAddressesKey = ['pharmacy', 'addresses'] as const;

const enabledFlag = () => env.pharmacyEnabled;

/** The saved addresses, default first. Pass `enabled` as "signed in". */
export function useMyAddresses(enabled: boolean) {
  return useQuery({
    queryKey: myAddressesKey,
    queryFn: ({ signal }) => pharmacyApi.listMyAddresses(signal),
    enabled: enabledFlag() && enabled,
    staleTime: 30_000,
  });
}

function assertEnabled() {
  if (!enabledFlag()) throw new Error('Pharmacy is not enabled');
}

// The default can move when an address is added, changed or deleted, so every change re-reads the list.
function useRefreshAddresses() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: myAddressesKey });
}

export function useCreateAddress() {
  const refresh = useRefreshAddresses();
  return useMutation({
    mutationFn: async (body: CreatePharmacyAddressRequest) => {
      assertEnabled();
      return pharmacyApi.createMyAddress(body);
    },
    onSuccess: refresh,
  });
}

export function useUpdateAddress() {
  const refresh = useRefreshAddresses();
  return useMutation({
    mutationFn: async (v: { id: string; body: UpdatePharmacyAddressRequest }) => {
      assertEnabled();
      return pharmacyApi.updateMyAddress(v.id, v.body);
    },
    onSuccess: refresh,
  });
}

export function useDeleteAddress() {
  const refresh = useRefreshAddresses();
  return useMutation({
    mutationFn: async (id: string) => {
      assertEnabled();
      return pharmacyApi.deleteMyAddress(id);
    },
    onSuccess: refresh,
  });
}
