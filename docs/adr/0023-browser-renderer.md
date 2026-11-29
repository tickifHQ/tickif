# ADR 0023 — Browser renderer: TanStack Redact rejected, React DOM stays

Status: Rejected
Date: 2026-11-29
Supersedes: None
Superseded by: None

## Context

TanStack Redact 0.3.1 is an alternative React runtime with a smaller client
footprint and synchronous rendering. Its Next.js adapter, `withRedact`, swaps only
the browser runtime: Next keeps React for server rendering, Server Components and
actions, and application code keeps its `react`/`react-dom` imports. The adapter
accepts stable Next 15.5 and 16.0–16.4; its version check also accepts our Next
16.4.1, which is not in its pinned release matrix (16.4.3 is).

The proposal was to replace React DOM in `apps/web` only if measurements showed
that cold entry improves, interactions hold their React DOM baseline, and no
required flow breaks.

Known Redact limits: no `ReactDOM.render`/`findDOMNode`, legacy class lifecycles
are no-ops, `<Profiler>` is a no-op, there is no time slicing, and libraries that
read React DOM private node properties (`__reactFiber$`, `__reactProps$`) break.
Neither the web app, `@repo/ui` nor the end-to-end suite uses those APIs or
properties. Among browser dependencies only `@dnd-kit/core` touches a React DOM
export outside the public surface, `unstable_batchedUpdates`, which Redact provides.

## Decision

Rejected. React DOM remains the only browser renderer, and no Redact build option
ships: an unused build switch would be configuration nobody exercises.

The evaluation built `apps/web` both ways from one commit. A `WEB_RENDERER`
build variable (`react-dom` by default, or `redact`) wrapped the Next config with
`withRedact` from `@tanstack/redact` 0.3.1; it was validated in
`apps/web/src/env.ts` and passed as a web image build argument. The
[performance harness](../guides/performance-verification.md) measured both builds
and was kept. The switch was commit `3f414e42` on the `redact-renderer` branch and
was not merged.

### Method

- Standalone production builds of both renderers from the same commit, served the
  way `apps/web/Dockerfile` serves them, with seeded demo data.
- Chromium with 4x CPU throttling on every page and a loopback network.
- Five passes per renderer, interleaved, alternating which renderer went first
  each run so drift on the shared host affected both alike. Medians are reported.
- The one-minute load average was recorded at every pass boundary and is quoted
  with the results.
- The critical Playwright suite ran against both renderers in `next dev`.

### Measurements

The host was shared: the one-minute load average during the run had a median of
59 (37–220) on 72 CPUs, so absolute timings are noisy. For blocking time on home, projects, analytics and the editor,
LCP on projects and analytics, and both navigations listed, the five runs of
each renderer do not overlap.

| Measure (median)                     |    React DOM |       Redact |              Change |
| ------------------------------------ | -----------: | -----------: | ------------------: |
| Cold-entry JS, Brotli, per route     |   295–506 kB |   268–479 kB | −27 kB (−5% to −9%) |
| JS across all nine measured routes   |     620.6 kB |     593.3 kB |               −4.4% |
| First-view CSS                       |      23.9 kB |      23.9 kB |                   0 |
| Time to usable, `/login`             |      2474 ms |      2060 ms |                −17% |
| Time to usable, studio projects list |      3707 ms |      3152 ms |                −15% |
| Time to usable, other seven routes   |              |              |          −8% to +5% |
| Total blocking time, home            |      1668 ms |      2205 ms |                +32% |
| Total blocking time, analytics       |      1834 ms |      2663 ms |                +45% |
| Total blocking time, project editor  |      2661 ms |      4019 ms |                +51% |
| LCP, studio projects list            |      2360 ms |      3224 ms |                +37% |
| LCP, analytics                       |      2684 ms |      4028 ms |                +50% |
| CLS, all routes                      |      ≤ 0.034 |      ≤ 0.034 |                same |
| Navigation analytics → dashboard     |       283 ms |       840 ms |                ×3.0 |
| Navigation home → designers          |       450 ms |      1018 ms |                ×2.3 |
| Back / forward (studio)              | 265 / 103 ms | 378 / 209 ms |              slower |
| Typing, country filter p75 / max     |  72 / 240 ms | 96 / 1072 ms |              slower |
| Typing, project editor median / p75  | 240 / 248 ms | 264 / 296 ms |              slower |

