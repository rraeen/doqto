import { SPECIALTIES, type SpecialtyKey } from '@doqto/shared';

/** The most words of a search a patient can combine (each narrows the result). */
export const SEARCH_TOKENS_MAX = 6;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The words of a free-text search: lower case, split on spaces and commas, at most
 * `SEARCH_TOKENS_MAX` words of at most 30 characters. Special characters are kept as text.
 */
export function searchTokens(q: string): string[] {
  return q
    .toLowerCase()
    .split(/[\s,]+/)
    .map((t) => t.trim().slice(0, 30))
    .filter(Boolean)
    .slice(0, SEARCH_TOKENS_MAX);
}

/**
 * Matches `token` at the start of any word: "sharma" finds "Dr Sharma's Clinic" and "civil" finds
 * "Civil Lines", but "arma" does not find "Sharma". The token is escaped, so `.*` or `(` are plain
 * text and never a pattern.
 */
export function wordStart(token: string): RegExp {
  return new RegExp(`(^|[\\s.,'()/-])${escapeRegex(token)}`, 'i');
}

/** Everyday words people type for a speciality, besides its official name. */
const ALIASES: Partial<Record<SpecialtyKey, string[]>> = {
  general_physician: ['family', 'gp', 'fever', 'doctor', 'physician', 'general'],
  paediatrics: ['child', 'children', 'kids', 'baby', 'pediatric', 'pediatrician'],
  gynaecology: ['women', 'pregnancy', 'maternity', 'gynecologist', 'gynecology', 'lady'],
  dermatology: ['skin', 'hair', 'acne'],
  orthopaedics: ['bone', 'bones', 'joint', 'joints', 'orthopedic', 'fracture'],
  ent: ['ear', 'nose', 'throat'],
  cardiology: ['heart'],
  neurology: ['brain', 'nerve', 'nerves'],
  psychiatry: ['mental', 'psychologist', 'depression'],
  gastroenterology: ['stomach', 'liver', 'digestion'],
  pulmonology: ['lung', 'lungs', 'chest', 'asthma'],
  urology: ['urine', 'prostate'],
  nephrology: ['kidney', 'kidneys', 'dialysis'],
  endocrinology: ['diabetes', 'diabetic', 'sugar', 'thyroid', 'hormone'],
  general_surgery: ['surgery', 'surgeon'],
  physiotherapy: ['physio'],
};

/** Specialities a search word can mean: by its English or Hindi name, its key, or a common word. */
export function specialtyKeysFor(token: string): SpecialtyKey[] {
  const rx = wordStart(token);
  return SPECIALTIES.filter(
    (s) =>
      rx.test(s.en) ||
      rx.test(s.hi) ||
      rx.test(s.key.replace(/_/g, ' ')) ||
      (ALIASES[s.key] ?? []).some((a) => rx.test(a)),
  ).map((s) => s.key);
}
