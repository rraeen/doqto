'use client';

import { useQuery } from '@tanstack/react-query';
import { Mail, Phone } from 'lucide-react';
import { useT } from '@/i18n/provider';
import { getSupportContact } from '@/lib/api/support';

const link = 'flex min-h-tap items-center gap-2 text-sm font-semibold text-brand-700';

/** The Doqto support phone and email, once the team has saved them; nothing otherwise. */
export function SupportContactLinks() {
  const t = useT();
  const q = useQuery({
    queryKey: ['support-contact'],
    queryFn: ({ signal }) => getSupportContact(signal),
  });
  const { phone, email } = q.data ?? {};
  if (!phone && !email) return null;
  return (
    <ul aria-label={t('help.contactLabel')} className="mt-2">
      {phone && (
        <li>
          <a href={`tel:${phone.replace(/[ -]/g, '')}`} className={link}>
            <Phone className="size-4" aria-hidden /> {phone}
          </a>
        </li>
      )}
      {email && (
        <li>
          <a href={`mailto:${email}`} className={link}>
            <Mail className="size-4" aria-hidden /> {email}
          </a>
        </li>
      )}
    </ul>
  );
}
