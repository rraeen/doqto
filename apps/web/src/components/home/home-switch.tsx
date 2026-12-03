'use client';

import type { ReactNode } from 'react';
import { AccountChip } from '@/components/shell/account-chip';
import { NotificationsBell } from '@/components/shell/notifications-bell';
import { AppFooter } from '@/components/shell/app-footer';
import { AppHeader } from '@/components/shell/app-header';
import { PatientNav, PatientTopNav } from '@/components/shell/navs';
import { Skeleton } from '@/components/ui/skeleton';
import { useMe } from '@/lib/session';
import { HomeDashboard } from './home-dashboard';
import { MobilePatientHeader } from '@/components/shell/mobile-patient-header';

/**
 * `/` is the public landing page for everyone, rendered on the server so search engines see it.
 * Once `/me` says the visitor is signed in, the dashboard takes over.
 */
function SignedInHome() {
  return (
    <>
      <MobilePatientHeader />
      <AppHeader
        className="hidden md:block"
        center={<PatientTopNav />}
        right={
          <>
            <NotificationsBell />
            <AccountChip />
          </>
        }
      />
      <HomeDashboard />
      <AppFooter />
      <PatientNav />
    </>
  );
}

export function HomeSwitch({ landing }: { landing: ReactNode }) {
  const me = useMe();
  if (me.isPending) {
    // Checking the session: a skeleton, never an empty screen.
    return (
      <div
        className="mx-auto min-h-dvh w-full max-w-6xl space-y-5 px-4 pt-24 sm:px-6"
        aria-busy
        aria-live="polite"
      >
        <Skeleton className="h-12 w-2/3" />
        <Skeleton className="h-14 w-full max-w-2xl rounded-full" />
        <Skeleton className="h-56 w-full rounded-[28px]" />
      </div>
    );
  }
  if (!me.data) return landing;
  return <SignedInHome />;
}
