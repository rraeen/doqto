# Glass and Neumorphic Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give both Doqto apps the approved white, violet and red glass-neumorphic look without changing any feature.

**Architecture:** The shared theme (`packages/ui/src/theme.css`) holds the new tokens and redefines the existing `neu-*` utilities, so most screens change with no markup edit. Shared primitives and the app shells come next, then screen groups are polished against the mock.

**Tech Stack:** Next.js 16 (read `node_modules/next/dist/docs/` first, see `apps/web/AGENTS.md`), React 19, Tailwind CSS 4, Vitest, Playwright, pnpm workspace.

**Spec:** `docs/superpowers/specs/2026-12-04-glass-neumorphic-redesign-design.md`
**Visual reference:** `docs/design/home-2030-mock/index.html` (buttons at bottom right switch Landing page, Home page, Booked, No visit)

## Global Constraints

- Design only. No edits under `apps/api`, `packages/shared`, `packages/i18n`, any `src/i18n/` folder, any `src/lib/api*` file, or any hook, query or handler logic.
- Existing tests pass **unmodified**. A test that fails because of a restyle means the markup changed behaviour or accessible names; fix the markup.
- Keep every route, `href`, nav item, label, `aria-*` attribute, role and heading level.
- No dark mode: `colorScheme: 'light'`, no `dark:` classes, no `prefers-color-scheme`.
- Phone widths 320, 360 and 390px: no sideways scrolling; touch targets at least 44px (`--spacing-tap`).
- Text contrast at least 4.5:1; focus ring stays visible; `prefers-reduced-motion` stays honoured.
- `backdrop-filter` only on top bars, the bottom bar and landing hero cards.
- Hindi (`hi`) is checked on every screen group.
- No new runtime dependency.

## Review Focus

1. Long Hindi labels in the 5-item bottom bar at 320px: all items stay inside the bar, one line each, still tappable. (Test in Task 4.)
2. The last content or button of a long page on a phone: never hidden behind the bottom bar, sticky action rows or install prompt. (Test in Task 4.)
3. Disabled, loading, error and selected states of buttons, inputs and chips: still distinguishable without relying on shadow alone. (Test in Task 3.)
4. A browser without `backdrop-filter`: bars stay opaque enough to read over scrolling content. (Step in Task 1.)
5. Printing a lab invoice, lab summary, prescription or order slip: white paper, no shadows, no background art. (Step in Task 8.)

## File Structure

| File | Responsibility |
|---|---|
| `packages/ui/src/theme.css` | Tokens, shadows, `neu-*` and new `glass-bar`, `nav-dock` utilities, for both apps |
| `tooling/design/theme-contrast.test.mjs` | Proves token pairs meet contrast |
| `tooling/design/feature-freeze.mjs` | Fails if the redesign touched logic, wording or existing tests |
| `tooling/design/make-icons.py` | Regenerates app icons from the new mark |
| `packages/ui/src/components/*` | Primitives, logo, console app shell |
| `apps/web/src/components/shell/bottom-nav.tsx` | Phone bottom bar and desktop links |
| `apps/web/public/art/heart.webp` | Hero artwork, copied from the mock |
| `apps/web/src/components/landing/*`, `home/*` | The two screens drawn in the mock |
| `e2e/tests/design-tour.spec.ts` | Visits screens at phone and desktop sizes, checks layout, saves screenshots |

---

### Task 0: Safe starting point

**Files:** Create `tooling/design/feature-freeze.mjs`, `e2e/tests/design-tour.spec.ts`

**Interfaces:**
- Produces: `node tooling/design/feature-freeze.mjs <base-ref>` exits 0 when only presentation changed. The tour spec exports nothing; later tasks add routes to its `ROUTES` array of `{ app: 'web' | 'console', path: string, signedIn: boolean }`.

