'use client';

import { useI18n } from '@/i18n/provider';
import { productMessages, type ProductMessageKey } from './product-messages';

export type ProductText = (
  key: ProductMessageKey,
  vars?: Record<string, string | number>,
) => string;

/** The product screens' words in the person's language (`{name}` placeholders filled in). */
export function useProductText(localeOverride?: 'en' | 'hi'): ProductText {
  const { locale } = useI18n();
  const messages = productMessages[(localeOverride ?? locale) === 'hi' ? 'hi' : 'en'];
  return (key, vars) =>
    messages[key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? ''));
}
