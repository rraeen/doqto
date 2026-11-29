'use client';

import { useQuery } from '@tanstack/react-query';
import { ServicesSettings } from '@/components/home/services-settings';
import { getMe, meKey } from '@/lib/auth';

/** "Your services" belongs to the owner: a manager who may edit the shop settings does not see it. */
export function ShopOwnerServices() {
  const me = useQuery({ queryKey: meKey, queryFn: getMe, retry: false });
  const owner = me.data?.workspaces.some((w) => w.kind === 'pharmacy' && w.role === 'owner');
  return owner ? <ServicesSettings /> : null;
}
