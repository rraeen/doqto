import type { Metadata } from 'next';
import { RequireSignIn } from '@/components/auth/require-sign-in';
import { SavedPage } from '@/components/favourites/saved-page';
import { Page } from '@/components/shell/page';
import { getLocale } from '@/i18n/server';
import { getFormConfig } from '@/lib/contract-data';

export const metadata: Metadata = { title: 'Saved doctors', robots: { index: false } };

function photoHost(): string | null {
  try {
    return process.env.R2_PUBLIC_BASE_URL ? new URL(process.env.R2_PUBLIC_BASE_URL).hostname : null;
  } catch {
    return null;
  }
}

export default async function SavedRoute() {
  const { specialties } = getFormConfig(await getLocale());
  return (
    <Page size="wide">
      <RequireSignIn>
        <SavedPage specialties={specialties} photoHost={photoHost()} />
      </RequireSignIn>
    </Page>
  );
}
