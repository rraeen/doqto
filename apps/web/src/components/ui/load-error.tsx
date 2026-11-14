'use client';

import { CloudOff, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { useI18n } from '@/i18n/provider';
import { isNetworkError } from '@/lib/api/errors';

/**
 * What a screen shows when its data could not be loaded: says whether Doqto could not be reached
 * (the phone is offline or the server is down) or something broke on the way, and offers a retry.
 * It is never shown as "sign in": a failed check is not the same as being signed out.
 */
export function LoadError({ error, onRetry }: { error?: unknown; onRetry: () => void }) {
  const { t } = useI18n();
  const unreachable = isNetworkError(error);
  return (
    <div role="alert">
      <EmptyState
        icon={unreachable ? CloudOff : TriangleAlert}
        title={unreachable ? t('common.offline') : t('common.somethingWrong')}
        action={
          <Button type="button" size="lg" className="w-auto px-10" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        }
      />
    </div>
  );
}
