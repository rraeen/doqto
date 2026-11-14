/**
 * What a doctor's public reply may not contain (TDD 5.6): a phone number, or the reviewer's name.
 * A doctor naming a patient or giving contact details in public is an ethics and DPDP problem,
 * so the reply form refuses these and says why.
 */
export type ReplyCheck = { ok: true } | { ok: false; reason: 'phone' | 'name' };

/** A name this short is too common a word to block (`Al`, `Jo`). */
const MIN_NAME_LENGTH = 3;

const hasPhoneNumber = (text: string): boolean => {
  // Any run of digits (allowing spaces, dashes, dots, a leading +) with ten or more digits.
  for (const run of text.match(/\+?\d[\d\s\-.]{8,}\d/g) ?? []) {
    if (run.replace(/\D/g, '').length >= 10) return true;
  }
  return false;
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `reviewerName` is the public form, first name and last initial (`Asha D.`). */
export function checkReply(text: string, reviewerName: string | null | undefined): ReplyCheck {
  if (hasPhoneNumber(text)) return { ok: false, reason: 'phone' };
  const first = (reviewerName ?? '').trim().split(/\s+/)[0] ?? '';
  if (first.length >= MIN_NAME_LENGTH && first !== 'Patient') {
    // Whole word, any case. `\b` is ASCII-only, so names in other scripts use plain spaces.
    const word = new RegExp(`(^|[^\\p{L}\\p{N}])${escape(first)}($|[^\\p{L}\\p{N}])`, 'iu');
    if (word.test(text)) return { ok: false, reason: 'name' };
  }
  return { ok: true };
}
