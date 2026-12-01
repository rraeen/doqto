import { hoursState, istParts } from './pharmacy-hours';

// IST = UTC + 5:30. 2026-11-30 is a Monday (day 1).
const ist = (iso: string): Date => new Date(`${iso}+05:30`);
const week = [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '09:00', end: '21:00' }));

describe('hoursState (IST)', () => {
  it('reads IST day and minute from an instant', () => {
    expect(istParts(new Date('2026-11-29T20:00:00Z'))).toEqual({ day: 1, minute: 90 }); // 01:30 Mon IST
  });

  it('is open from the start minute up to, not including, the end minute', () => {
    expect(hoursState(week, ist('2026-11-30T08:59:00')).withinHours).toBe(false);
    expect(hoursState(week, ist('2026-11-30T09:00:00')).withinHours).toBe(true);
    expect(hoursState(week, ist('2026-11-30T20:59:59')).withinHours).toBe(true);
    expect(hoursState(week, ist('2026-11-30T21:00:00')).withinHours).toBe(false);
  });

  it('stays open through 23:59, the latest time a session can end', () => {
    const allDay = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '23:59' }));
    const at = hoursState(allDay, ist('2026-11-30T23:59:30'));
    expect(at.withinHours).toBe(true);
    expect(at.closesAt).toBe('23:59');
  });

  it('says when it closes', () => {
    expect(hoursState(week, ist('2026-11-30T12:00:00')).closesAt).toBe('21:00');
  });

  it('joins sessions that touch', () => {
    const split = [
      { day: 1, start: '09:00', end: '13:00' },
      { day: 1, start: '13:00', end: '21:00' },
    ];
    expect(hoursState(split, ist('2026-11-30T12:59:00')).closesAt).toBe('21:00');
    expect(hoursState(split, ist('2026-11-30T13:00:00')).withinHours).toBe(true);
  });

  it('a gap between sessions is closed, and opens at the next start', () => {
    const split = [
      { day: 1, start: '09:00', end: '13:00' },
      { day: 1, start: '16:00', end: '21:00' },
    ];
    const s = hoursState(split, ist('2026-11-30T14:00:00'));
    expect(s.withinHours).toBe(false);
    expect(s.nextOpenAt?.toISOString()).toBe(ist('2026-11-30T16:00:00').toISOString());
  });

  it('after closing the next opening is tomorrow; Sunday is closed, so Saturday night opens Monday', () => {
    expect(hoursState(week, ist('2026-11-30T22:00:00')).nextOpenAt?.toISOString()).toBe(
      ist('2026-12-01T09:00:00').toISOString(),
    );
    // Saturday 2026-12-05 22:00 -> Sunday has no hours -> Monday 09:00.
    expect(hoursState(week, ist('2026-12-05T22:00:00')).nextOpenAt?.toISOString()).toBe(
      ist('2026-12-07T09:00:00').toISOString(),
    );
  });

  it('a late evening UTC time is already the next IST day', () => {
    // 2026-11-30 19:00 UTC = 2026-12-01 00:30 IST (Tuesday), before opening.
    const s = hoursState(week, new Date('2026-11-30T19:00:00Z'));
    expect(s.withinHours).toBe(false);
    expect(s.nextOpenAt?.toISOString()).toBe(ist('2026-12-01T09:00:00').toISOString());
  });

  it('no hours at all is never open and has no next opening', () => {
    expect(hoursState([], ist('2026-11-30T12:00:00'))).toEqual({
      withinHours: false,
      closesAt: null,
      nextOpenAt: null,
    });
  });
});
