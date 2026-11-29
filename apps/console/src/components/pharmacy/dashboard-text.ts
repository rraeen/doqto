'use client';

import { useI18n } from '@/i18n/provider';
import { dashboardMessages, type DashboardMessageKey } from './dashboard-messages';

export type DashboardText = (
  key: DashboardMessageKey,
  vars?: Record<string, string | number>,
) => string;

/** The dashboard's words in the person's language (`{name}` placeholders filled in). */
export function useDashboardText(localeOverride?: 'en' | 'hi'): DashboardText {
  const { locale } = useI18n();
  const messages = dashboardMessages[(localeOverride ?? locale) === 'hi' ? 'hi' : 'en'];
  return (key, vars) =>
    messages[key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? ''));
}
