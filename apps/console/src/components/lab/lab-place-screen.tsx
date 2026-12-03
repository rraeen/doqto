'use client';

import { isApiError } from '@doqto/api-client';
import type { LabSettings } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { PageHeader } from '@doqto/ui/page-header';
import { Panel } from '@doqto/ui/panel';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n } from '@/i18n/provider';
import {
  getLabSettings,
  labSettingsKey,
  saveLabCollection,
  saveLabEmails,
  saveLabHours,
  saveLabPause,
  saveLabPublic,
  submitLabReview,
  uploadLabPhoto,
} from '@/lib/lab-api';
import { useLabUnit } from './lab-shared';

const DAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAYS_HI = ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'];

function useSettings() {
  const { unitId, unit, loading } = useLabUnit();
  const owner = unit?.role === 'owner';
  const q = useQuery({
    queryKey: labSettingsKey(unitId ?? ''),
    queryFn: () => getLabSettings(unitId!),
    enabled: Boolean(unitId) && owner,
  });
  return {
    unitId,
    owner,
    loading: loading || (owner && q.isPending),
    failed: q.isError,
    settings: q.data,
  };
}

function note(err: unknown): string {
  return isApiError(err) ? err.message : 'Something went wrong';
}

export function LabProfileScreen() {
  const { t } = useI18n();
  const { unitId, owner, loading, failed, settings } = useSettings();
  const client = useQueryClient();
  const [phone, setPhone] = useState<string>();
  const [about, setAbout] = useState<string>();
  const [name, setName] = useState<string>();
  const [address, setAddress] = useState<string>();
  const [nabl, setNabl] = useState<boolean>();
  const [msg, setMsg] = useState('');

  const put = (next: LabSettings, text: string) => {
    if (unitId) client.setQueryData(labSettingsKey(unitId), next);
    setPhone(undefined);
    setAbout(undefined);
    setName(undefined);
    setAddress(undefined);
    setNabl(undefined);
    setMsg(text);
  };
  const save = useMutation({
    mutationFn: () =>
      saveLabPublic(unitId!, {
        phone: (phone ?? settings?.phone ?? '') || null,
        about: (about ?? settings?.about ?? '') || null,
      }),
    onSuccess: (next) => put(next, t('lab.place.saved')),
    onError: (e) => setMsg(note(e)),
  });
  const photo = useMutation({
    mutationFn: (file: File) => uploadLabPhoto(unitId!, file),
    onSuccess: (next) => put(next, t('lab.place.photoSaved')),
    onError: (e) => setMsg(note(e)),
  });
  const review = useMutation({
    mutationFn: () =>
      submitLabReview(unitId!, {
        name: name ?? settings?.name ?? '',
        address: address ?? settings?.address ?? '',
        nablAccredited: nabl ?? settings?.nablAccredited ?? false,
      }),
    onSuccess: (next) => put(next, t('lab.place.waiting')),
    onError: (e) => setMsg(note(e)),
  });

  if (loading) return <p className="p-6 text-sm text-ink-muted">{t('lab.refresh')}</p>;
  if (failed) return <p role="alert" className="p-6 text-sm text-danger">{t('common.somethingWrong')}</p>;
  if (!owner || !settings || !unitId) return <p className="p-6 text-sm">{t('lab.place.ownerOnly')}</p>;

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <PageHeader title={t('lab.place.title')} description={t('lab.place.intro')} />
      {settings.pending?.status === 'pending' && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{t('lab.place.waiting')}</p>
      )}
      {settings.pending?.status === 'rejected' && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {t('lab.place.rejected')} {settings.pending.reviewNote ?? ''}
        </p>
      )}
      <Panel className="space-y-3 p-4">
        <label className="block text-sm">
          {t('lab.place.phone')}
          <input className="mt-1 w-full rounded-md border px-3 py-2" value={phone ?? settings.phone ?? ''} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label className="block text-sm">
          {t('lab.place.about')}
          <textarea className="mt-1 w-full rounded-md border px-3 py-2" rows={4} value={about ?? settings.about ?? ''} onChange={(e) => setAbout(e.target.value)} />
        </label>
        <Button type="button" onClick={() => save.mutate()} disabled={save.isPending}>{t('lab.place.save')}</Button>
        <label className="block text-sm">
          {t('lab.place.photo')}
          <input className="mt-1 block" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const f = e.target.files?.[0]; if (f) photo.mutate(f); }} />
        </label>
        {settings.photoUrl && <img src={settings.photoUrl} alt="" className="h-24 w-24 rounded-lg object-cover" />}
      </Panel>
      <Panel className="space-y-3 p-4">
        <label className="block text-sm">
          {t('lab.place.name')}
          <input className="mt-1 w-full rounded-md border px-3 py-2" value={name ?? settings.name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block text-sm">
          {t('lab.place.address')}
          <textarea className="mt-1 w-full rounded-md border px-3 py-2" rows={3} value={address ?? settings.address} onChange={(e) => setAddress(e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={nabl ?? settings.nablAccredited} onChange={(e) => setNabl(e.target.checked)} />
          {t('lab.place.nabl')}
        </label>
        <Button type="button" onClick={() => review.mutate()} disabled={review.isPending}>{t('lab.place.sendReview')}</Button>
      </Panel>
      {msg && <p className="text-sm">{msg}</p>}
    </div>
  );
}

export function LabOperationsScreen() {
  const { t, locale } = useI18n();
  const days = locale === 'hi' ? DAYS_HI : DAYS_EN;
  const { unitId, owner, loading, failed, settings } = useSettings();
  const client = useQueryClient();
  const [hours, setHours] = useState<LabSettings['hours']>();
  const [closed, setClosed] = useState<string>();
  const [home, setHome] = useState<boolean>();
  const [pins, setPins] = useState<string>();
  const [caps, setCaps] = useState<LabSettings['capacity']>();
  const [notice, setNotice] = useState<string>();
  const [paused, setPaused] = useState<boolean>();
  const [resume, setResume] = useState<string>();
  const [staff, setStaff] = useState<boolean>();
  const [msg, setMsg] = useState('');

  const put = (next: LabSettings, text: string) => {
    if (unitId) client.setQueryData(labSettingsKey(unitId), next);
    setMsg(text);
  };
  const onError = (e: unknown) => setMsg(note(e));
  const saveHours = useMutation({
    mutationFn: () =>
      saveLabHours(unitId!, {
        hours: (hours ?? settings?.hours ?? []).filter((s) => s.start && s.end && s.start < s.end),
        closedDates: (closed ?? (settings?.closedDates ?? []).join('\n'))
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    onSuccess: (next) => put(next, t('lab.place.saved')),
    onError,
  });
  const saveCollection = useMutation({
    mutationFn: () =>
      saveLabCollection(unitId!, {
        homeCollection: home ?? settings?.homeCollection ?? false,
        homePins: (pins ?? (settings?.homePins ?? []).join('\n'))
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        capacity: caps ?? settings?.capacity ?? { morning: null, afternoon: null, evening: null },
        noticeHours: Number(notice ?? settings?.noticeHours ?? 2),
      }),
    onSuccess: (next) => put(next, t('lab.place.saved')),
    onError,
  });
  const savePause = useMutation({
    mutationFn: () =>
      saveLabPause(unitId!, {
        paused: paused ?? settings?.paused ?? false,
        resumeOn: (resume ?? settings?.resumeOn ?? '') || null,
      }),
    onSuccess: (next) => put(next, t('lab.place.saved')),
    onError,
  });
  const saveEmails = useMutation({
    mutationFn: () => saveLabEmails(unitId!, staff ?? settings?.notifyStaff ?? true),
    onSuccess: (next) => put(next, t('lab.place.saved')),
    onError,
  });

  if (loading) return <p className="p-6 text-sm text-ink-muted">{t('lab.refresh')}</p>;
  if (failed) return <p role="alert" className="p-6 text-sm text-danger">{t('common.somethingWrong')}</p>;
  if (!owner || !settings || !unitId) return <p className="p-6 text-sm">{t('lab.place.ownerOnly')}</p>;
  const rows = hours ?? settings.hours;
  const cap = caps ?? settings.capacity;

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <PageHeader title={t('lab.place.hoursTitle')} description={t('lab.place.hoursIntro')} />
      <Panel className="space-y-2 p-4">
        {days.map((label, day) => {
          const row = rows.find((s) => s.day === day);
          return (
            <div key={label} className="grid grid-cols-[8rem_1fr_1fr] items-center gap-2 text-sm">
              <span>{label}</span>
              <input type="time" value={row?.start ?? ''} onChange={(e) => {
                const start = e.target.value;
                setHours(days.map((_, d) => {
                  const cur = (hours ?? settings.hours).find((s) => s.day === d);
                  if (d !== day) return cur ?? { day: d, start: '', end: '' };
                  return { day, start, end: cur?.end || '18:00' };
                }).filter((s) => s.start && s.end));
              }} />
              <input type="time" value={row?.end ?? ''} onChange={(e) => {
                const end = e.target.value;
                setHours(days.map((_, d) => {
                  const cur = (hours ?? settings.hours).find((s) => s.day === d);
                  if (d !== day) return cur ?? { day: d, start: '', end: '' };
                  return { day, start: cur?.start || '09:00', end };
                }).filter((s) => s.start && s.end));
              }} />
            </div>
          );
        })}
        <label className="block text-sm">
          {t('lab.place.closedDates')}
          <textarea className="mt-1 w-full rounded-md border px-3 py-2" rows={3} value={closed ?? settings.closedDates.join('\n')} onChange={(e) => setClosed(e.target.value)} />
        </label>
        <Button type="button" onClick={() => saveHours.mutate()}>{t('lab.place.saveHours')}</Button>
        {settings.outsideHours.length > 0 && (
          <div className="text-sm">
            <p>{t('lab.place.outside')}</p>
            <ul className="list-disc pl-5">
              {settings.outsideHours.map((b) => (
                <li key={b.code}>{b.code} · {b.date} · {b.window}</li>
              ))}
            </ul>
          </div>
        )}
      </Panel>
      <Panel className="space-y-3 p-4">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={home ?? settings.homeCollection} onChange={(e) => setHome(e.target.checked)} />
          {t('lab.place.home')}
        </label>
        <label className="block text-sm">
          {t('lab.place.pins')}
          <textarea className="mt-1 w-full rounded-md border px-3 py-2" rows={3} value={pins ?? settings.homePins.join('\n')} onChange={(e) => setPins(e.target.value)} />
        </label>
        {(['morning', 'afternoon', 'evening'] as const).map((w) => (
          <label key={w} className="block text-sm">
            {t(w === 'morning' ? 'lab.place.capMorning' : w === 'afternoon' ? 'lab.place.capAfternoon' : 'lab.place.capEvening')}
            <input className="mt-1 w-32 rounded-md border px-3 py-2" inputMode="numeric" placeholder={t('lab.place.capHint')} value={cap[w] ?? ''} onChange={(e) => {
              const n = e.target.value.trim();
              setCaps({ ...cap, [w]: n ? Number(n) : null });
            }} />
          </label>
        ))}
        <label className="block text-sm">
          {t('lab.place.notice')}
          <input className="mt-1 w-32 rounded-md border px-3 py-2" inputMode="numeric" value={notice ?? String(settings.noticeHours)} onChange={(e) => setNotice(e.target.value)} />
        </label>
        <Button type="button" onClick={() => saveCollection.mutate()}>{t('lab.place.saveCollection')}</Button>
      </Panel>
      <Panel className="space-y-3 p-4">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={paused ?? settings.paused} onChange={(e) => setPaused(e.target.checked)} />
          {t('lab.place.pause')}
        </label>
        <label className="block text-sm">
          {t('lab.place.resume')}
          <input type="date" className="mt-1 rounded-md border px-3 py-2" value={resume ?? settings.resumeOn ?? ''} onChange={(e) => setResume(e.target.value)} />
        </label>
        <Button type="button" onClick={() => savePause.mutate()}>{t('lab.place.savePause')}</Button>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={staff ?? settings.notifyStaff} onChange={(e) => setStaff(e.target.checked)} />
          {t('lab.place.emails')}
        </label>
        <p className="text-xs text-ink-muted">{t('lab.place.emailsHint')}</p>
        <Button type="button" onClick={() => saveEmails.mutate()}>{t('lab.place.saveEmails')}</Button>
      </Panel>
      {msg && <p className="text-sm">{msg}</p>}
    </div>
  );
}
