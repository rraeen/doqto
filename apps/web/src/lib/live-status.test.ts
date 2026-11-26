import type { AppointmentPosition, DoctorStatus } from '@doqto/shared';
import { describe, expect, it } from 'vitest';
import {
  describeDoctorStatus,
  describePosition,
  describeUpdated,
  isLiveVisit,
  isStale,
  minutesAgo,
  waitRange,
} from './live-status';

const ID = '665f1c2b9d3e4a0012ab34cd';
const NOW = Date.parse('2026-11-26T04:30:00Z'); // 10:00 IST

const status = (over: Partial<DoctorStatus> = {}): DoctorStatus => ({
  doctorId: ID,
  clinicId: null,
  date: '2026-11-26',
  state: 'in_clinic',
  delayMinutes: 0,
  etaAt: null,
  message: null,
  currentToken: 3,
  queueLength: 4,
  updatedAt: '2026-11-26T04:20:00Z',
  ...over,
});

const position = (over: Partial<AppointmentPosition> = {}): AppointmentPosition => ({
  appointmentId: ID,
  status: 'checked_in',
  queueToken: 7,
  currentToken: 3,
  tokensAhead: 4,
  estimatedWaitMinutes: { min: 26, max: 38 },
  doctorState: 'in_clinic',
  delayMinutes: 0,
  updatedAt: '2026-11-26T04:29:00Z',
  ...over,
});

describe('describeDoctorStatus', () => {
  it.each([
    ['not_started', 'neutral', 'liveStatus.stateNotStarted'],
    ['in_clinic', 'success', 'liveStatus.stateInClinic'],
    ['running_late', 'warning', 'liveStatus.stateRunningLate'],
    ['on_break', 'info', 'liveStatus.stateOnBreak'],
    ['done_for_day', 'neutral', 'liveStatus.stateDoneForDay'],
    ['on_leave', 'danger', 'liveStatus.stateOnLeave'],
  ] as const)('maps %s to a tone and a label', (state, tone, label) => {
    const v = describeDoctorStatus(status({ state }), NOW);
    expect(v.state).toBe(state);
    expect(v.tone).toBe(tone);
    expect(v.label).toBe(label);
  });

  it('never says the doctor is in when nothing was set today', () => {
    const v = describeDoctorStatus(status({ state: 'not_started', updatedAt: null }), NOW);
    expect(v.state).toBeNull();
    expect(v.label).toBe('liveStatus.notUpdated');
    expect(v.body).toBe('liveStatus.notUpdatedBody');
    expect(v.showQueue).toBe(false);
    expect(v.updated).toEqual({ kind: 'never' });
  });

  it('shows the queue only while the doctor is seeing patients', () => {
    expect(describeDoctorStatus(status(), NOW).showQueue).toBe(true);
    expect(describeDoctorStatus(status({ state: 'done_for_day' }), NOW).showQueue).toBe(false);
    expect(describeDoctorStatus(status({ state: 'on_leave' }), NOW).showQueue).toBe(false);
  });

  it('carries the delay and ETA for running late only', () => {
    const late = describeDoctorStatus(
      status({ state: 'running_late', delayMinutes: 25, etaAt: '2026-11-26T05:10:00Z' }),
      NOW,
    );
    expect(late.late).toEqual({ minutes: 25, etaAt: '2026-11-26T05:10:00Z' });
    expect(describeDoctorStatus(status({ delayMinutes: 25 }), NOW).late).toBeNull();
  });

  it('offers another day on leave or when done', () => {
    expect(describeDoctorStatus(status({ state: 'on_leave' }), NOW).offerOtherDay).toBe(true);
    expect(describeDoctorStatus(status({ state: 'done_for_day' }), NOW).offerOtherDay).toBe(true);
    expect(describeDoctorStatus(status(), NOW).offerOtherDay).toBe(false);
  });

  it('drops a blank message', () => {
    expect(describeDoctorStatus(status({ message: '   ' }), NOW).message).toBeNull();
    expect(describeDoctorStatus(status({ message: 'Lunch till 2' }), NOW).message).toBe(
      'Lunch till 2',
    );
  });
});

