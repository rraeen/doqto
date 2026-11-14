'use client';

import { LoadError } from '@/components/ui/load-error';

/**
 * A patient page that crashed. It sits inside the patient layout, so the header and the bottom
 * navigation stay and the person can try again or go elsewhere.
 */
export default function PatientError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto w-full max-w-md px-4 pb-32 pt-16">
      <LoadError error={error} onRetry={reset} />
    </main>
  );
}
