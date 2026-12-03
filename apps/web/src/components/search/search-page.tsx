'use client';

import type { DoctorListItem, SpecialtyKey } from '@doqto/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Heart,
  MapPin,
  Search,
  SearchX,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { PageTitle } from '@/components/shell/page';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { useT } from '@/i18n/provider';
import { searchApi } from '@/lib/api/lazy';
import { authErrorMessage } from '@/lib/api/messages';
import { PILOT_CITIES } from '@/lib/cities';
import type { DoctorSearchParams } from '@/lib/api/doctors';
import { formatRupees } from '@/lib/money';
import {
  clearRecentSearches,
  readRecentSearches,
  recentSearchesSnapshot,
  rememberSearch,
  subscribeRecentSearches,
  type RecentSearch,
} from '@/lib/recent-searches';
import {
  activeFilterCount,
  NO_FILTERS,
  readFilters,
  toApiParams,
  writeFilters,
  type SearchFilters,
} from '@/lib/search-filters';
import { DoctorCard, formatDistance } from './doctor-card';
import { FacilitiesGroup } from './facilities-group';
import { LabsGroup } from './labs-group';
import { FiltersSheet } from './filters-sheet';

// Kept here too: other modules and tests import it from the search page.
export { formatDistance };

interface Coords {
  lat: number;
  lng: number;
}

/** The contract's India bounds (`LatLngSchema`); outside them the API answers 400. */
function inIndia({ lat, lng }: Coords) {
  return lat >= 6 && lat <= 38 && lng >= 68 && lng <= 98;
}