- [ ] **Step 1:** Ask the owner to commit the uncommitted work on `feature/hospital-clinic-service` (about 130 changed files, including web and console pages). Do not stash, commit or discard it yourself. Then branch `ui/glass-neumorphic` from that commit and note the SHA as `<base-ref>`.
- [ ] **Step 2:** Run `pnpm typecheck && pnpm lint && pnpm test`. Record the result as the baseline; report any failure that already exists.
- [ ] **Step 3:** Write `feature-freeze.mjs`: from `git diff --name-status <base-ref>`, exit 1 and list files if any changed path matches `^apps/api/`, `^packages/(shared|i18n)/`, `/src/i18n/`, `/src/lib/api`, or is a **modified or deleted** (not added) `*.test.*` or `*.spec.*`.
- [ ] **Step 4:** Run it. Expected: exit 0.
- [ ] **Step 5:** Write the tour spec. Sign in the way `e2e/tests/lab-journey.spec.ts` does. For each route at 320x700, 390x844, 768x1024 and 1366x900, in `en` and `hi`: assert `document.documentElement.scrollWidth <= innerWidth` and save a screenshot under `e2e/out/tour/`. Start with `/`, `/search`, `/appointments`, `/records`, `/labs`, `/pharmacy`, `/profile`.
- [ ] **Step 6:** Run `pnpm journey design-tour.spec.ts`. Expected: PASS. Keep the screenshots as "before".
- [ ] **Step 7:** Commit: `chore(design): add feature-freeze check and screen tour`.

### Task 1: Tokens and surfaces

**Files:** Modify `packages/ui/src/theme.css`, `apps/web/src/app/globals.css`, `apps/console/src/app/globals.css`; create `tooling/design/theme-contrast.test.mjs`; modify root `package.json` (`test:tooling` already globs `tooling/**/*.test.mjs`, so no change unless it fails to pick the file up)

**Interfaces:**
- Produces utilities used later: `neu-card`, `neu-raised`, `neu-inset`, `neu-glow`, `neu-bar`, `neu-bar-top`, `neu-surface` (same names, new look), plus `glass-bar` and `nav-dock`.

- [ ] **Step 1: Failing test.** `theme-contrast.test.mjs` parses `--color-*` hex values from `theme.css` and asserts WCAG ratio >= 4.5 for: `ink`/`canvas`, `ink-muted`/`canvas`, `brand-700`/`canvas`, `brand-600`/`canvas`, `#ffffff`/`brand-600`, `ink`/`brand-500`, `brand-700`/`brand-50`, and each of `success`, `warning`, `danger`, `info` on its `-bg`. It also asserts `--color-brand-600` equals `#6d3be8` and `theme.css` contains no `prefers-color-scheme`.
- [ ] **Step 2:** Run `pnpm run test:tooling`. Expected: FAIL on `brand-600`.
- [ ] **Step 3:** Set tokens:

| Token | Value |
|---|---|
| `brand-50 / 100 / 200` | `#f3efff` / `#e8e0ff` / `#d4c5ff` |
| `brand-500 / 600 / 700 / 900` | `#b79cff` / `#6d3be8` / `#4a22b8` / `#24104f` |
| `ink / ink-muted / ink-subtle` | `#1c1530` / `#5f5878` / `#5f587880` |
| `surface / canvas / line` | `#f4f1fd` / `#f4f1fd` / `#e3dcf6` |
| new `accent-red` | `#d92c45` |
| status colours | unchanged |
| `--font-sans` | first entry `var(--font-outfit)` |

- [ ] **Step 4:** Redefine shadows and utilities with one light source from the top left. `--hi: rgba(255,255,255,.95)`, `--lo: rgba(112,86,190,.22)`:
  - `--shadow-xs`..`--shadow-lg`: violet-and-white pairs at 3/4/6/10px, replacing the green-grey ones.
  - `neu-card`: `linear-gradient(150deg,rgba(255,255,255,.78),rgba(255,255,255,.56) 52%)`, `1px solid rgba(255,255,255,.95)`, radius `--radius-xl`, shadow `9px 11px 24px -8px var(--lo), -8px -8px 20px -6px var(--hi), inset 1px 1px 1px var(--hi)`. No blur.
  - `neu-raised`: same fill, shadow `4px 5px 10px -2px var(--lo), -4px -4px 9px -2px var(--hi), inset 1px 1px 1px var(--hi)`.
  - `neu-inset`: fill `rgba(255,255,255,.55)`, shadow `inset 4px 4px 9px -2px var(--lo), inset -4px -4px 9px -1px var(--hi), 0 0 0 1px var(--hi)`.
  - `neu-glow`: `#6d3be8` with a 145deg white-to-deep sheen, white text, shadow as `.solid` in the mock.
  - `glass-bar`: fill `rgba(255,255,255,.72)`, `backdrop-filter: blur(22px) saturate(1.45)` (with `-webkit-`), `neu-card` shadow. `neu-bar` and `neu-bar-top` use it.
  - `nav-dock`: the `.dock` rule in the mock (fill `.98` to `.95`, radius 30px, its shadow).
