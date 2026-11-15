import { checkReply } from './reply-guard';

describe('doctor reply guard (TDD 5.6)', () => {
  it('lets an ordinary thank-you through', () => {
    expect(checkReply('Thank you for the feedback. We are glad it helped.', 'Asha D.')).toEqual({
      ok: true,
    });
  });

  it('blocks a phone number, however it is written', () => {
    for (const text of [
      'Call me on 98765 43210 please',
      'Reach us: +91 98765-43210',
      'my number is 9876543210',
    ]) {
      expect(checkReply(text, 'Asha D.')).toEqual({ ok: false, reason: 'phone' });
    }
  });

  it("blocks the reviewer's first name as a whole word, in any case", () => {
    expect(checkReply('Thanks Asha, see you soon', 'Asha D.')).toEqual({
      ok: false,
      reason: 'name',
    });
    expect(checkReply('THANK YOU ASHA', 'Asha D.')).toEqual({ ok: false, reason: 'name' });
    // A longer word that merely contains the name is fine.
    expect(checkReply('Ashamed to say the wait was long; sorry.', 'Asha D.')).toEqual({ ok: true });
  });

  it('ignores very short names and a missing name', () => {
    expect(checkReply('Thanks Al, glad to help', 'Al K.')).toEqual({ ok: true });
    expect(checkReply('Thank you', null)).toEqual({ ok: true });
    expect(checkReply('Thank you', 'Patient')).toEqual({ ok: true });
  });
});
