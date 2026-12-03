# Doqto redesign: glass with a neumorphic touch

## Intent

The owner approved the mock in `docs/design/home-2030-mock/index.html` ("design looks perfect") and wants that
look across the whole application, with a phone view that looks good, especially the bottom navigation bar.

## Requirements, in the owner's words

- "apply this design all over the application"
- "remove the dark mode" (the apps have none today; only earlier mocks had it. None is to be added.)
- "make sure mobile view should looks nice specifically navbar bottom"
- "make sure feature should not change only the design"

## Goals

- Patient web app (`apps/web`, including its `/clinic`, `/admin` and sign-in screens) and console (`apps/console`)
  share the new look.
- Phones are first class from 320px wide.

## Non-goals

- No change to behaviour, routes, wording, translations, navigation items, permissions, API or data.
- No dark theme. No new features. No restyle of printed documents (invoices, summaries, order slips) beyond
  inheriting colours and font.

## Approaches considered

1. **Swap tokens and utilities, then polish screen by screen (chosen).** Both apps already import
   `packages/ui/src/theme.css`, and the patient app draws most surfaces with `neu-*` utilities (96 `neu-card`,
   67 `neu-inset`, 48 `neu-raised`, 21 `neu-glow`). Redefining those restyles most screens with no markup change.
   Cost: some screens still need hand work.
2. Rewrite each screen from the mock's markup. Closest match, but it touches logic in every component and
   risks changing features.
3. A second theme behind a flag. Easy to roll back, but doubles the styling to maintain.

## Decisions

- The mock is the visual reference. Its colours, shadows and phone bar are the values to use.
- Font: Outfit for Latin text; Noto Sans Devanagari stays for Hindi.
- Brand mark becomes the mock's: a pulse line in a violet circle. App icons are regenerated to match.
- Background blur only on floating bars and the landing hero cards, so long lists stay smooth on low-cost phones.
- Green, amber, red and blue remain status colours only.
- The rendered heart is decoration on the landing hero, closing banner and signed-in welcome.
- Where the mock and the app differ in content (for example the doctor ID on nearby-doctor cards), the app wins.
- The console is a dense work tool: it gets the colours, type, buttons, inputs and shell, but flat tables.