- [ ] **Step 5:** Add `@supports not (backdrop-filter: blur(2px))` giving `glass-bar` a `.96` white fill.
- [ ] **Step 6:** Replace the green glow in web `globals.css` (`body::before`, `mobile-home-bar-top`, `mobile-home-bar-scrolled`) with the mock's three halos (`#cdbcff`, `#e6dcff`, `#ffd3dc`) on `--color-canvas`; the two bar utilities must stay opaque. Give the console a single faint `#e6dcff` halo.
- [ ] **Step 7:** Run `pnpm run test:tooling && pnpm --filter @doqto/web build`. Expected: PASS.
- [ ] **Step 8:** Commit: `feat(design): violet glass-neumorphic tokens`.

### Task 2: Font, brand mark and browser colours

**Files:** Modify `apps/web/src/app/layout.tsx`, `apps/console/src/app/layout.tsx`, `apps/web/src/app/manifest.ts`, `apps/web/src/app/global-error.tsx`, `apps/web/src/lib/razorpay.ts`, `packages/ui/src/components/logo.tsx`, `apps/web/public/icons/*.png`, `apps/console/src/app/icon.png`; create `tooling/design/make-icons.py`

**Interfaces:** Consumes `--font-outfit` from Task 1. `Logo({ markOnly })` keeps its signature.

- [ ] **Step 1:** Replace `Manrope` with `Outfit` (`variable: '--font-outfit'`, `subsets: ['latin']`, `display: 'swap'`) in both layouts.
- [ ] **Step 2:** Set `themeColor` and manifest `SURFACE` to `#f4f1fd`; Razorpay `theme.color` and the global-error button to `#6d3be8`. Keep `colorScheme: 'light'`.
- [ ] **Step 3:** Logo: violet circle with the path `M3 12h4l3-7 4 14 3-7h4` in white; wordmark in `text-ink`.
- [ ] **Step 4:** `make-icons.py` (Pillow) writes `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (mark within the central 80%) and the console `icon.png`, same sizes as today. Run it and open each image.
- [ ] **Step 5:** `pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 6:** Commit: `feat(design): Outfit font, new mark and icons`.

### Task 3: Shared primitives

**Files:** Modify `packages/ui/src/components/{button,card,input,chip,switch,badge,status-chip,sheet,confirm-sheet,toast,skeleton,empty-state,avatar,checkbox,page-header,panel,stat-card,planned-panel}.tsx`, `apps/web/src/components/ui/{otp-input,phone-input,file-button,load-error}.tsx`; create `packages/ui/src/components/states.test.tsx`

**Interfaces:** Consumes Task 1 utilities. No prop, variant or export changes.

