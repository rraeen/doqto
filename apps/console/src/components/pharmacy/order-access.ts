'use client';

import { useQuery } from '@tanstack/react-query';
import { getMe, meKey } from '@/lib/auth';
import { rightsOf, type OrderRights } from '@/lib/api/pharmacy-orders-logic';

/**
 * The approved pharmacy of the signed-in account and what this person may do with its orders:
 * the owner may do everything; staff only what their role gave them.
 */
export function usePharmacyOrderAccess(): {
  unitId: string | undefined;
  loading: boolean;
  rights: OrderRights;
} {
  const me = useQuery({ queryKey: meKey, queryFn: getMe, retry: false });
  const ws = me.data?.workspaces.find((w) => w.kind === 'pharmacy' && w.status === 'verified');
  return {
    unitId: ws?.id,
    loading: me.isPending,
    rights: ws
      ? rightsOf({ role: ws.role, permissions: ws.permissions })
      : { orders: false, dispatch: false },
  };
}
