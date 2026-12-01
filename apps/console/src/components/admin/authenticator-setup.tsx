'use client';

import type { ConsoleAccount, TotpSetup } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { PageHeader } from '@doqto/ui/page-header';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useT } from '@/i18n/admin';
import { confirmTotp, setupTotp } from '@/lib/admin-api';
import { meKey } from '@/lib/auth';
import { qrSvg } from '@/lib/qr-svg';

/** Scan or type the secret, save the recovery codes, then confirm with a live code (SC-01). */
export function AuthenticatorSetup() {
  const t = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const start = useMutation({
    mutationFn: setupTotp,
    onSuccess: (data) => {
      setSetup(data);
      setError(undefined);
    },
    onError: () => setError(t('totp.failed')),
  });
  const confirm = useMutation({
    mutationFn: () => confirmTotp(code),
    onSuccess: () => {
      queryClient.setQueryData(meKey, (current: ConsoleAccount | undefined) =>
        current ? { ...current, totpEnabled: true } : current,
      );
      router.replace('/admin');
    },
    onError: () => setError(t('totp.failed')),
  });

  return (
    <div className="mx-auto max-w-md">
      <PageHeader title={t('totp.title')} description={t('totp.intro')} />
      {!setup ? (
        <Button type="button" disabled={start.isPending} onClick={() => start.mutate()}>
          {t('totp.title')}
        </Button>
      ) : (
        <div className="space-y-4">
          <img
            alt={t('totp.qr')}
            width={280}
            height={280}
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(setup.otpauthUrl))}`}
          />
          <p className="text-sm text-ink">
            {t('totp.secret')}: <span className="font-mono">{setup.secret}</span>
          </p>
          <div>
            <p className="text-sm font-medium text-ink">{t('totp.recovery')}</p>
            <p className="text-sm text-ink-muted">{t('totp.recoveryOnce')}</p>
            <ul className="mt-2 font-mono text-sm text-ink">
              {setup.recoveryCodes.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <Field label={t('totp.code')}>
            {({ id }) => (
              <Input id={id} inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} />
            )}
          </Field>
          <Button type="button" disabled={confirm.isPending || code.trim().length < 6} onClick={() => confirm.mutate()}>
            {t('totp.confirm')}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
