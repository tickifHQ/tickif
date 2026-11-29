# Critical staging journeys

Run from a clean checkout with Node 22+, pnpm 10.33.0, PostgreSQL 16, Redis 7,
Typesense 30.2 and local MinIO available. The GitHub `Critical E2E` workflow
provisions these services and installs Chromium automatically.

```sh
pnpm install --frozen-lockfile
pnpm --filter @repo/e2e exec playwright install --with-deps chromium
pnpm --filter @repo/api build
pnpm --filter @repo/worker build
pnpm --filter @repo/e2e build:launchers
pnpm --filter @repo/e2e typecheck
pnpm --filter @repo/e2e test:e2e
pnpm --filter @repo/e2e exec tsx scripts/assert-coverage.ts
```

The launcher validates connection targets, creates the isolated database if needed,
runs migrations, seeds taxonomy, bootstraps search and creates the private bucket
**before** starting the built API, built worker and Next.js. It refuses production
mode, remote services, shared database names, Redis DB 0 and non-test search/bucket
names. Existing dev services may be reused, but their stores are separate:

| Store                                        | Default local test target               |
| -------------------------------------------- | --------------------------------------- |
| PostgreSQL                                   | `tickif_stage12_test` on localhost:5432 |
| Redis                                        | localhost:6379, DB 12                   |
| Typesense                                    | localhost:8108, prefix `tickif_e2e`     |
| MinIO                                        | localhost:9000, bucket `tickif-e2e`     |
| API / web / worker health / provider mailbox | ports 3001 / 3000 / 3002 / 3103         |

Use an empty environment or explicitly supply matching `DATABASE_URL` and
`DATABASE_URL_TEST`. `REDIS_URL_TEST`, `TYPESENSE_COLLECTION_PREFIX`, `R2_BUCKET`
and the other test connection options are defined in `packages/config/src/e2e.ts`.
The launcher overrides provider credentials with synthetic values. It never
truncates a database or flushes Redis. Fixtures remove their own records, including
retained moderation history only inside the guarded local test database.
Moderation fixture cleanup locks its projects and removes history and parent
records in one transaction so late writes cannot race the foreign-key cleanup.

Every launched server listens on loopback only. `E2E_WEB_MODE=production` serves
an existing standalone `next build` instead of `next dev`; the
[performance verification](../docs/guides/performance-verification.md) harness
uses it.

Playwright owns the processes and stops them after the run. Do not start another
web/API instance on the same ports. A five-minute allowance applies only to cold
stack startup; normal assertions have a ten-second deadline. The photo-processing
assertion has a separate bounded worker deadline. Tests run serially and do not
retry failures. A filtered run is useful for diagnosis but cannot pass the complete
coverage gate.

## Coverage and evidence

- `billing-payment-method.spec.ts` and `billing-upgrade-downgrade.spec.ts`: authenticated
  future-mandate payment updates with inline feedback; confirmed paid upgrades followed
  by successor downgrades, dismissal/reuse, verified cancellation and preserved paid access.

- `admin-visibility.spec.ts`: admin company selection, dated lead pipeline,
  full private lead/enquiry details and studio messages, unchanged read milestones,
  company → designer → lead drill-down, enquiry response/progression reporting,
  mobile table containment, and visitor denial. Can run with consultations disabled.

- `account-menu.spec.ts`: real account data and fallback labels, responsive menu
  and logout confirmation, single-device and all-device session boundaries,
  authentication-protected saved projects, recoverable failures, and list/count/
  pagination synchronization after unsaving without a page reload.
- `authentication.spec.ts`: real phone/email OTP sessions, wrong-code rejection,
  Google callback account creation and denied consent; unfinished designer setup
  can be deferred, resumed and completed without granting premature workspace access.
- `visitor-feed-preferences.spec.ts`: desktop and phone welcome forms, saved home
  and location filters, reload and Explore reset, on-page customization editing,
  Cancel/Escape draft discard and focus restoration, retryable edit saves, same-document
  feed updates and short-screen modal scrolling, callback preservation and Skip.
  Visitor contact details and local validation remain covered in personal settings.
- `single-image-moderation.spec.ts`: claimed reviewer confirms one image removal,
  cancellation leaves all images intact, the other originals remain accessible,
  and removal persists after reload on mobile.
- `project-moderation.spec.ts`: authenticated claim, comments, approve, request
  changes, reject and unpublish with FIFO pagination.
- `verification-lifecycle.spec.ts`: upload, private signed download, change request
  with persisted rejected state, pending resubmission, approval, expiry and renewal.
- `review-participants.spec.ts`: visitor submit/edit, admin publish/reject,
  designer disputes and both publish/remove resolutions.
- `marketplace-journey.spec.ts`: individual onboarding, editor uploads through
  presigned URLs, real worker derivatives, publication, visitor onboarding and
  discovery, persistent saves and project views, enquiry, lead response and billing access.
