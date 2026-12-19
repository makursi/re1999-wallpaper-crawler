# Module ownership

The CLI runs from source. [ADR 0026](../adr/0026-the-crawler-is-a-layered-modular-monolith.md)
explains the layer boundaries. [The layer test](../../tests/src/layer-boundary.test.ts)
checks relative imports against the source tree.

## Dependencies

| Layer | Responsibility | Allowed cross-layer imports |
| --- | --- | --- |
| interfaces | Command output, errors and exit status | application |
| application | Configuration, composition and orchestration | core and infrastructure |
| core | Domain rules and contracts | none |
| infrastructure | HTTP, storage, configuration and logging | only the two edges below |

The config reader uses `core/app-root.ts` for the data root. The Gallery state
adapter uses `core/gallery/gallery-state.ts` for the state type and version.
Document any new exception with its reason in the layer test.

## Trace a Run

1. [Dispatcher](../../scripts/wallpaper.ts) selects the CLI entry.
   [Bootstrap](../../src/application/bootstrap.ts) resolves the configuration,
   obtains a Run claim before layout changes and binds the mechanisms.
   Check commands take no claim. The Run entry releases it in a finally block.
2. [Run service](../../src/application/services/run.service.ts) links Discovery,
   Download and Report through [Stage](../../src/core/pipeline/stage.ts).
   The [Gallery client](../../src/core/source/re1999/gallery-client.ts) supplies
   one list to [Discovery](../../src/core/discovery/discovery.ts) and Gallery tracking.
3. [Download](../../src/core/download/download.ts) schedules assets and reports outcomes.
   [Attempt](../../src/core/download/attempt.ts) owns deadlines, retry and failure
   classification. [Image validation](../../src/core/download/image-check.ts)
   checks the stream edges. [Archive storage](../../src/infrastructure/storage/archive.ts)
   owns temporary files, hashing and publication.
4. [Mirror scanning](../../src/infrastructure/storage/mirror-size.ts) supplies
   file sizes. [Gallery rules](../../src/core/gallery/gallery-state.ts) merge
   observations with history. [Report](../../src/core/report/report.ts) builds
   the record emitted before the terminal summary.

## Trace a check

[Log selection and disk probe](../../src/application/run-log-file.ts) feed
[the verdict service](../../src/application/services/verdict.service.ts).
[Run log rules](../../src/core/report/run-log.ts) parse and assess the report.
[Integrity service](../../src/application/services/integrity.service.ts)
scans the current files independently. [CLI check](../../src/interfaces/cli/check-run.ts)
combines the exit status.

## Change safely

Use the corresponding tests under `tests/src/`. The [CLI suite](../../tests/src/interfaces/cli/wallpaper-command-end-to-end.test.ts)
runs real commands against isolated data and a local server. For data layout
changes also check [data survival](../../tests/src/core/data-cycle-survival.test.ts)
and [the storage adapter](../../src/infrastructure/storage/data-layout.ts).
