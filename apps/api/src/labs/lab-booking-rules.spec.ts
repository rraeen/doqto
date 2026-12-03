import { bookingIssue, requestsPaused } from './lab-booking-rules';

const open = {
  homeCollection: true,
  homePins: ['411001'],
  hours: [{ day: 2, start: '08:00', end: '20:00' }],
  closedDates: ['2026-12-08'],
  capacity: { morning: 1, afternoon: null, evening: null },
  noticeHours: 2,
  paused: false,
};

// 2026-12-01 is a Tuesday (day 2). 06:00 IST is before the morning window.
const early = new Date('2026-12-01T00:30:00.000Z');

describe('lab booking rules', () => {
  it('refuses a paused lab until the resume date', () => {
    expect(requestsPaused({ paused: true }, early)).toBe(true);
    expect(requestsPaused({ paused: true, resumeOn: '2026-12-01' }, early)).toBe(false);
    expect(
      bookingIssue({ ...open, paused: true }, { mode: 'lab', date: '2026-12-01', window: 'morning' }, 0, early),
    ).toMatchObject({ path: 'date' });
  });

  it('allows only windows inside the hours, and not on a closed date', () => {
    expect(
      bookingIssue(open, { mode: 'lab', date: '2026-12-01', window: 'morning' }, 0, early),
    ).toBeNull();
    expect(
      bookingIssue(open, { mode: 'lab', date: '2026-12-02', window: 'morning' }, 0, early)?.path,
    ).toBe('window');
    expect(
      bookingIssue(open, { mode: 'lab', date: '2026-12-08', window: 'morning' }, 0, early)?.path,
    ).toBe('date');
  });

  it('keeps a full window closed and asks for notice', () => {
    expect(
      bookingIssue(open, { mode: 'lab', date: '2026-12-01', window: 'morning' }, 1, early)?.message,
    ).toMatch(/fully booked/);
    const late = new Date('2026-12-01T02:30:00.000Z'); // 08:00 IST
    expect(
      bookingIssue(open, { mode: 'lab', date: '2026-12-01', window: 'morning' }, 0, late)?.message,
    ).toMatch(/2 hours/);
  });

  it('limits home collection to the PIN codes the lab serves', () => {
    expect(
      bookingIssue(
        open,
        { mode: 'home', date: '2026-12-01', window: 'afternoon', address: '12 MG Road, Pune 411001' },
        0,
        early,
      ),
    ).toBeNull();
    expect(
      bookingIssue(
        open,
        { mode: 'home', date: '2026-12-01', window: 'afternoon', address: '12 MG Road, Pune 400001' },
        0,
        early,
      )?.path,
    ).toBe('address');
  });
});
