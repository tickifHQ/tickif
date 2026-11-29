# Development guides

These documents explain how to work on Tickif. Before implementation, follow
[AGENTS.md](../../AGENTS.md) and load the relevant
[architecture](../architecture/README.md), [ADRs](../adr/README.md) and
[coding guidelines](../coding-guidelines/README.md).

| Guide                                                                  | Purpose                                                                           |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [Getting started](./getting-started.md)                                | Dependencies, local environment, services and smoke checks                        |
| [Adding a module](./adding-a-module.md)                                | Schema, contracts, repository, service, routes and tests                          |
| [Database and migrations](./database-and-migrations.md)                | Schema-change workflow, migration warnings and repository queries                 |
| [Testing](./testing.md)                                                | Vitest, isolated integration targets and Playwright                               |
| [Performance verification](./performance-verification.md)              | Production-build timings, bundle size and interaction flows in Chromium           |
| [Custom locations and Near me](./custom-location-discovery-testing.md) | Save, search and filter custom places; test device location and fallback behavior |
| [Project image uploads](./project-image-upload-testing.md)             | Manual checks for scroll stability, progress, previews and slow polling           |
| [Troubleshooting](./troubleshooting.md)                                | Configuration, dependencies, framework typing and builds                          |
| [Shared UI review](./shared-ui-review.md)                              | Component gallery, states, behavior and approval checklist                        |
| [Company content](./company-content.md)                                | Maintain researched policy drafts, sample About content and public links          |
| [UI refresh handoff](./ui-refresh-handoff.md)                          | Phased rollout, current progress and delivery constraints                         |

See [visitor welcome form integration](./visitor-feed-preferences.md) for saving
home/location preferences and applying them to the public discovery feed.

The [critical E2E journeys](../../e2e/critical-journeys.md) and
[verification lifecycle check](../../e2e/verification-lifecycle.md) remain beside
their harness. Use [runbooks](../runbooks/README.md) for deployment and recovery.