export function SearchPage({
  specialties,
  photoHost,
}: {
  specialties: { key: string; label: string }[];
  photoHost: string | null;
}) {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const labels = Object.fromEntries(specialties.map((s) => [s.key, s.label]));

  const urlCity = params.get('city') ?? '';
  const urlSpecialty = params.get('specialty') ?? '';
  const urlQ = params.get('q') ?? '';
  const nearOn = params.get('near') === '1';
  const forLabs = params.get('for') === 'labs';
  const filters = readFilters(params);

  // The boxes start from the link (a shared or reloaded search) and drive it from then on. No city
  // is remembered or assumed: leave it empty to search every city.
  const [city, setCity] = useState(urlCity);
  const [specialty, setSpecialty] = useState(urlSpecialty);
  const [q, setQ] = useState(urlQ);
  const [coords, setCoords] = useState<Coords | null>(null);
  const [locating, setLocating] = useState(false);

  const go = (next: {
    city?: string;
    specialty?: string;
    q?: string;
    near?: boolean;
    filters?: SearchFilters;
    forLabs?: boolean;
  }) => {
    const sp = new URLSearchParams();
    const labsMode = next.forLabs ?? forLabs;
    const c = (next.city ?? city).trim();
    const n = (next.q ?? q).trim();
    if (c) sp.set('city', c);
    if (n.length >= 2) sp.set('q', n);
    if (labsMode) {
      sp.set('for', 'labs');
    } else {
      const s = next.specialty ?? specialty;
      if (s) sp.set('specialty', s);
      const near = next.near ?? nearOn;
      if (near) sp.set('near', '1');
      const f = next.filters ?? filters;
      writeFilters(sp, near || f.sort !== 'nearest' ? f : { ...f, sort: 'best' });
    }
    router.replace(`/search${sp.size ? `?${sp}` : ''}`, { scroll: false });
  };

  const fallBackToCity = (message: string) => {
    toast(message);
    setCoords(null);
    go({ near: false });
  };

  const locate = () => {
    if (!('geolocation' in navigator)) {
      fallBackToCity(t('search.nearMeDenied'));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const c = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (!inIndia(c)) {
          fallBackToCity(t('search.nearMeDenied'));
          return;
        }
        setCoords(c);
        go({ near: true });
      },
      () => {
        setLocating(false);
        fallBackToCity(t('search.nearMeDenied'));
      },
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 5 * 60_000 },
    );
  };

  // `near=1` in a shared or reloaded URL: ask for the location again (coordinates stay off the URL).
  const asked = useRef(false);
  useEffect(() => {
    if (nearOn && !coords && !asked.current) {
      asked.current = true;
      locate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the URL asks for near me
  }, [nearOn]);

  // The boxes drive the link: a moment after the city, specialty or name changes, the search is
  // applied, so what is typed always wins over what the link said.
  const name = q.trim().length >= 2 ? q.trim() : '';
  useEffect(() => {
    if (
      city.trim().toLowerCase() === urlCity.toLowerCase() &&
      specialty === urlSpecialty &&
      name === urlQ
    ) {
      return;
    }
    const id = setTimeout(() => go({}), 500);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `go` only reads the values listed
  }, [city, name, specialty, urlCity, urlSpecialty, urlQ]);

  // Every box is optional: with none filled in, the page lists every doctor, a page at a time.
  // (With Near me on, wait for the location.)
  const query: DoctorSearchParams | null = forLabs
    ? null
    : nearOn
    ? coords
      ? {
          near: `${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}`,
          ...(urlSpecialty ? { specialty: urlSpecialty as SpecialtyKey } : {}),
          ...(urlQ.length >= 2 ? { q: urlQ } : {}),
          ...toApiParams(filters, true),
        }
      : null
    : {
        ...(urlCity ? { city: urlCity } : {}),
        ...(urlSpecialty ? { specialty: urlSpecialty as SpecialtyKey } : {}),
        ...(urlQ.length >= 2 ? { q: urlQ } : {}),
        ...toApiParams(filters, false),
      };

  // Remember what was searched, on this phone only, so it can be repeated in a tap.
  const storedRecent = useSyncExternalStore(
    subscribeRecentSearches,
    recentSearchesSnapshot,
    () => '[]',
  );
  const recent = useMemo(() => readRecentSearches({ getItem: () => storedRecent }), [storedRecent]);
  useEffect(() => {
    if (urlCity || urlSpecialty || urlQ.length >= 2) {
      rememberSearch({ city: urlCity, specialty: urlSpecialty, q: urlQ.length >= 2 ? urlQ : '' });
    }
  }, [urlCity, urlSpecialty, urlQ]);
  // Hospitals and clinics are found by name or city; the doctor-only choices (speciality, fee,
  // language, near me) mean the patient is looking for a doctor, so the group stays out of the way.
  const showPlaces =
    !forLabs &&
    !nearOn &&
    !urlSpecialty &&
    activeFilterCount(filters) === 0 &&
    (Boolean(urlCity) || urlQ.length >= 2);
  const searching = Boolean(urlCity || urlSpecialty || urlQ.length >= 2 || nearOn);

  return (
    <div className="space-y-4 lg:grid lg:grid-cols-[340px_1fr] lg:items-start lg:gap-x-8 lg:gap-y-2 lg:space-y-0">
      <div className="lg:col-span-2">
        <div className="flex items-center justify-between gap-3">
          <PageTitle>{forLabs ? t('search.labsTitle') : t('search.title')}</PageTitle>
          <Link
            href="/saved"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline"
          >
            <Heart className="size-4" aria-hidden />
            {t('search.savedDoctors')}
          </Link>
        </div>
        <div role="group" aria-label={t('search.lookingFor')} className="mt-3 flex gap-2">
          <Button
            type="button"
            variant={forLabs ? 'outline' : 'secondary'}
            aria-pressed={!forLabs}
            onClick={() => go({ forLabs: false })}
          >
            {t('search.forDoctors')}
          </Button>
          <Button
            type="button"
            variant={forLabs ? 'secondary' : 'outline'}
            aria-pressed={forLabs}
            onClick={() => {
              setSpecialty('');
              setCoords(null);
              go({ forLabs: true, specialty: '', near: false });
            }}
          >
            {t('search.forLabs')}
          </Button>
        </div>
      </div>
      <form
        role="search"
        className="space-y-3 lg:neu-card lg:sticky lg:top-24 lg:rounded-xl lg:p-5"
        onSubmit={(e) => {
          e.preventDefault();
          setCoords(null);
          go({ near: false });
        }}
      >
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
          <label className="space-y-1">
            <span className="text-sm font-medium">{t('search.cityLabel')}</span>
            <Input
              list="doqto-cities"
              value={city}
              maxLength={80}
              placeholder={t('search.cityPlaceholder')}
              autoComplete="address-level2"
              onChange={(e) => setCity(e.target.value)}
            />
          </label>
          {!forLabs && (
            <label className="space-y-1">
              <span className="text-sm font-medium">{t('search.specialtyLabel')}</span>
              <select
                className="neu-inset h-tap w-full rounded-2xl border-0 px-4 text-base focus:outline-none focus:ring-2 focus:ring-brand-500/40"
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
              >
                <option value="">{t('search.anySpecialty')}</option>
                {specialties.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <datalist id="doqto-cities">
          {PILOT_CITIES.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <label className="block space-y-1">
          <span className="text-sm font-medium">
            {forLabs ? t('search.labsNameLabel') : t('search.nameLabel')} ({t('form.optional')})
          </span>
          <Input
            value={q}
            maxLength={60}
            placeholder={forLabs ? t('search.labsNamePlaceholder') : t('search.namePlaceholder')}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <div className={forLabs ? '' : 'grid grid-cols-2 gap-2'}>
          <Button type="submit" className={forLabs ? 'w-full' : undefined}>
            <Search className="size-5" aria-hidden />
            {t('search.search')}
          </Button>
          {!forLabs && (
            <Button
              type="button"
              variant={nearOn && coords ? 'secondary' : 'outline'}
              loading={locating}
              aria-pressed={nearOn && Boolean(coords)}
              onClick={locate}
            >
              <Crosshair className="size-5" aria-hidden />
              {t('search.nearMe')}
            </Button>
          )}
        </div>
      </form>

      <div className="space-y-4">
        {nearOn && coords && (
          <p className="flex items-center gap-1.5 text-sm text-brand-700">
            <MapPin className="size-4" aria-hidden />
            {t('search.nearMeOn')}
          </p>
        )}

        {!searching && recent.length > 0 && (
          <RecentSearches
            items={recent}
            labels={labels}
            onPick={(r) => {
              setCity(r.city);
              setSpecialty(r.specialty);
              setQ(r.q);
              go({ city: r.city, specialty: r.specialty, q: r.q, near: false });
            }}
            onClear={() => {
              clearRecentSearches();
            }}
          />
        )}

        {forLabs ? (
          <LabsGroup city={urlCity} q={urlQ} all />
        ) : (
          showPlaces && (
            <>
              <FacilitiesGroup city={urlCity} q={urlQ.length >= 2 ? urlQ : ''} />
              <LabsGroup
                city={urlCity}
                q={urlQ.length >= 2 ? urlQ : ''}
                onSeeAll={() => {
                  setSpecialty('');
                  setCoords(null);
                  go({ forLabs: true, specialty: '', near: false });
                }}
              />
            </>
          )
        )}

        {query && (
          <ResultControls
            filters={filters}
            canSortNearest={nearOn && Boolean(coords)}
            onChange={(next) => go({ filters: next })}
          />
        )}

        {query && <Results query={query} labels={labels} photoHost={photoHost} />}
      </div>
    </div>
  );
}

/** The last few searches on this phone, one tap to repeat. */
function RecentSearches({
  items,
  labels,
  onPick,
  onClear,
}: {
  items: RecentSearch[];
  labels: Record<string, string>;
  onPick: (r: RecentSearch) => void;
  onClear: () => void;
}) {
  const t = useT();
  return (
    <section aria-label={t('search.recent')} className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink-muted">{t('search.recent')}</h2>
        <button
          type="button"
          onClick={onClear}
          className="min-h-11 px-2 text-sm font-medium text-brand-700 hover:underline"
        >
          {t('search.recentClear')}
        </button>
      </div>
      <ul className="flex flex-wrap gap-2">
        {items.map((r) => {
          const what = [r.q, r.specialty ? (labels[r.specialty] ?? r.specialty) : '', r.city]
            .filter(Boolean)
            .join(' · ');
          return (
            <li key={`${r.city}|${r.specialty}|${r.q}`}>
              <button
                type="button"
                aria-label={t('search.recentItem', { what })}
                onClick={() => onPick(r)}
                className="neu-raised inline-flex min-h-11 max-w-full items-center rounded-full px-4 py-1.5 text-sm font-medium text-ink hover:brightness-105"
              >
                <span className="truncate">{what}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Sort, filters, and the filters in use as chips that can each be taken off. */
function ResultControls({
  filters,
  canSortNearest,
  onChange,
}: {
  filters: SearchFilters;
  canSortNearest: boolean;
  onChange: (next: SearchFilters) => void;
}) {
  const t = useT();
  const chips: { key: string; name: string; clear: Partial<SearchFilters> }[] = [
    ...(filters.maxFee !== null
      ? [
          {
            key: 'fee',
            name: t('search.filter.feeUpTo', { amount: formatRupees(filters.maxFee * 100) }),
            clear: { maxFee: null },
          },
        ]
      : []),
    ...(filters.language
      ? [{ key: 'lang', name: filters.language, clear: { language: null } }]
      : []),
    ...(filters.gender
      ? [{ key: 'gender', name: t(`search.filter.${filters.gender}`), clear: { gender: null } }]
      : []),
    ...(filters.minExperience !== null
      ? [
          {
            key: 'exp',
            name: t('search.filter.experienceUp', { years: filters.minExperience }),
            clear: { minExperience: null },
          },
        ]
      : []),
    ...(filters.availableToday
      ? [{ key: 'today', name: t('search.filter.today'), clear: { availableToday: false } }]
      : []),
  ];
  const sorts = (['best', 'nearest', 'rating', 'fee'] as const).filter(
    (s) => s !== 'nearest' || canSortNearest,
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <span>{t('search.sortLabel')}</span>
          <select
            className="neu-inset h-11 rounded-2xl border-0 px-3 text-base focus:outline-none focus:ring-2 focus:ring-brand-500/40"
            value={sorts.includes(filters.sort) ? filters.sort : 'best'}
            onChange={(e) =>
              onChange({ ...filters, sort: e.target.value as SearchFilters['sort'] })
            }
          >
            {sorts.map((s) => (
              <option key={s} value={s}>
                {t(`search.sort.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <FiltersSheet filters={filters} onApply={onChange} />
        {activeFilterCount(filters) > 0 && (
          <button
            type="button"
            onClick={() => onChange({ ...NO_FILTERS, sort: filters.sort })}
            className="min-h-11 px-2 text-sm font-medium text-brand-700 hover:underline"
          >
            {t('search.filtersClear')}
          </button>
        )}
      </div>
      {chips.length > 0 && (
        <ul aria-label={t('search.filtersActive')} className="flex flex-wrap gap-2">
          {chips.map((c) => (
            <li key={c.key}>
              <button
                type="button"
                aria-label={t('search.removeFilter', { name: c.name })}
                onClick={() => onChange({ ...filters, ...c.clear })}
                className="neu-inset inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-brand-700"
              >
                {c.name}
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Results({
  query,
  labels,
  photoHost,
}: {
  query: DoctorSearchParams;
  labels: Record<string, string>;
  photoHost: string | null;
}) {
  const t = useT();
  const results = useInfiniteQuery({
    queryKey: ['search', query],
    queryFn: ({ pageParam, signal }) =>
      searchApi.searchDoctors({ ...query, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = results;

  if (results.isPending) {
    return (
      <div className="grid gap-4" aria-busy>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-28 w-full" />
        ))}
      </div>
    );
  }
  if (results.isError) {
    return (
      <EmptyState
        title={authErrorMessage(results.error, t)}
        action={
          <Button variant="outline" onClick={() => void results.refetch()}>
            {t('common.retry')}
          </Button>
        }
      />
    );
  }
  const items = results.data.pages.flatMap((p) => p.items);
  if (items.length === 0) {
    return (
      <EmptyState
        icon={SearchX}
        title={t('search.noResults')}
        description={t('search.noResultsBody')}
      />
    );
  }
  return (
    <>
      <VirtualDoctors
        total={results.data.pages[0]?.total ?? items.length}
        items={items}
        labels={labels}
        photoHost={photoHost}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        fetchNextPage={async () => {
          const next = await fetchNextPage();
          return {
            count: next.data?.pages.flatMap((p) => p.items).length ?? 0,
            hasNextPage: next.hasNextPage,
          };
        }}
      />
      <div aria-live="polite" className="py-2 text-center text-sm text-ink-muted">
        {isFetchingNextPage ? (
          t('search.loadingMore')
        ) : hasNextPage ? (
          // Fallback when IntersectionObserver never fires (old WebViews).
          <Button variant="ghost" size="sm" onClick={() => void fetchNextPage()}>
            {t('adminVerify.loadMore')}
          </Button>
        ) : (
          t('search.endOfResults')
        )}
      </div>
    </>
  );
}

/** The API's default page size. */
const PAGE_SIZE = 20;
/** Space the app bar and the count bar take at the top of the screen. */
const SCROLL_PADDING = 150;
/**
 * Only the cards near the screen are in the page, so a long list stays light. Reaching the end
 * loads the next page, so more results appear as you scroll.
 */
function VirtualDoctors({
  total,
  items,
  labels,
  photoHost,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
}: {
  total: number;
  items: DoctorListItem[];
  labels: Record<string, string>;
  photoHost: string | null;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => Promise<{ count: number; hasNextPage: boolean }>;
}) {
  const t = useT();
  const rows = items.length; // one card per row
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const listRef = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => setMargin(listRef.current?.offsetTop ?? 0), []);

  const virtualizer = useWindowVirtualizer({
    count: rows,
    // Close to the real card height (about 220 px wide, 270 px on a phone) so jumping to a page lands
    // right: rows not yet on screen have no measurement, only this guess.
    estimateSize: () => (typeof window !== 'undefined' && window.innerWidth < 640 ? 270 : 220),
    overscan: 4,
    scrollMargin: margin,
    scrollPaddingStart: SCROLL_PADDING,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const lastRow = virtualRows[virtualRows.length - 1]?.index ?? -1;

  useEffect(() => {
    if (lastRow >= rows - 2 && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [lastRow, rows, hasNextPage, isFetchingNextPage, fetchNextPage]);

  // The page the top of the screen is on: results arrive 20 at a time, so page n starts at 20(n-1).
  // Rows under the sticky bars at the top do not count: the first row below them is the current one.
  const below = (virtualizer.scrollOffset ?? 0) + SCROLL_PADDING;
  const firstRow = virtualRows.find((r) => r.end > below)?.index ?? virtualRows[0]?.index ?? 0;
  // At the very end the last page may be too short to reach the top of the screen: count it then.
  const atEnd = !hasNextPage && (virtualizer.range?.endIndex ?? 0) >= rows - 1;
  const pageRow = atEnd ? rows - 1 : firstRow;
  const page = Math.min(pages, Math.floor(pageRow / PAGE_SIZE) + 1);

  // Jump to the first result of a page; if it has not loaded yet, load pages until it has.
  const goToPage = async (n: number) => {
    const index = (Math.min(pages, Math.max(1, n)) - 1) * PAGE_SIZE;
    let loaded = items.length;
    let more = hasNextPage;
    while (loaded <= index && more) {
      const next = await fetchNextPage();
      loaded = next.count;
      more = next.hasNextPage;
    }
    // Let the list render the new rows before scrolling to one of them.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    virtualizer.scrollToIndex(Math.min(index, loaded - 1), { align: 'start' });
  };

  return (
    <>
      <div className="glass-bar sticky top-[4.75rem] z-10 flex items-center justify-between gap-3 rounded-full px-4 py-2.5 md:top-[5.75rem]">
        <p className="text-sm font-semibold text-ink">
          {total === 1 ? t('search.foundOne') : t('search.found', { count: total })}
        </p>
        {pages > 1 && (
          <nav aria-label={t('search.pageOf', { page, pages })} className="flex items-center gap-1">
            <button
              type="button"
              aria-label={t('search.prevPage')}
              disabled={page <= 1}
              onClick={() => void goToPage(page - 1)}
              className="neu-raised grid size-9 place-items-center rounded-full text-brand-700 disabled:opacity-40"
            >
              <ChevronLeft className="size-5" aria-hidden />
            </button>
            <span
              className="min-w-20 text-center text-sm font-medium text-ink-muted"
              aria-live="polite"
            >
              {t('search.pageOf', { page, pages })}
            </span>
            <button
              type="button"
              aria-label={t('search.nextPage')}
              disabled={page >= pages}
              onClick={() => void goToPage(page + 1)}
              className="neu-raised grid size-9 place-items-center rounded-full text-brand-700 disabled:opacity-40"
            >
              <ChevronRight className="size-5" aria-hidden />
            </button>
          </nav>
        )}
      </div>
      <div ref={listRef} style={{ height: virtualizer.getTotalSize() }} className="relative w-full">
        {virtualRows.map((row) => (
          <div
            key={row.key}
            data-index={row.index}
            ref={virtualizer.measureElement}
            className="absolute left-0 top-0 w-full pb-4"
            style={{ transform: `translateY(${row.start - virtualizer.options.scrollMargin}px)` }}
          >
            <DoctorCard
              doctor={items[row.index] as DoctorListItem}
              labels={labels}
              photoHost={photoHost}
            />
          </div>
        ))}
      </div>
    </>
  );
}