Total blocking time rose on all nine routes and LCP on seven. Redact hydrates in
fewer, longer tasks (for example 5–9 long tasks against 11–13 on analytics), so a page can finish hydrating sooner while blocking input and
delaying paint for longer. The harness writes the full table, including every
route and flow.

### Behavior differences

- **Broken: image crop zoom.** In the logo crop dialog the Radix slider thumb
  renders with `display: none` and no value, so zoom can be neither seen nor
  operated by keyboard; it failed in all five Redact passes.
  Radix computes the thumb's index in a memo from state set by a ref callback,
  while the collection registers items in a passive effect. React DOM flushes that
  passive effect before re-rendering for the ref's state update; Redact re-renders
  first, so the index stays −1. The portfolio-cover crop dialog has the same
  hidden thumb when checked directly; the design-system demo uses the same slider.
- **Changed: keyboard focus when a dropdown menu opens.** Opening a Radix
  dropdown with Enter focuses its first item on React DOM, matching the menu
  pattern; on Redact focus stays on the menu container, so arrow keys start one
  item off. In the analytics period menu, Enter then ArrowUp selects "Last 7 days"
  on React DOM and "Last 90 days" on Redact; the account menu shows the same shift.
  Select, tabs, the project carousel and the intercepted sign-in modal matched.
- **Changed: duplicated head metadata.** After hydration of the production
  Redact build, a project page has two each of `<title>`, description,
  canonical link, `og:title` and `og:image`; the server HTML and React DOM have
  one. Two critical E2E metadata checks fail on it.
- **Changed: development hydration reports.** In `next dev`, Redact logs
  "server rendered extra nodes inside `<a>`" on the visitor home and following
  feed, and a `stopColor` mismatch on an SVG gradient; React DOM logs neither.
  Production builds logged no errors on either renderer.
- **Held navigation.** While a project page's payload is delayed, React DOM showed
  the next URL with an empty main area in three of five passes (the previous page
  in two); Redact kept the previous project and URL in all five. Neither showed
  the route's `loading.tsx` skeleton.
- Every other automated flow behaved the same: phone OTP sign-in, draft edit and
  save notice, drag-and-drop photo reorder and its toast, the submit preview dialog,
  chart tooltip, account menu and logout confirmation, and the analytics period
  menu with its transition. No browser errors or failed requests on either.

### Existing end-to-end suite

The critical Playwright suite (187 tests in `next dev`, back to back on the shared
host) passed 185 with React DOM and 178 with Redact. Two failures are shared
timeouts (`organization-access` at 30 seconds and `organization-workflows` at five
minutes) and are not renderer differences. The seven Redact-only failures are the
logo and cover crop sliders (`marketplace-journey`, `portfolio-publication`),
duplicated metadata (`project-versions`, `social-metadata`) and the hydration
reports above (`social-links`, `visitor-following-enquiries`, `visitor-home`).
`pnpm typecheck`, `pnpm lint` and `pnpm test` pass; they do not depend on the
browser renderer. `pnpm format:check` reports 127 files already unformatted on
`main` and none from this change.

### Outcome against the ship rule

Cold entry only partly improves: bytes drop and some routes become usable sooner,
but blocking time and most LCPs regress. Interactions do not hold the React DOM
baseline: client navigation, history traversal and typing are slower, and menu
keyboard focus changes. Required flows break: image crop zoom and page metadata.
Redact meets none of the three conditions in full.

## Consequences

- No user-facing change: production keeps React DOM.
- `apps/web` has no `@tanstack/redact` dependency and no renderer build variable.
- The performance harness stays and compares any two named builds, so later
  framework, library and renderer changes can be measured the same way.
- Re-evaluating means re-applying `3f414e42` (or the same `withRedact` wrap of
  `next.config.ts`) on a fresh branch and measuring it with the harness and the
  method above: `perf --save react-dom` before the change, `perf --save redact`
  after it, then `perf --builds react-dom,redact --runs 5`, plus the critical
  suite. That commit's edits to `e2e/scripts/perf.ts` and the harness guide are no
  longer needed. It is worth doing when Redact gains concurrent rendering (time
  slicing), fixes the passive-effect ordering and metadata duplication described
  above, or its Next release matrix covers our Next version.
- Not attempted, and not required by Redact: leaving Next.js, React Compiler,
  Next/Vite upgrades, Tailwind or package-manager changes.

## Amendments

None.