describe('updated time', () => {
  it('counts whole minutes and says just now under one', () => {
    expect(minutesAgo('2026-11-26T04:20:00Z', NOW)).toBe(10);
    expect(describeUpdated('2026-11-26T04:29:40Z', NOW)).toEqual({ kind: 'justNow' });
    expect(describeUpdated('2026-11-26T04:20:00Z', NOW)).toEqual({ kind: 'ago', minutes: 10 });
  });
  it('is not ready while the clock is 0, and never negative', () => {
    expect(describeUpdated('2026-11-26T04:20:00Z', 0)).toBeNull();
    expect(minutesAgo('2026-11-26T04:40:00Z', NOW)).toBe(0);
  });
});

describe('isStale', () => {
  it('turns stale after two minutes without a good read', () => {
    expect(isStale(NOW - 119_000, NOW)).toBe(false);
    expect(isStale(NOW - 121_000, NOW)).toBe(true);
  });
  it('is not stale before the clock is ready', () => {
    expect(isStale(NOW - 999_000, 0)).toBe(false);
  });
});

describe('waitRange', () => {
  it('keeps a range, orders it, and hides unknown or zero', () => {
    expect(waitRange({ min: 15, max: 25 })).toEqual({ min: 15, max: 25 });
    expect(waitRange({ min: 25, max: 15 })).toEqual({ min: 15, max: 25 });
    expect(waitRange(null)).toBeNull();
    expect(waitRange({ min: 0, max: 0 })).toBeNull();
  });
});

describe('isLiveVisit', () => {
  const today = '2026-11-26T05:00:00Z';
  it('is live for an open visit today', () => {
    expect(isLiveVisit('checked_in', today, NOW)).toBe(true);
    expect(isLiveVisit('confirmed', today, NOW)).toBe(true);
    expect(isLiveVisit('in_consult', null, NOW)).toBe(true);
  });
  it('is not live once closed, or on another day', () => {
    expect(isLiveVisit('completed', today, NOW)).toBe(false);
    expect(isLiveVisit('cancelled_by_patient', today, NOW)).toBe(false);
    expect(isLiveVisit('no_show', today, NOW)).toBe(false);
    expect(isLiveVisit('confirmed', '2026-11-27T05:00:00Z', NOW)).toBe(false);
    expect(isLiveVisit('pending_confirmation', today, NOW)).toBe(false);
  });
  it('uses the IST day, not the UTC day', () => {
    const lateIst = Date.parse('2026-11-26T18:00:00Z'); // 23:30 IST on the 26th
    expect(isLiveVisit('checked_in', '2026-11-26T17:30:00Z', lateIst)).toBe(true);
    // 00:30 IST on the 27th is the next IST day, though UTC still says the 26th.
    expect(isLiveVisit('checked_in', '2026-11-26T19:00:00Z', lateIst)).toBe(false);
  });
  it('waits for the clock', () => {
    expect(isLiveVisit('checked_in', today, 0)).toBe(false);
  });
});

describe('describePosition', () => {
  it('shows people ahead and a wait range', () => {
    const v = describePosition(position());
    expect(v).toMatchObject({ kind: 'ahead', token: 7, currentToken: 3, ahead: 4 });
    expect(v.wait).toEqual({ min: 26, max: 38 });
  });
  it('says next when nobody is ahead', () => {
    expect(describePosition(position({ tokensAhead: 0 })).kind).toBe('next');
  });
  it('says your turn in consult, with no wait', () => {
    const v = describePosition(position({ status: 'in_consult', tokensAhead: 0 }));
    expect(v.kind).toBe('yourTurn');
    expect(v.wait).toBeNull();
  });
  it('shows the pre-queue message before check-in', () => {
    const v = describePosition(
      position({
        status: 'confirmed',
        queueToken: null,
        tokensAhead: null,
        estimatedWaitMinutes: null,
      }),
    );
    expect(v.kind).toBe('preQueue');
  });
  it('shows nothing for a closed visit, and hides a null wait', () => {
    expect(describePosition(position({ status: 'completed', tokensAhead: null })).kind).toBe(
      'none',
    );
    expect(describePosition(position({ estimatedWaitMinutes: null })).wait).toBeNull();
  });
  it('carries the delay only when the doctor is running late', () => {
    expect(
      describePosition(position({ doctorState: 'running_late', delayMinutes: 20 })).lateMinutes,
    ).toBe(20);
    expect(describePosition(position({ delayMinutes: 20 })).lateMinutes).toBeNull();
  });
});
