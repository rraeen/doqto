import { Suspense } from 'react';
import { ScheduleEditor } from '@/components/doctor/schedule-editor';

export default function Page() {
  // useSearchParams (the place picker) needs a Suspense boundary in a statically rendered page.
  return (
    <Suspense>
      <ScheduleEditor />
    </Suspense>
  );
}
