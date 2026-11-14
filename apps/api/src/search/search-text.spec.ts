import { searchTokens, specialtyKeysFor, wordStart } from './search-text';

describe('search words', () => {
  it('splits on spaces and commas, lower-cases, and keeps at most six words', () => {
    expect(searchTokens('  Civil Lines,Bareilly ')).toEqual(['civil', 'lines', 'bareilly']);
    expect(searchTokens('a b c d e f g h')).toHaveLength(6);
    expect(searchTokens('   ')).toEqual([]);
  });

  it('matches the start of a word, in any case, and never the middle', () => {
    expect(wordStart('sharma').test("Dr Sharma's Clinic")).toBe(true);
    expect(wordStart('civil').test('Civil Lines')).toBe(true);
    expect(wordStart('lines').test('Civil Lines')).toBe(true);
    expect(wordStart('arma').test('Sharma')).toBe(false);
  });

  it('treats special characters as text, never as a pattern', () => {
    expect(wordStart('.*').test('Sharma Clinic')).toBe(false);
    expect(wordStart('(').test('Sharma Clinic')).toBe(false);
    expect(() => wordStart('[a-')).not.toThrow();
  });

  it('knows a speciality by its name, Hindi name or an everyday word', () => {
    expect(specialtyKeysFor('cardio')).toContain('cardiology');
    expect(specialtyKeysFor('heart')).toEqual(['cardiology']);
    expect(specialtyKeysFor('skin')).toEqual(['dermatology']);
    expect(specialtyKeysFor('child')).toContain('paediatrics');
    expect(specialtyKeysFor('हृदय')).toEqual(['cardiology']);
    expect(specialtyKeysFor('zzz')).toEqual([]);
  });
});
