import { Skeleton } from '@/components/ui/skeleton';

/**
 * Shown while any patient page loads. It sits inside the patient layout, so the header and the
 * bottom navigation stay in place and the person is never left with a blank screen.
 */
export default function Loading() {
  return (
    <main
      className="mx-auto w-full max-w-3xl space-y-5 px-4 pb-32 pt-6 sm:px-6"
      aria-busy
      aria-live="polite"
    >
      <Skeleton className="h-9 w-1/2" />
      <Skeleton className="h-32 w-full rounded-3xl" />
      <Skeleton className="h-32 w-full rounded-3xl" />
      <Skeleton className="h-24 w-full rounded-3xl" />
    </main>
  );
}
