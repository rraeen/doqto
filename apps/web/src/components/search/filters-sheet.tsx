'use client';

import { SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Sheet } from '@/components/ui/sheet';
import { useT } from '@/i18n/provider';
import { formatRupees } from '@/lib/money';
import {
  activeFilterCount,
  EXPERIENCE_STEPS,
  FEE_STEPS,
  NO_FILTERS,
  SEARCH_LANGUAGES,
  type SearchFilters,
} from '@/lib/search-filters';

/** One question with its answers as large tappable choices; tapping the chosen one clears it. */
function Group<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T | null;
  onChange: (next: T | null) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold text-ink">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <Chip
            key={String(o.value)}
            kind="radio"
            selected={value === o.value}
            onClick={() => onChange(value === o.value ? null : o.value)}
          >
            {o.label}
          </Chip>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * The filters, on a bottom sheet on a phone. Choices are held here until "Show doctors", so the
 * results do not reload on every tap; the sheet starts from what the link says.
 */
export function FiltersSheet({
  filters,
  onApply,
}: {
  filters: SearchFilters;
  onApply: (next: SearchFilters) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filters);
  const count = activeFilterCount(filters);
  const set = (patch: Partial<SearchFilters>) => setDraft((d) => ({ ...d, ...patch }));

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(filters);
        setOpen(next);
      }}
      title={t('search.filtersTitle')}
      description={t('search.fairness')}
      closeLabel={t('common.close')}
      trigger={
        <Button type="button" variant="outline" size="sm" className="px-4">
          <SlidersHorizontal className="size-4" aria-hidden />
          {count > 0 ? t('search.filtersButtonCount', { count }) : t('search.filtersButton')}
        </Button>
      }
    >
      <div className="space-y-5">
        <Group
          label={t('search.filter.fee')}
          value={draft.maxFee}
          onChange={(maxFee) => set({ maxFee })}
          options={FEE_STEPS.map((rupees) => ({
            value: rupees,
            label: t('search.filter.feeUpTo', { amount: formatRupees(rupees * 100) }),
          }))}
        />
        <Group
          label={t('search.filter.language')}
          value={draft.language}
          onChange={(language) => set({ language })}
          options={SEARCH_LANGUAGES.map((l) => ({ value: l, label: l }))}
        />
        <Group
          label={t('search.filter.gender')}
          value={draft.gender}
          onChange={(gender) => set({ gender })}
          options={[
            { value: 'female' as const, label: t('search.filter.female') },
            { value: 'male' as const, label: t('search.filter.male') },
            { value: 'other' as const, label: t('search.filter.other') },
          ]}
        />
        <Group
          label={t('search.filter.experience')}
          value={draft.minExperience}
          onChange={(minExperience) => set({ minExperience })}
          options={EXPERIENCE_STEPS.map((years) => ({
            value: years,
            label: t('search.filter.experienceUp', { years }),
          }))}
        />
        <fieldset className="space-y-2">
          <legend className="sr-only">{t('search.filter.today')}</legend>
          <Chip
            selected={draft.availableToday}
            onClick={() => set({ availableToday: !draft.availableToday })}
          >
            {t('search.filter.today')}
          </Chip>
          <p className="text-xs text-ink-muted">{t('search.filter.todayHint')}</p>
        </fieldset>
        <div className="grid grid-cols-2 gap-3 pt-1">
          <Button
            type="button"
            variant="outline"
            onClick={() => setDraft({ ...NO_FILTERS, sort: draft.sort })}
          >
            {t('search.filtersClear')}
          </Button>
          <Button
            type="button"
            onClick={() => {
              onApply(draft);
              setOpen(false);
            }}
          >
            {t('search.filtersApply')}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