- `upload-scroll.spec.ts`: fresh draft creation through the rendered file chooser,
  a three-image batch, and the real workspace `main.scrollTop` plus Step 4 position
  before/after picker focus, queued previews, URL creation and Ready. Preview nodes
  and grid position survive the draft creation response. The existing marketplace
  journey also measures the inner scroller; `window.scrollY` cannot prove this shell's
  scroll continuity. Baselines wait for finite section-opening transitions; geometry
  allows at most one CSS pixel for browser rounding. These local checks do not
  explain the separate 100px staging movement observed on 2026-10-11; native staging
  re-verification remains required.
- `organization-access.spec.ts`: real invitations, acceptance, role changes,
  context switching and forbidden cross-organization mutations.
- `ownership-transfer.spec.ts`: searchable nominee selection across API pages,
  cancellation, decline, initiator acceptance denial and nominee acceptance;
  only acceptance swaps Owner/Admin roles and sole-owner leave protection follows
  the new Owner. All accounts and organizations are disposable local fixtures.
- `organization-workflows.spec.ts`: projects, leads, profile, portfolio,
  verification, analytics and billing after organization switches, including
  owner/admin/member capabilities and private direct-ID isolation.
- `consultation-participants.spec.ts`: requests, confirmation, stale-state
  rejection, completion, verified review link and cancellation persistence.
- Existing billing, personal settings, designer directory and homepage pagination
  specs remain in the same complete run.

`test-results/e2e-results.json` is checked against the complete critical-test manifest
in `e2e/scripts/coverage.ts`;
missing, filtered, skipped, retried or failed tests fail the gate. Screenshots and failed-run traces are in `test-results/e2e` and
uploaded as the `critical-e2e-evidence` workflow artifact. The repository's ordinary
CI independently runs typecheck, lint, unit/integration tests and builds.

Geometry checks wait for finite opening animations to finish before measuring
touch targets; they retain the actual 44px minimum rather than rounding an
intermediate frame. Welcome/customization captures use `caret: 'initial'` so
Playwright does not temporarily add inline caret styles to inputs in a streamed
header that may still be hydrating. Console checks continue to reject real
hydration errors.

The Browser plugin is not available in this environment; these checks use the
repository's Playwright Chromium runner.

WhatsApp contact coverage includes personal settings, individual/company onboarding and
studio profile replacement. Unverified contacts cannot be saved, including via Skip.

## Provider boundary and staging smoke

Local tests exercise real application routes, sessions, PostgreSQL, queues,
Typesense and S3-compatible storage. Only external provider boundaries are doubled:
MSG91 WhatsApp OTP payloads and Resend messages are captured
by a loopback mailbox; Google authorization/token exchange returns a synthetic
identity to the real callback. The double refuses unconfigured external hosts and
synthetic email delivery cannot reach real recipients. No provider-double flag or
endpoint is added to deployed application code.

These checks **do not validate real Google, WhatsApp, Resend, Razorpay or Cloudflare R2
configuration**. Run the following separately on the Azure staging Docker stack
after its URL and sandbox configuration are available. Do not point this local
fixture launcher at staging.

1. Record the deployed commit, staging URL, browser, timestamp and test account IDs.
   Use the deployed stack's existing secret references; do not copy secret values
   into a report, shell history or screenshots.
2. On `/login`, deliver a phone OTP to an approved test number and an email OTP to
   an approved mailbox. Verify expiry, wrong-code rejection and successful login.
3. Complete Google consent using a configured OAuth test account, confirm the
   redirect URI matches staging, verify the account/session, then repeat denial.
4. As a designer, upload three synthetic photos, wait for processing, render each
   derivative and inspect its Cloudflare delivery origin. Verify an unsigned
   original is inaccessible and an admin's signed original expires as configured.
5. On Plan & Billing, use Razorpay **test mode** to complete checkout, verify the
   signed callback and webhook record, retry a duplicate webhook, refresh state,
   update the mandate and cancel at period end. Confirm UI and persisted plan state
   agree. Record test payment/subscription/event IDs, never credentials.
6. Trigger an invitation and a moderation notification; verify approved email
   recipients receive them and retries do not duplicate application transitions.

Capture pass/fail and provider event references for each step. Until these are
executed, provider smoke remains pending even when the local critical suite is green.

## Integration base

This suite was developed on a temporary synthetic integration branch while its
dependent feature PRs were still in flight. After those dependencies landed, the
14 E2E-focused commits were replayed onto `main` at `e142a04`; the PR diff contains
the harness, coverage changes, and direct worker runtime declarations required by
the built E2E launcher. The synthetic integration branch is not a deployment source.

- `visitor-following-enquiries.spec.ts`: real follow/unfollow identity, profile
  count and account-scoped Following feed, look-ahead pagination and the Figma
  three-dot load-more state with reduced motion,
  update acknowledgement and cached Back navigation, visitor enquiry, studio
  viewed/message milestones, failed send retry with retained draft, requester-only
  read acknowledgement, and phone/tablet/desktop overflow checks.
