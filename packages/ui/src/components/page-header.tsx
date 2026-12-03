import type { ReactNode } from 'react';
import { cn } from '../cn';

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Small line above the title, such as the section or a breadcrumb. */
  eyebrow?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mb-6 flex flex-wrap items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            {eyebrow}
          </p>
        )}
        <h1 className="text-2xl font-bold text-ink">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-ink-muted">{description}</p>}
      </div>
      {actions && (
        // A long button label wraps on a phone instead of pushing the page sideways.
        <div className="flex max-w-full flex-wrap items-center gap-2 max-sm:[&>*]:h-auto max-sm:[&>*]:min-h-tap max-sm:[&>*]:whitespace-normal max-sm:[&>*]:py-1.5">
          {actions}
        </div>
      )}
    </div>
  );
}
