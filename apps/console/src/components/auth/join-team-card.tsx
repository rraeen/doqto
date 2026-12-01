'use client';

import { isApiError } from '@doqto/api-client';
import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import type { TeamInvitePreview } from '@doqto/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { useT } from '@/i18n/provider';
import { acceptTeamInvite, previewTeamInvite } from '@/lib/admin-api';
import { AuthFrame } from './auth-frame';

type Closed = 'expired' | 'used' | 'generic';

function closedReason(err: unknown): Closed | null {
  if (!isApiError(err)) return null;
  if (err.details.reason === 'INVITE_EXPIRED') return 'expired';
  if (err.details.reason === 'INVITE_USED' || err.details.reason === 'INVITE_CANCELLED') return 'used';
  return null;
}

/** Public page: the invitee sees their roles and chooses a password. The token stays in the URL. */
export function JoinTeamCard() {
  const t = useT();
  const router = useRouter();
  const token = useSearchParams().get('token') ?? '';
  const [preview, setPreview] = useState<TeamInvitePreview | null>(null);
  const [closed, setClosed] = useState<Closed | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<Closed | 'generic' | null>(null);

  useEffect(() => {
    let live = true;
    previewTeamInvite(token).then(
      (data) => {
        if (live) setPreview(data);
      },
      (err: unknown) => {
        if (live) setClosed(closedReason(err) ?? 'generic');
      },
    );
    return () => {
      live = false;
    };
  }, [token]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await acceptTeamInvite({ token, name, password });
      router.replace('/login');
    } catch (err) {
      setFormError(closedReason(err) ?? 'generic');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame>
      {closed === 'expired' || formError === 'expired' ? (
        <p role="alert">{t('teamJoin.expired')}</p>
      ) : closed === 'used' || formError === 'used' ? (
        <p role="alert">{t('teamJoin.used')}</p>
      ) : closed === 'generic' || formError === 'generic' ? (
        <p role="alert">{t('common.somethingWrong')}</p>
      ) : preview ? (
        <form className="flex flex-col gap-3" onSubmit={onSubmit}>
          <p>{t('teamJoin.roles', { roles: preview.roles.join(', ') })}</p>
          <Field label={t('teamJoin.name')}>
            {(ids) => (
              <Input id={ids.id} value={name} onChange={(e) => setName(e.target.value)} />
            )}
          </Field>
          <Field label={t('teamJoin.password')}>
            {(ids) => (
              <Input
                id={ids.id}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            )}
          </Field>
          {formError === 'generic' && (
            <p role="alert">{t('common.somethingWrong')}</p>
          )}
          <Button type="submit" loading={busy}>
            {t('teamJoin.submit')}
          </Button>
        </form>
      ) : (
        <p role="status">{t('common.loading')}</p>
      )}
    </AuthFrame>
  );
}
