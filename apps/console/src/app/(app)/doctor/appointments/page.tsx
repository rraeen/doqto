import { Suspense } from 'react';
import { AppointmentsScreen } from '@/components/doctor/appointments-screen';

export default function Page() {
  // useSearchParams (the place picker) needs a Suspense boundary in a statically rendered page.
  return (
    <Suspense>
      <AppointmentsScreen />
    </Suspense>
  );
}