- [ ] **Step 1: Failing test** in `states.test.tsx`: a primary `Button` has `rounded-full` and `neu-glow`; a disabled one keeps `disabled:bg-line` and `disabled:text-ink-muted`; a selected `Chip` renders a check icon and `aria-checked="true"`; an invalid `Input` has `aria-invalid="true"` and a class containing `ring-danger`; `StatCard` root has `neu-raised` and not `bg-white`.
- [ ] **Step 2:** `pnpm --filter @doqto/ui test`. Expected: FAIL on `StatCard`.
- [ ] **Step 3:** Restyle: `secondary` and `outline` buttons gain `ring-1 ring-inset ring-brand-600/15` so they read as buttons; `:active` uses `neu-inset`. Replace `bg-white`/`border border-line` in `stat-card` and `panel` with `neu-raised`. Sheet gets rounded 28px top corners on `bg-canvas`. Toast action and any `bg-brand-500 text-ink` stay (contrast is tested in Task 1). Dots and bars that use `bg-brand-500` with no text move to `bg-brand-600`.
- [ ] **Step 4:** `pnpm --filter @doqto/ui test && pnpm --filter @doqto/web test`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(design): restyle shared primitives`.

### Task 4: Phone bottom bar and headers

**Files:** Modify `apps/web/src/components/shell/{bottom-nav,app-header,mobile-patient-header,account-chip,notifications-bell,language-switch,app-footer}.tsx`, `apps/web/src/components/landing/{public-nav-shell,public-nav,nav-menu}.tsx`, `apps/web/src/components/pwa/{install-prompt,offline-banner}.tsx`, `apps/web/src/components/clinics/clinic-data.tsx`, `apps/web/src/components/doctor/profile-editor.tsx`, `apps/web/src/components/admin/admin-doctor.tsx`; create `apps/web/src/components/shell/bottom-nav.test.tsx`

**Interfaces:** `BottomNav`, `TopNav`, `isActive`, `NavItem` keep their signatures. `BottomNav` marks the icon wrapper `data-slot="nav-icon"`. `globals.css` defines `--nav-clearance: calc(5.5rem + env(safe-area-inset-bottom))`.

- [ ] **Step 1: Failing test** `bottom-nav.test.tsx` (mock `usePathname` to `/records`): the `nav` has `md:hidden`; its list has `nav-dock`; five links render in the order given with unchanged `href`s; only Records has `aria-current="page"`; each link contains `[data-slot="nav-icon"]`; each label element has `whitespace-nowrap` and `truncate`.
- [ ] **Step 2:** `pnpm --filter @doqto/web test bottom-nav`. Expected: FAIL.
- [ ] **Step 3:** Build the bar from the mock: floating 10px from the sides and bottom plus safe area; each item `flex-1 min-w-0 min-h-14`; icon pill `h-[34px] w-[min(52px,100%)]` with 21px icon; active pill violet gradient, white icon, lifted 2px, stroke 2.2; active label `text-brand-700 font-bold`; label size `clamp(.6rem,2.9vw,.72rem)`; pressed state on inactive items uses `neu-inset`. Keep the rule that hides it on `/consult/[id]`. Clinic navigation gets the same bar through the same component.
- [ ] **Step 4:** Headers: on phones a floating `glass-bar` pill (8px from the edges, safe-area top) once scrolled, transparent at the top; desktop as the mock's top bar with the active link as a violet pill. `AdminNav` keeps its scrollable tab row, restyled.
- [ ] **Step 5:** Point bottom padding and sticky offsets (`bottom-20`, `bottom-28`, the `5.5rem` calc, page `pb-32`) at `--nav-clearance`; desktop values unchanged.
- [ ] **Step 6:** Add to the tour at 320px in `en` and `hi`: every bottom-bar link's box is inside the nav, height >= 44; after scrolling `/appointments`, `/profile` and a doctor page to the end, the last button in `main` does not intersect the nav.
- [ ] **Step 7:** `pnpm --filter @doqto/web test && pnpm journey design-tour.spec.ts`. Expected: PASS. Look at the 320 and 390 screenshots.
- [ ] **Step 8:** Commit: `feat(design): new phone bottom bar and headers`.

### Task 5: Landing and public pages

**Files:** Create `apps/web/public/art/heart.webp` (copy from the mock folder); modify `apps/web/src/components/landing/{landing-page,public-footer,language-prompt}.tsx`, `apps/web/src/app/(home)/{install,privacy,transparency}/page.tsx`, `apps/web/src/app/offline/page.tsx`, `apps/web/public/sw.js` only if it keeps an explicit offline asset list that must include the artwork

**Interfaces:** Consumes Tasks 1 to 4. `LandingPage` stays a server component using the same translation keys.

- [ ] **Step 1:** Match the mock's Landing page section by section: hero with `heart.webp` (`alt=""`, explicit width and height, heartbeat animation) behind the three existing example cards; features; audiences as one divided panel; steps; queue panel; fairness line; closing banner with small heart (hidden under 1040px); footer.
- [ ] **Step 2:** `heroTitle2` gets the violet tilted highlight; it must wrap cleanly in Hindi.
- [ ] **Step 3:** Restyle install (replace its hard-coded green shadow), privacy, transparency and offline pages with the same surfaces.
- [ ] **Step 4:** `pnpm --filter @doqto/web test && pnpm journey design-tour.spec.ts`. Expected: PASS; compare `/` with the mock at 390 and 1366.
- [ ] **Step 5:** Commit: `feat(design): landing and public pages`.

### Task 6: Signed-in home

**Files:** Modify `apps/web/src/components/home/{home-dashboard,home-switch,mobile-home-header}.tsx`, `apps/web/src/components/appointments/queue-position.tsx` (badge classes only)

- [ ] **Step 1:** Match the mock's Home page: welcome with search and heart (84px beside the greeting on phones); grid `visit visit remind / quick quick tip / why why tip`; quick actions as tiles (3 across on phones, "Book visit" filled); keep the scroller and dots, doctor ID, queue badge, the pharmacy condition and the existing reminder content.
- [ ] **Step 2:** Remove the hard-coded green gradients and shadows in `home-dashboard.tsx`; the loading skeleton follows the new layout.
- [ ] **Step 3:** `pnpm --filter @doqto/web test && pnpm journey design-tour.spec.ts`. Expected: PASS for booked and no-visit accounts.
- [ ] **Step 4:** Commit: `feat(design): signed-in home`.

### Task 7: Finding, booking and account screens

**Files:** Modify presentation classes in `apps/web/src/components/` folders used by `/search`, `/d/[slug]`, `/places/[slug]`, `/appointments/**`, `/consult/**`, `/notifications`, `/saved`, `/profile/**`, `/help`, `/login`, `/clinic/login`

- [ ] **Step 1:** Add these routes to the tour (use seeded ids as the journey tests do). Run it and list every screen with leftover white panels, grey borders or green art.
- [ ] **Step 2:** Fix each: cards `neu-card`, inputs and filters `neu-inset`, selected states filled violet or inset with a check, chat bubbles (mine violet, theirs white) with the composer on a `glass-bar`, dialogs per Task 3.
- [ ] **Step 3:** `pnpm --filter @doqto/web test && pnpm journey`. Expected: PASS.
- [ ] **Step 4:** Commit: `feat(design): booking, chat and account screens`.

### Task 8: Records, labs and pharmacy

**Files:** Modify presentation classes in the components for `/records`, `/labs/**`, `/lab-bookings/**`, `/pharmacy/**`

- [ ] **Step 1:** Add routes to the tour, including cart and checkout with one item.
- [ ] **Step 2:** Restyle as in Task 7. Product images sit on solid white tiles.
- [ ] **Step 3:** Add `@media print` in web `globals.css`: white background, no `body::before`, no shadows or blur. Add to the tour: with `emulateMedia({ media: 'print' })` on a lab invoice, `body` background is white.
- [ ] **Step 4:** `pnpm --filter @doqto/web test && pnpm journey`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(design): records, labs and pharmacy`.

### Task 9: Clinic and admin screens in the web app

**Files:** Modify `apps/web/src/app/{clinic,admin}/**` and their components

- [ ] **Step 1:** Add `/clinic`, `/clinic/queue`, `/clinic/schedule`, `/clinic/more`, `/admin/doctors`, `/admin/reviews` to the tour.
- [ ] **Step 2:** Restyle. Front-desk actions stay 56px; queue rows use `neu-raised` without gradients behind text.
- [ ] **Step 3:** `pnpm --filter @doqto/web test && pnpm journey`. Expected: PASS.
- [ ] **Step 4:** Commit: `feat(design): web clinic and admin screens`.

### Task 10: Console

**Files:** Modify `packages/ui/src/components/app-shell.tsx`, `apps/console/src/components/**` (presentation classes), console `globals.css`

- [ ] **Step 1:** Add console routes to the tour, using the sign-in from `e2e/tests/admin-console.spec.ts`, at 390 and 1366.
- [ ] **Step 2:** Shell: sidebar and top bar on `glass-bar`; active item filled violet; drawer on phones unchanged in behaviour; the `admin` tone stays dark (`bg-ink`) so it cannot be mistaken for the console. This is an identity cue, not a dark mode.
- [ ] **Step 3:** Replace `bg-white` panels with `neu-raised`; tables stay flat white with `border-line`, and wide tables scroll inside their own box. Printed slips and invoices keep their markup.
- [ ] **Step 4:** Restyle `console-landing.tsx` like Task 5.
- [ ] **Step 5:** `pnpm --filter @doqto/console test && pnpm journey`. Expected: PASS.
- [ ] **Step 6:** Commit: `feat(design): console`.

### Task 11: Final verification

- [ ] **Step 1:** `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm journey`. Expected: no failures beyond the Task 0 baseline.
- [ ] **Step 2:** `node tooling/design/feature-freeze.mjs <base-ref>`. Expected: exit 0.
- [ ] **Step 3:** `git grep -nE "#f0f4f0|#bcc7bc|#87d554|#087a08|dark:|prefers-color-scheme" -- apps packages`. Expected: no output.
- [ ] **Step 4:** Lighthouse mobile on `/` before and after: performance within 5 points, accessibility not lower. Scroll `/search` and `/records` on a real low-cost Android phone; report stutter.
- [ ] **Step 5:** Show the owner before and after screenshots at 390 and 1366 for sign-off. Do not merge or push unless asked.
