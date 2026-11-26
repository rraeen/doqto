'use client';

import type {
  AppointmentPosition,
  AppointmentStatus,
  DoctorState,
  DoctorStatus,
} from '@doqto/shared';
import { useQuery } from '@tanstack/react-query';
import type { MessageKey } from '@/i18n/translate';
import { appointmentsApi, searchApi } from './api/lazy';
import { istSlotOf } from './availability';
import { todayIst } from './booking';

/** CONTRACT "Queue rules": patients poll every 30 seconds. */
export const POLL_MS = 30_000;
/** Older than this and the card says so instead of sounding sure (D5). */
export const STALE_AFTER_MS = 2 * 60_000;

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

/* ---------- Pure mapping (no React, tested on its own) ---------- */

const STATE_VIEW: Record<DoctorState, { tone: Tone; label: MessageKey }> = {
  not_started: { tone: 'neutral', label: 'liveStatus.stateNotStarted' },
  in_clinic: { tone: 'success', label: 'liveStatus.stateInClinic' },
  running_late: { tone: 'warning', label: 'liveStatus.stateRunningLate' },
  on_break: { tone: 'info', label: 'liveStatus.stateOnBreak' },
  done_for_day: { tone: 'neutral', label: 'liveStatus.stateDoneForDay' },
  on_leave: { tone: 'danger', label: 'liveStatus.stateOnLeave' },
};

export type UpdatedView =
  { kind: 'never' } | { kind: 'justNow' } | { kind: 'ago'; minutes: number };

export interface DoctorStatusView {
  /** `null` when the clinic has shared nothing today: never claim "in clinic" then. */
  state: DoctorState | null;
  tone: Tone;
  label: MessageKey;
  /** Whether the queue numbers mean anything (the doctor is seeing patients). */
  showQueue: boolean;
  currentToken: number | null;
  waiting: number;
  late: { minutes: number; etaAt: string | null } | null;
  /** An explanatory line for the states where the patient should look at another day. */
  body: MessageKey | null;
  /** The patient may want another day: on leave or finished for today. */
  offerOtherDay: boolean;
  message: string | null;
  updated: UpdatedView;
}

/** How long ago `iso` was, in whole minutes; `null` while the clock is not ready (`now` is 0). */
export function minutesAgo(iso: string, now: number): number | null {
  if (!now) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((now - t) / 60_000));
}

export function describeUpdated(updatedAt: string | null, now: number): UpdatedView | null {
  if (updatedAt === null) return { kind: 'never' };
  const m = minutesAgo(updatedAt, now);
  if (m === null) return null;
  return m < 1 ? { kind: 'justNow' } : { kind: 'ago', minutes: m };
}

export function describeDoctorStatus(status: DoctorStatus, now: number): DoctorStatusView {
  const never = status.updatedAt === null;
  const state = never ? null : status.state;
  const view = state
    ? STATE_VIEW[state]
    : { tone: 'neutral' as Tone, label: 'liveStatus.notUpdated' as MessageKey };
  const showQueue = state === 'in_clinic' || state === 'running_late' || state === 'on_break';
  return {
    state,
    tone: view.tone,
    label: view.label,
    showQueue,
    currentToken: status.currentToken,
    waiting: status.queueLength,
    late:
      state === 'running_late' && status.delayMinutes > 0
        ? { minutes: status.delayMinutes, etaAt: status.etaAt }
        : null,
    body: never
      ? 'liveStatus.notUpdatedBody'
      : state === 'on_leave'
        ? 'liveStatus.leaveBody'
        : state === 'done_for_day'
          ? 'liveStatus.doneBody'
          : null,
    offerOtherDay: state === 'on_leave' || state === 'done_for_day',
    message: status.message?.trim() ? status.message : null,
    updated: describeUpdated(status.updatedAt, now) ?? { kind: 'never' },
  };
}

/** True when the last successful read is too old to trust. `now` of 0 means the clock is not ready. */
export function isStale(dataUpdatedAt: number, now: number): boolean {
  if (!now || !dataUpdatedAt) return false;
  return now - dataUpdatedAt > STALE_AFTER_MS;
}

/** "about 15 to 25 min": the wait is always a range, and nothing when it is unknown or zero. */
export function waitRange(
  w: { min: number; max: number } | null,
): { min: number; max: number } | null {
  if (!w || w.max <= 0) return null;
  return { min: Math.min(w.min, w.max), max: Math.max(w.min, w.max) };
}

export type PositionKind = 'yourTurn' | 'next' | 'ahead' | 'preQueue' | 'none';

export interface PositionView {
  kind: PositionKind;
  token: number | null;
  currentToken: number | null;
  ahead: number | null;
  wait: { min: number; max: number } | null;
  /** Minutes the doctor is behind, for the delay notice; `null` when on time. */
  lateMinutes: number | null;
}

/** Statuses for which the queue can still move. */
const LIVE: ReadonlySet<AppointmentStatus> = new Set(['confirmed', 'checked_in', 'in_consult']);

/**
 * Only a visit that is today and not closed asks the API for its place (D2). `start` is `null`
 * for a walk-in with no slot, which is always today. "Today" is the IST day, never the browser's.
 */
export function isLiveVisit(status: AppointmentStatus, start: string | null, now: number): boolean {
  if (!LIVE.has(status)) return false;
  if (!now) return false;
  return start === null || istSlotOf(start).day === todayIst(now);
}

export function describePosition(p: AppointmentPosition): PositionView {
  const wait = waitRange(p.estimatedWaitMinutes);
  const base = {
    token: p.queueToken,
    currentToken: p.currentToken,
    ahead: p.tokensAhead,
    wait,
    lateMinutes: p.doctorState === 'running_late' && p.delayMinutes > 0 ? p.delayMinutes : null,
  };
  if (p.status === 'confirmed' || p.queueToken === null) {
    return { ...base, kind: p.status === 'confirmed' ? 'preQueue' : 'none' };
  }
  if (p.status === 'in_consult') return { ...base, kind: 'yourTurn', ahead: null, wait: null };
  if (p.status !== 'checked_in' || p.tokensAhead === null) return { ...base, kind: 'none' };
  return { ...base, kind: p.tokensAhead === 0 ? 'next' : 'ahead' };
}

/* ---------- Hooks ---------- */

export const doctorStatusKey = (doctorId: string) => ['doctor-status', doctorId] as const;
// Per appointment: a position answer belongs to one patient and is never shared across keys.
export const positionKey = (appointmentId: string) =>
  ['appointment-position', appointmentId] as const;

/**
 * Today's status of a doctor, polled while the tab is visible. The server-rendered `initial` seeds
 * the first paint (no flash), and a failed poll keeps the last good data on screen.
 */
export function useDoctorStatus(doctorId: string, initial?: DoctorStatus | null) {
  const seed = initial && initial.date === todayIst() ? initial : undefined;
  return useQuery({
    queryKey: doctorStatusKey(doctorId),
    queryFn: ({ signal }) => searchApi.getDoctorStatus(doctorId, signal),
    initialData: seed,
    staleTime: 15_000,
    // A cached page can carry an old status: always check once on arrival.
    refetchOnMount: 'always',
    refetchInterval: POLL_MS,
    retry: 1,
  });
}

/** The patient's place in the queue; only asks while the visit is live today. */
export function useAppointmentPosition(appointmentId: string, enabled: boolean) {
  return useQuery({
    queryKey: positionKey(appointmentId),
    queryFn: ({ signal }) => appointmentsApi.getAppointmentPosition(appointmentId, signal),
    enabled,
    staleTime: 15_000,
    refetchInterval: POLL_MS,
    retry: 1,
  });
}
