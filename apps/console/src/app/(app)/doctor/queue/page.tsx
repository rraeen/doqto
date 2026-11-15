import { Suspense } from 'react';
import { QueueScreen } from '@/components/doctor/queue-screen';

export default function Page() {
  // useSearchParams (the place picker) needs a Suspense boundary in a statically rendered page.
  return (
    <Suspense>
      <QueueScreen />
    </Suspense>
  );
}
