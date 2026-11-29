'use client';

import { useI18n } from '@/i18n/provider';
import { settlementMessages, type SettlementMessageKey } from './settlements-messages';

export type SettlementText = (
  key: SettlementMessageKey,
  vars?: Record<string, string | number>,
) => string;

/** The settlement screens' words in the person's language (`{name}` placeholders filled in). */
export function useSettlementText(localeOverride?: 'en' | 'hi'): SettlementText {
  const { locale } = useI18n();
  const messages = settlementMessages[(localeOverride ?? locale) === 'hi' ? 'hi' : 'en'];
  return (key, vars) =>
    messages[key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? ''));
}
