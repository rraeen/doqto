import { LAB_WINDOW_SPAN, windowInsideHours, type LabHoursSession } from '@doqto/shared';

/** The days and windows a patient may pick, shared by the booking form and the change form. */
export const LAB_DAY_WINDOWS = ['morning', 'afternoon', 'evening'] as const;
export type LabDayChoice = (typeof LAB_DAY_WINDOWS)[number];
export const LAB_BOOK_AHEAD_DAYS = 30;

export const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
export const plusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The windows inside the lab's hours that day. */
export const openLabWindows = (hours: readonly LabHoursSession[], date: string) =>
  LAB_DAY_WINDOWS.filter((w) => windowInsideHours(hours, date, w));

/** Whether the window still starts at least the lab's notice time from now (India time). */
export function hasLabNotice(
  date: string,
  window: LabDayChoice,
  noticeHours: number,
  now = Date.now(),
): boolean {
  const starts = Date.parse(`${date}T${LAB_WINDOW_SPAN[window].start}:00+05:30`);
  return starts - now >= noticeHours * 3_600_000;
}
