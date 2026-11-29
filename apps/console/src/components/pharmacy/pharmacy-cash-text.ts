'use client';

import { useI18n } from '@/i18n/provider';
import { cashMessages, type CashMessageKey } from './pharmacy-cash-messages';

export type CashText = (key: CashMessageKey, vars?: Record<string, string | number>) => string;

/** The cash on delivery words in the person's language (`{name}` placeholders filled in). */
export function useCashText(): CashText {
  const { locale } = useI18n();
  const messages = cashMessages[locale === 'hi' ? 'hi' : 'en'];
  return (key, vars) =>
    messages[key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? ''));
}

/** Rupees typed by a person (`1250`, `1250.5`) to paise, or `null` when it is not an amount. */
export function rupeesToPaise(input: string): number | null {
  const v = input.trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) return null;
  return Math.round(Number(v) * 100);
}
