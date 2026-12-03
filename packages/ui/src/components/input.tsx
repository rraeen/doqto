import type { AriaAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
import { useId } from 'react';
import { cn } from '../cn';

export const inputClass =
  'neu-inset h-tap w-full rounded-2xl border-0 px-4 text-base text-ink placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-brand-600/50 disabled:opacity-60 aria-[invalid=true]:ring-2 aria-[invalid=true]:ring-danger/50';

/** `invalid` is not a DOM attribute. Only a real error is written, as `aria-invalid`. */
function ariaInvalid(
  invalid: boolean | undefined,
  aria: AriaAttributes['aria-invalid'],
): true | 'grammar' | 'spelling' | undefined {
  if (invalid || aria === true || aria === 'true') return true;
  if (aria === 'grammar' || aria === 'spelling') return aria;
  return undefined;
}

type InvalidProp = { invalid?: boolean };

export function Input({
  className,
  invalid,
  'aria-invalid': aria,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & InvalidProp) {
  return (
    <input
      className={cn(inputClass, className)}
      aria-invalid={ariaInvalid(invalid, aria)}
      {...props}
    />
  );
}

interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: (ids: { id: string; describedBy?: string; invalid?: true }) => ReactNode;
  className?: string;
}

/** Label, control, hint and error wired together for screen readers. */
export function Field({ label, hint, error, children, className }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      {children({ id, describedBy, ...(error ? { invalid: true as const } : {}) })}
      {hint && !error && (
        <p id={hintId} className="text-xs text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function Textarea({
  className,
  invalid,
  'aria-invalid': aria,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & InvalidProp) {
  return (
    <textarea
      className={cn(inputClass, 'h-auto min-h-24 py-2 leading-relaxed', className)}
      aria-invalid={ariaInvalid(invalid, aria)}
      {...props}
    />
  );
}
