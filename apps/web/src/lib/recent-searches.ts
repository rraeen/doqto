/**
 * The last few searches, kept on this phone only (never sent anywhere, never tied to the account)
 * so a patient can repeat one in a tap. Where "near me" was used is not kept: that is a place.
 */
export interface RecentSearch {
  city: string;
  specialty: string;
  q: string;
}

export const RECENT_SEARCHES_KEY = 'doqto_recent_searches';
export const RECENT_SEARCHES_MAX = 5;

const CHANGED = 'doqto:recent-searches';

/** For `useSyncExternalStore`: the stored text (a string, so it compares by value). */
export function recentSearchesSnapshot(): string {
  try {
    return localStorage.getItem(RECENT_SEARCHES_KEY) ?? '[]';
  } catch {
    return '[]';
  }
}
export function subscribeRecentSearches(onChange: () => void): () => void {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}
const announce = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED));
};

const clean = (s: unknown, max: number) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
const same = (a: RecentSearch, b: RecentSearch) =>
  a.city.toLowerCase() === b.city.toLowerCase() &&
  a.specialty === b.specialty &&
  a.q.toLowerCase() === b.q.toLowerCase();

/** What is stored, made safe: anything that is not a search is dropped. */
export function readRecentSearches(
  storage: Pick<Storage, 'getItem'> = localStorage,
): RecentSearch[] {
  try {
    const raw: unknown = JSON.parse(storage.getItem(RECENT_SEARCHES_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    const out: RecentSearch[] = [];
    for (const item of raw) {
      const r = item as Partial<RecentSearch> | null;
      const search = {
        city: clean(r?.city, 80),
        specialty: clean(r?.specialty, 40),
        q: clean(r?.q, 60),
      };
      if ((search.city || search.specialty || search.q) && !out.some((o) => same(o, search))) {
        out.push(search);
      }
    }
    return out.slice(0, RECENT_SEARCHES_MAX);
  } catch {
    return [];
  }
}

/** Puts a search first (moving it up if it was there). An empty search is not kept. */
export function rememberSearch(
  search: RecentSearch,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): RecentSearch[] {
  const next = {
    city: clean(search.city, 80),
    specialty: clean(search.specialty, 40),
    q: clean(search.q, 60),
  };
  if (!next.city && !next.specialty && !next.q) return readRecentSearches(storage);
  const list = [next, ...readRecentSearches(storage).filter((r) => !same(r, next))].slice(
    0,
    RECENT_SEARCHES_MAX,
  );
  try {
    storage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list));
    announce();
  } catch {
    // Storage full or blocked (private mode): the list simply is not kept.
  }
  return list;
}

export function clearRecentSearches(storage: Pick<Storage, 'removeItem'> = localStorage): void {
  try {
    storage.removeItem(RECENT_SEARCHES_KEY);
    announce();
  } catch {
    // Nothing to clear.
  }
}
