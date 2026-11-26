import {
  AppointmentPositionSchema,
  DoctorStatusSchema,
  type DoctorState,
  type DoctorStatus,
} from '@doqto/shared';
import { http } from 'msw';
import * as db from './db';
import { apiError, ok, unauthenticated, url } from './respond';

/**
 * Demo status: the doctor steps through a day, one step a minute, so a demo can watch the
 * patient screens change without a console. The token grows during the in-clinic steps.
 */
const STEPS: readonly DoctorState[] = [
  'in_clinic',
  'running_late',
  'on_break',
  'in_clinic',
  'done_for_day',
];

function minuteStep(now: number) {
  const minute = Math.floor(now / 60_000);
  return { minute, step: minute % STEPS.length };
}

export function mockDoctorStatus(doctorId: string, now = Date.now()): DoctorStatus {
  const { minute, step } = minuteStep(now);
  const state = STEPS[step]!;
  const seeing = state !== 'done_for_day';
  const late = state === 'running_late' ? 25 : 0;
  return {
    doctorId,
    clinicId: null,
    date: new Date(now + 5.5 * 3_600_000).toISOString().slice(0, 10),
    state,
    delayMinutes: late,
    etaAt: late ? new Date(now + late * 60_000).toISOString() : null,
    message: state === 'on_break' ? 'Back in 15 minutes' : null,
    currentToken: seeing ? 2 + (minute % 6) : 9,
    queueLength: seeing ? 5 - (minute % 5) : 0,
    updatedAt: new Date(Math.floor(now / 60_000) * 60_000).toISOString(),
  };
}

export const handlersStatus = [
  http.get(url('/doctors/:id/status'), ({ params }) => {
    const id = String(params.id);
    if (!db.mockPublicProfile(id)) return apiError(404, 'NOT_FOUND', 'Doctor not found');
    return ok(DoctorStatusSchema, mockDoctorStatus(db.mockPublicProfile(id)!.id));
  }),

  http.get(url('/appointments/:id/position'), ({ params }) => {
    const user = db.sessionUser();
    if (!user) return unauthenticated();
    const appt = db.appointmentById(String(params.id));
    if (!appt || appt.userId !== user.id) {
      return apiError(404, 'NOT_FOUND', 'Appointment not found');
    }
    const now = Date.now();
    const doc = mockDoctorStatus(appt.doctorId, now);
    const open = appt.status === 'checked_in' || appt.status === 'in_consult';
    const token = appt.queueToken ?? (open ? 7 : null);
    const ahead = open
      ? appt.status === 'in_consult'
        ? 0
        : Math.max(0, 4 - (Math.floor(now / 60_000) % 5))
      : null;
    return ok(AppointmentPositionSchema, {
      appointmentId: appt.id,
      status: appt.status,
      queueToken: token,
      currentToken:
        open && token !== null && ahead !== null ? Math.max(0, token - ahead - 1) : null,
      tokensAhead: ahead,
      estimatedWaitMinutes:
        open && ahead !== null && appt.status === 'checked_in' && ahead > 0
          ? { min: Math.round(ahead * 8 * 0.8), max: Math.round(ahead * 8 * 1.2) }
          : null,
      doctorState: doc.state,
      delayMinutes: doc.delayMinutes,
      updatedAt: new Date(now).toISOString(),
    });
  }),
];
