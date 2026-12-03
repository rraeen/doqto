import {
  LAB_WINDOW_SPAN,
  addressInPins,
  windowInsideHours,
  type LabHoursSession,
  type LabWindow,
} from '@doqto/shared';
import { istDate, istDateTime } from '../common/time/ist';

/** Statuses that still hold a place in a window (an online booking holds it while being paid). */
export const LAB_SLOT_STATUSES = [
  'payment_pending',
  'requested',
  'accepted',
  'sample_collected',
  'processing',
  'report_ready',
  'completed',
] as const;

export interface BookableLab {
  homeCollection: boolean;
  homePins?: string[];
  hours?: LabHoursSession[];
  closedDates?: string[];
  capacity?: {
    morning?: number | null;
    afternoon?: number | null;
    evening?: number | null;
  } | null;
  noticeHours?: number;
  paused?: boolean;
  resumeOn?: string | null;
}

export interface BookingWish {
  mode: 'lab' | 'home';
  date: string;
  window: LabWindow;
  address?: string;
}

export interface BookingIssue {
  path: string;
  message: string;
}

/** True while the lab is not taking new requests. A resume date opens the lab on that day. */
export function requestsPaused(
  lab: { paused?: boolean; resumeOn?: string | null },
  now = new Date(),
): boolean {
  if (!lab.paused) return false;
  if (lab.resumeOn && istDate(now) >= lab.resumeOn) return false;
  return true;
}

/**
 * Why this request cannot be taken, or null when it can.
 * `taken` is how many bookings already hold this date and window.
 */
export function bookingIssue(
  lab: BookableLab,
  wish: BookingWish,
  taken: number,
  now = new Date(),
): BookingIssue | null {
  if (requestsPaused(lab, now)) {
    return {
      path: 'date',
      message: 'This lab is not taking new requests',
    };
  }
  if ((lab.closedDates ?? []).includes(wish.date)) {
    return { path: 'date', message: 'The lab is closed that day' };
  }
  if (!windowInsideHours(lab.hours ?? [], wish.date, wish.window)) {
    return { path: 'window', message: 'The lab is not open in that part of the day' };
  }
  const notice = lab.noticeHours ?? 2;
  const opens = istDateTime(wish.date, LAB_WINDOW_SPAN[wish.window].start);
  if (opens.getTime() - now.getTime() < notice * 3_600_000) {
    return {
      path: 'window',
      message: `Book at least ${notice} hours before the window starts`,
    };
  }
  const limit = lab.capacity?.[wish.window];
  if (limit != null && taken >= limit) {
    return { path: 'window', message: 'That time is fully booked' };
  }
    if (wish.mode === 'home') {
      if (!lab.homeCollection) {
        return { path: 'mode', message: 'Home collection is not available' };
      }
      const pins = lab.homePins ?? [];
      if (pins.length > 0 && !addressInPins(wish.address ?? '', pins)) {
        return {
          path: 'address',
          message: 'Home collection is only inside the PIN codes this lab serves',
        };
      }
    }
  return null;
}
