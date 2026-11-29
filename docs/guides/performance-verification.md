# Performance verification

`e2e/perf/` measures the production web build in Chromium and checks that the
main interactive flows still work. Use it before and after changes that can move
client performance: framework or renderer changes, new client libraries, large
client components and bundling changes. [ADR 0023](../adr/0023-browser-renderer.md)
records the first comparison it produced.

## What one pass covers

Each pass runs against a standalone `next build`, served the way
`apps/web/Dockerfile` serves it, with 4x CPU throttling on every page.

- **Cold entry** of `/`, a public project, `/designers`, `/login`, and the signed-in
  dashboard, projects list, analytics, leads and project editor. Each route uses a
  fresh browser context, so caches are empty; one unmeasured visit first warms the
  server. Reported per route: FCP, LCP, CLS, time to usable content and total
  blocking time.
- **Time to usable content** is the later of the first frame showing the route's
  content and the end of the last long task before the main thread stays quiet
  for two seconds. Total blocking time sums long-task time over 50ms between FCP
  and that point.
- **Warm client navigation** between studio pages and from the home page to
  `/designers`, plus back and forward, measured from the click or history
  traversal to the next route's content.
- **Suspended navigation**: the payload for a linked project is held, so the
  route transition suspends. What the page shows meanwhile is recorded as an
  observation, because it depends on timing; the next project must then appear.
- **Typing**: per-keystroke interaction latency from the Event Timing API (the
  INP measure) while filtering the ~240-row country list on `/login` and typing in
  the project editor's name field.
- **Flows**: phone OTP sign-in, editing and saving a draft with its notice,
  drag-and-drop photo reorder, the submit preview dialog, logo upload and crop,
  chart tooltip, account menu with its confirmation dialog, and the analytics
  date-range popover.
- **Bundle**: the `/_next/static` JavaScript and CSS each cold entry requested,
  Brotli-compressed (quality 11) from the build output, each asset counted once
  per route and once across all routes.

A broken flow is recorded with a screenshot and the pass carries on measuring,
then fails. Any console error, page error, failed request or HTTP error response
also fails the pass. Requests the browser aborts because a navigation superseded
them are not failures. Each pass saves screenshots of every cold entry and flow;
look at them before trusting the numbers.

## Data

Setup runs the existing demo seed (`pnpm db:seed:demo`), which pushes four real
projects through the media worker, then reindexes search and writes a fixed
28-day project-view history for the analytics chart. The first seed downloads its
photos from Unsplash into the ignored `apps/api/fixtures/seed-demo/` cache. Flows
that write data use a disposable draft project and remove it afterwards.

The perf environment defaults to its own stores so demo data never reaches the
critical suite: database `tickif_perf_test`, Redis DB 11, Typesense prefix
`tickif_e2e_perf` and bucket `tickif-e2e-perf`. Ports and hosts follow the usual
[E2E variables](../../e2e/critical-journeys.md); every launched server listens on
loopback only.

## Running it

```bash
pnpm --filter @repo/api build
pnpm --filter @repo/worker build
pnpm --filter @repo/e2e build:launchers
pnpm --filter @repo/e2e perf --runs 5
```

`perf` builds the web app from the checkout, saves the output as
`test-results/perf/builds/current/`, then runs the passes against it. Running it
removes `apps/web/.next`.

To compare a change with its base, save a build of each and measure them
together:

```bash
git switch main && pnpm --filter @repo/e2e perf --save base
git switch my-change && pnpm --filter @repo/e2e perf --save change
pnpm --filter @repo/e2e perf --builds base,change --runs 5
```

Run `pnpm install` after switching when the branches' dependencies differ.

`--save <name>` only builds. `--builds` measures saved builds without building;
with two names it interleaves their passes and alternates which goes first each
run, so drift on a shared machine affects both alike, and the report adds a
change column for the second build against the first. `--builds current`
measures the last default build again.

Results are in `test-results/perf/`: `report.md` and `report.json` hold the
medians, broken flows, observations and the load average at each pass boundary,
and `runs/<build>-<n>/` holds each pass's sample and screenshots. The command
exits non-zero when any pass broke a flow or saw a browser error. On a shared
machine, take its benchmark lock for the whole run and quote the load with the
results.
Event Timing durations are rounded to 8ms by the browser, and the network is
loopback, so transfer cost appears only in the bundle sizes.

For a single pass against whatever is in `apps/web/.next`:

```bash
pnpm --filter @repo/e2e exec playwright test --config perf.config.ts
```

Next.js 16.4 stops a build run by a coding agent once to recommend a security
upgrade and asks for a retry. `perf` retries that build once; a manual build in
an agent session needs the same retry.
