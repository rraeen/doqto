/** The Doqto mark and name. `markOnly` drops the word, for places that print a product name next to it. */
export function Logo({ markOnly = false }: { markOnly?: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-xl font-bold tracking-tight text-ink">
      <svg viewBox="0 0 32 32" className="size-8 text-brand-600 drop-shadow-sm" aria-hidden>
        <circle cx="16" cy="16" r="16" fill="currentColor" />
        <path
          d="M7 16h4l3-7 4 14 3-7h4"
          fill="none"
          stroke="#fff"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {!markOnly && 'Doqto'}
    </span>
  );
}
