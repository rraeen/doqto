'use client';

import type { LabBooking } from '@doqto/shared';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/provider';
import { isApiError } from '@/lib/api/errors';
import {
  LAB_BOOK_AHEAD_DAYS,
  LAB_DAY_WINDOWS,
  hasLabNotice,
  openLabWindows,
  plusDays,
  todayIst,
  type LabDayChoice,
} from '@/lib/lab-windows';
import { useLab, useRescheduleLabBooking } from '@/lib/labs';

/** Change the day or window of a booking (LB-10), offering only what the lab can take (LB-05). */
export function LabMoveForm({ booking }: { booking: LabBooking }) {
  const { t } = useI18n();
  // If the lab cannot be loaded, every window is offered and the server decides.
  const lab = useLab(booking.lab.slug).data;
  const move = useRescheduleLabBooking(booking.id);
  // Null means untouched: the form shows the booking's own day and window.
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [pickedWindow, setPickedWindow] = useState<LabDayChoice | null>(null);
  const [refused, setRefused] = useState('');

  const date = pickedDate ?? booking.collection.date;
  const paused = lab?.acceptingRequests === false;
  const closed = Boolean(lab?.closedDates.includes(date));
  const inHours = !lab || !date ? [...LAB_DAY_WINDOWS] : openLabWindows(lab.hours, date);
  const windows = closed
    ? []
    : !lab || !date
      ? inHours
      : inHours.filter((w) => hasLabNotice(date, w, lab.noticeHours));
  const wanted = pickedWindow ?? booking.collection.window;
  const slot = windows.includes(wanted) ? wanted : windows[0];

  const noticeText = (hours: number) =>
    hours > 0 ? t('labs.moveNotice', { hours }) : t('labs.moveStarted');
  const unavailable = paused
    ? t('labs.notTaking')
    : closed
      ? t('labs.closedDay')
      : windows.length > 0
        ? ''
        : inHours.length === 0
          ? t('labs.windowClosed')
          : noticeText(lab?.noticeHours ?? 0);

  /** The server's reason, in the reader's language. */
  function reason(err: unknown): string {
    if (isApiError(err, 'CONFLICT')) return t('labs.moveLocked');
    if (!isApiError(err, 'VALIDATION_FAILED')) return t('labs.moveFailed');
    const issues = err.details.issues as { path?: string; message?: string }[] | undefined;
    const { path, message = '' } = issues?.[0] ?? {};
    const notice = /^Book at least (\d+) hours/.exec(message);
    if (notice) return noticeText(Number(notice[1]));
    if (path === 'address') return t('labs.movePin');
    if (path === 'mode') return t('labs.moveNoHome');
    if (message.includes('not taking new requests')) return t('labs.notTaking');
    if (message.includes('closed that day')) return t('labs.closedDay');
    if (message.includes('not open in that part')) return t('labs.windowClosed');
    if (message.includes('fully booked')) return t('labs.moveFull');
    if (message.startsWith('Pick a day')) return t('labs.moveRange', { days: LAB_BOOK_AHEAD_DAYS });
    return t('labs.moveFailed');
  }

  return (
    <form
      className="neu-card space-y-3 rounded-3xl p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !slot || paused) {
          toast.error(unavailable || t('labs.moveFailed'));
          return;
        }
        setRefused('');
        move.mutate(
          { date, window: slot },
          {
            onSuccess: () => {
              setPickedDate(null);
              setPickedWindow(null);
              toast.success(t('labs.moved'));
            },
            onError: (err) => {
              const text = reason(err);
              setRefused(text);
              toast.error(text);
            },
          },
        );
      }}
    >
      <h2 className="text-base font-bold text-ink">{t('labs.move')}</h2>
      <label className="block text-sm">
        {t('labs.date')}
        <input
          className="mt-1 w-full rounded-md border px-3 py-2"
          type="date"
          min={todayIst()}
          max={plusDays(todayIst(), LAB_BOOK_AHEAD_DAYS)}
          value={date}
          onChange={(e) => {
            setPickedDate(e.target.value);
            setRefused('');
          }}
          required
        />
      </label>
      <label className="block text-sm">
        {t('labs.window')}
        <select
          className="mt-1 w-full rounded-md border px-3 py-2"
          value={slot ?? ''}
          disabled={windows.length === 0}
          onChange={(e) => {
            setPickedWindow(e.target.value as LabDayChoice);
            setRefused('');
          }}
        >
          {windows.map((w) => (
            <option key={w} value={w}>
              {t(`labs.window_${w}` as const)}
            </option>
          ))}
        </select>
      </label>
      {(unavailable || refused) && (
        <p role="alert" className="text-sm text-danger">
          {unavailable || refused}
        </p>
      )}
      <Button
        type="submit"
        className="w-full"
        loading={move.isPending}
        disabled={paused || Boolean(date && !slot)}
      >
        {t('labs.moveSave')}
      </Button>
    </form>
  );
}
