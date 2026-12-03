/** A weekly session. `day` is 0 Sunday … 6 Saturday, in India time. */
export interface LabHoursSession {
  day: number;
  start: string;
  end: string;
}

export type LabDayWindow = 'morning' | 'afternoon' | 'evening';

/** The part of the day each booking window covers. A window is offered only when it sits inside the hours. */
export const LAB_WINDOW_SPAN: Record<LabDayWindow, { start: string; end: string }> = {
  morning: { start: '08:00', end: '12:00' },
  afternoon: { start: '12:00', end: '16:00' },
  evening: { start: '16:00', end: '20:00' },
};

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** Weekday of an IST calendar date. India has no daylight saving, so noon IST is a safe anchor. */
export function weekdayOf(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1, 6, 30)).getUTCDay();
}

/**
 * Whether this window falls inside the lab's hours that day.
 * No hours saved yet means every window is open, so a lab is not closed by accident.
 */
export function windowInsideHours(
  hours: readonly LabHoursSession[],
  isoDate: string,
  window: LabDayWindow,
): boolean {
  if (hours.length === 0) return true;
  const span = LAB_WINDOW_SPAN[window];
  const start = minutes(span.start);
  const end = minutes(span.end);
  const day = weekdayOf(isoDate);
  return hours.some(
    (s) => s.day === day && minutes(s.start) <= start && minutes(s.end) >= end,
  );
}

/** Six-digit PIN codes written in an address. */
export function pinsIn(address: string): string[] {
  return [...address.matchAll(/(?:^|\D)([1-9]\d{5})(?!\d)/g)].map((m) => m[1]!);
}

/** Home collection is allowed when the address contains one PIN the lab serves. */
export function addressInPins(address: string, pins: readonly string[]): boolean {
  if (pins.length === 0) return false;
  const found = new Set(pinsIn(address));
  return pins.some((p) => found.has(p));
}
