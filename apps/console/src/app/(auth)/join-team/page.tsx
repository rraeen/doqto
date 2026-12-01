import { Suspense } from 'react';
import { JoinTeamCard } from '@/components/auth/join-team-card';

export default function Page() {
  return (
    <Suspense>
      <JoinTeamCard />
    </Suspense>
  );
}
