'use client';

import { useI18n } from '@/i18n/provider';
import { orderMessages, type OrderMessageKey } from './order-messages';

export type OrderText = (key: OrderMessageKey, vars?: Record<string, string | number>) => string;

/** The orders screens' words in the person's language (`{name}` placeholders filled in). */
export function useOrderText(localeOverride?: 'en' | 'hi'): OrderText {
  const { locale } = useI18n();
  const messages = orderMessages[(localeOverride ?? locale) === 'hi' ? 'hi' : 'en'];
  return (key, vars) =>
    messages[key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? ''));
}
