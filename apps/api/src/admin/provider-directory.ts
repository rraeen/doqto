/**
 * Parts shared by the team's provider lists (AD-01 doctors; AD-02 clinics): the search box, and
 * which provider accounts a typed phone number belongs to.
 */
export const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const containing = (s: string): RegExp => new RegExp(escapeRegex(s), 'i');

/** The digits of a search that looks like (part of) a phone number, else null. */
export function phoneDigits(q: string): string | null {
  const bare = q.replace(/[\s()-]/g, '');
  return /^\+?\d{4,15}$/.test(bare) ? bare.replace(/^\+/, '') : null;
}
