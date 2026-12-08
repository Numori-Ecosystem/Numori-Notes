# Changelog

Notable changes to Numori Notes. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Security

- **Collaboration tokens have their own signing key.** They were signed with
  `JWT_SECRET`, the key that also signs login sessions, so the sync service
  (numori-crdt) held a key that could forge a login. They are now signed with
  `CRDT_SIGNING_KEY`, the "notes" app's signing key in numori-crdt, which can
  only open sync connections and can be rotated there without signing anyone
  out. **Set `CRDT_SIGNING_KEY` before upgrading**; without it collaborative
  shares cannot be opened.

### Changed

- Disconnecting peers when a share's access changes now authenticates with a
  per-app API key, `CRDT_API_KEY`, created in the numori-crdt admin UI.
  `CRDT_ADMIN_SECRET` is no longer read.
- **Numori UI 0.7.3** (from 0.3.0). Modals are accessible dialogs: focus
  moves in and stays in, and Escape closes the top one. Form labels reach
  their controls, selects work from the keyboard, toggle rows are one
  switch, and secondary text meets 4.5:1.
  - The settings, help and templates modals no longer listen for Escape
    themselves, so an Escape that closes a confirmation over one of them
    leaves it open.
  - The sign-in tabs, the sidebar's Notes / Archive / Bin switcher and the
    shared note's view toggles use `UiSegmented`, which replaced
    `UiButtonsGroup`.
  - Every select has an accessible name. A settings row no longer takes
    keyboard focus itself; Tab goes to its select, which is named after the
    row.

## [0.27.0] - 2026-11-30

### Added

- **Numbers as you write them**: with the 1.000,50 or 1 000,50 number format,
  `1,5`, `2,50 €` and `1.000,50` are read correctly; in every format a comma
  before one or two digits (`2,50`) is a decimal mark.
- Computed durations read as people say them: `1 h 40 min`, `10 min 40 s`.
- Content Security Policy for the web and desktop apps, in report-only mode.

### Changed

- Android and iOS app versions follow `package.json` (0.26.0, build 2600).
- In-app help and README describe the new calculator.

## [0.26.0] - 2026-11-30

### Security

- **Note text can no longer run as JavaScript.** The calculator evaluated
  expressions with `new Function`; a crafted note (shared, imported or
  collaborative) could run script in the app. Expressions are now parsed by the
  calculator's own tokenizer and parser.

### Added

- **Default currency** (Settings → Locales). Plain numbers converted to a
  currency ("100 in EUR") are read as this currency; each regional preset sets it.
- **Written dates**: `2026-03-11`, `11/03/2026` (order from the date format
  setting), with arithmetic such as `11/03/2026 + 1 week`.
- **Units that combine**: `5 m * 3 m` = 15 sq m, `100 km / 2 h` = 50 km/h,
  `100 km * 8 l/100km` = 8 l.
- **See what counts.** Numbers taken from text lines ("Rent 900 eur") are now
  shown, in a muted, dotted style, instead of hidden; and with the cursor on a
  `sum`, `sub` or `average`, the lines it added up are highlighted.
- **Data rates**: `100 Mbps in MB/s`, `4 GB / 50 Mbps in min`, `1 GB / 10 s`.
- Short dates with a zero-padded part (`11/03`) are dates this year.
- Time zone conversions from a city (`9 am London in Tokyo`), 24-hour times, and
  the date when the converted time falls on another day.

### Changed

- The calculator works in exact decimals (0.1 + 0.2 = 0.3) and uses exact unit
  definitions (US gallon 3.785411784 l, pound 0.45359237 kg).
- About 30× faster on long notes.
- Sums keep units and currencies, skip dates, percentages and earlier sums, and
  give no result when kinds can't be combined (km and hours).
- Time zone abbreviations are fixed offsets (`PST` is always UTC−8); cities
  follow daylight saving.
- Results group thousands in every number format.
- Days show without a time ("today" is 3/11/2026, not 3/11/2026 00:00:00).
- Derived results pick a readable unit: `1 GB / 10 s` is 100 MB/s,
  `100 km / 60 km/h` is 100 min.
- Syntax highlighting follows the calculator's own tokenizer.

### Fixed

- Exponents (`1e-5`), nested function arguments, thousands commas, `-2^2`,
  factorial of non-integers, `mod` of negatives, `round(-2.5)`, `sin(π)`,
  odd roots of negatives.
- List bullets were read as minus signs (`- 50` was −50); struck-through
  amounts were counted.
- Adding days across a daylight saving change; month ends (Jan 31 + 1 month);
  locale-dependent date output.
- `em`/`rem` set in one note leaked into others; BTC/ETH rates disappeared
  after live rates loaded; most currency symbols (₩, R$, …) were not recognised.
- Times and ratios in text ("Meeting at 10:30") were added to sums.
- Numbers in text that are written as codes no longer count: leading zeros
  ("Agent 007") or a number sign ("#4521"). Quoted text never counts.
- A fraction in text ("Christmas 12/25") was shown as a division.
- Exports ignored number/date preferences.

### Changed

- **Upgraded to Numori UI 0.3.0 and moved shared UI out of the app.** Four local
  components were replaced by the design system's new primitives (behaviour and
  appearance preserved) and deleted:
  - `ToastNotification` → `UiToast`. The `useToast` composable is unchanged; its
    `{ id, message, type, icon }` objects feed straight into the shared component.
  - `OfflineIndicator` → `UiBanner` (warning colour, `mdi:wifi-off`).
  - `EmailVerificationBanner` → `UiBanner` (clickable, `mdi:email-alert-outline`),
    still opening the verification modal on tap.
  - `ThemeSwitcher` → `UiThemeToggle`. The shared toggle is stateless, so the
    shared-note page now owns the `@nuxtjs/color-mode` wiring.
- **`SyncIndicator` now renders `UiSpinner`** instead of a hand-rolled spinning
  icon, keeping the floating puck but sharing the spinner.

### Notes

- `UpdateNotification` stays bespoke: its web/native layouts and update flow are
  application-specific and not a duplicate of any single library primitive.
