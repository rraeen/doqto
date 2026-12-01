/**
 * Is a shop open now (PH-31)? Opening hours are IST wall-clock (UTC+5:30, no daylight saving),
 * `day` 0 is Sunday. A session is open from its start up to, but not including, its end. The
 * latest end the clock allows is 23:59, and that minute stays open: there is no 24:00. Sessions
 * that touch (13:00 end, 13:00 start) are one stretch.
 */
const IST_OFFSET_MIN = 330;
const DAY_MIN = 24 * 60;

export interface HoursBlock {
  day: number;
  start: string;
  end: string;
}

const minutesOf = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** 23:59 is the last representable end, so it includes that minute. Every earlier end is exclusive. */
const exclusiveEnd = (endMinute: number): number =>
  endMinute >= DAY_MIN - 1 ? DAY_MIN : endMinute;
const timeOf = (m: number): string =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Day of week (0 Sunday) and minutes since midnight, in IST. */
export function istParts(now: Date): { day: number; minute: number } {
  const shifted = new Date(now.getTime() + IST_OFFSET_MIN * 60_000);
  return { day: shifted.getUTCDay(), minute: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() };
}

export interface OpenState {
  /** Inside a session today. Says nothing about the shop's own open switch. */
  withinHours: boolean;
  /** IST `HH:mm` the current stretch ends (when `withinHours`). */
  closesAt: string | null;
  /** The next time a session starts after `now`, as an instant (when not `withinHours`). */
  nextOpenAt: Date | null;
}

export function hoursState(hours: readonly HoursBlock[], now: Date): OpenState {
  const { day, minute } = istParts(now);
  const today = hours
    .filter((b) => b.day === day)
    .map((b) => ({ s: minutesOf(b.start), e: minutesOf(b.end) }))
    .sort((a, b) => a.s - b.s);

  const current = today.find((b) => b.s <= minute && minute < exclusiveEnd(b.e));
  if (current) {
    let end = current.e;
    for (const b of today) if (b.s <= end && b.e > end) end = b.e;
    return { withinHours: true, closesAt: timeOf(end), nextOpenAt: null };
  }

  // The next start, today after now or on one of the next 7 days.
  const midnightIst =
    now.getTime() - minute * 60_000 - (now.getUTCSeconds() * 1000 + now.getUTCMilliseconds());
  for (let ahead = 0; ahead <= 7; ahead += 1) {
    const d = (day + ahead) % 7;
    const starts = hours
      .filter((b) => b.day === d)
      .map((b) => minutesOf(b.start))
      .filter((s) => ahead > 0 || s > minute)
      .sort((a, b) => a - b);
    if (starts.length > 0) {
      return {
        withinHours: false,
        closesAt: null,
        nextOpenAt: new Date(midnightIst + ahead * DAY_MIN * 60_000 + starts[0]! * 60_000),
      };
    }
  }
  return { withinHours: false, closesAt: null, nextOpenAt: null };
}
