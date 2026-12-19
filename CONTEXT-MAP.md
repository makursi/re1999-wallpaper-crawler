# Context Map

## Contexts

- **Discovery** — asks the site's Gallery list and turns it into the Run's
  Wallpaper assets, each with the Gallery's own id, URL and file name.
  Owns: `src/core/discovery/discovery.ts`; orchestrated by RunService's Discovery
  stage (`src/application/services/run.service.ts`), with the list request itself in Gallery tracking's
  `src/core/source/re1999/gallery-client.ts`. Vocabulary in CONTEXT.md → Discovery.
- **Download** — consumes Discovery's Wallpaper assets and hands the bytes to the
  atomic write, which puts them in the Mirror. Owns:
  `src/core/download/download.ts`, its budget policy
  (`src/core/download/download-budget.ts`) and its write-time image check
  (`src/core/download/image-check.ts`); orchestrated by RunService's Download
  stage. Vocabulary in CONTEXT.md → Download.
- **Gallery tracking** — the site's own inventory of the gallery, the archive
  check against the data directory's `images/`, and the cross-run memory of
  which entries and file names have been seen. The state keeps the ids, the
  names history and the owner's asserted names; the Mirror is an archive of
  every Wallpaper the site has listed (ADR 0027).
  Owns: `src/core/source/re1999/gallery-client.ts` (the list request) and
  `src/core/source/re1999/gallery-schema.ts` (its payload and completeness),
  `src/core/gallery/gallery-state.ts` (`<data>/images/.gallery-state.json`);
  RunService fetches the list once as the Run's Discovery and writes the state
  at the end of the Run. Vocabulary in CONTEXT.md → Gallery tracking.
- **Wallpaper URL set** (shared) — the vocabulary for what counts as a
  Wallpaper lives in `src/core/wallpaper-url.ts`; the file names Discovery gives
  each asset, the mirror check and the report's Site asset false-positive check
  all read it, while Discovery's asset set comes from the Gallery list
  (ADR 0018). Vocabulary in CONTEXT.md → Shared.

## Relationships

- **Gallery list → Discovery → Download**: the list is the Run's Discovery
  (ADR 0018): Discovery turns each entry into an `ImageAsset` — the Gallery's id,
  its URL and its file name — so Download consumes exactly what the site lists
  and puts it in the data directory's `images/` through the atomic write
  (ADR 0019).
- **Wallpaper URL set → Download and the Mirror check**: Discovery names each
  asset's file with `wallpaperNameOf`, `isPresentWallpaperFile` is the presence
  rule the skip, the Mirror readings and the check probe share, and `isWallpaperFile`
  is the file-name rule the Mirror size counts by, so one vocabulary decides
  what is downloaded and what is counted.
- **Gallery list → Site asset filter (vocabulary)**: the rules in
  `src/core/wallpaper-url.ts` still decide what a Wallpaper is, but nothing on the
  Run's path drops a URL, so the false-positive check is vacuous
  (`{count: 0, urls: []}`) whenever the list was read and `null` when it was not.
- **Gallery list ↔ Mirror**: the Mirror is an archive, not a snapshot of
  today's list (ADR 0027). Today's list decides what is missing; the Gallery
  state's name history and the owner's asserted names decide which unlisted
  file is a retired entry and which file has never been listed or asserted;
  the rule partitions today's list, the history, the assertion and the
  complete files on disk into the five ledger buckets (listed present/missing,
  retired present/absent, unknown). The Mirror gap is `missing` and `extra`
  with their unchanged meanings; the retired groups in the same
  `gallery.mirror` block are archive readings, not gap members, and
  `retiredOnDisk` is a subset of `extra`.
- **Gallery list → Discovery**: one Run's URL set is the list, so
  `discovery.coverage` was always `1` when the list was read and `null` when it
  was not; #161 retired the key, because it could not vary (ADR 0018).
- **Run → Run log → `pnpm wallpaper check`**: a Run writes one JSONL log
  (`<data>/logs/run-<runId>.jsonl`), and the check command reads the newest to print the
  verdict from the report it carries, so a Run is known by its log rather than by
  a handle (ADR 0007, ADR 0009).

## Where things live

| Concern                                        | File |
|------------------------------------------------|------|
| The two roots                                  | `src/core/app-root.ts` |
| The composition root                           | `src/application/bootstrap.ts` (reads the configuration once, claims the data directory for a Run, builds the client, the logger and the storage, and binds the one atomic write) |
| Configuration (.env and `data/user.env`)       | `src/infrastructure/config/config-read.ts` (the schema and the layered read), `src/infrastructure/config/config.ts` (the one read, and the value it returns) |
| Data layout and its version marker             | `src/infrastructure/storage/data-layout.ts` |
| The Run claim (one Run per data directory)     | `src/infrastructure/storage/run-claim.ts` |
| The Gallery state file                         | `src/infrastructure/storage/gallery-state-file.ts` (the read/write mechanism) |
| The one atomic non-log write                   | `src/infrastructure/storage/atomic-write.ts` |
| Logging                                        | `src/infrastructure/logging/logger.ts` |
| The HTTP client                                | `src/infrastructure/http/http.ts` |
| The pipeline's unit (ImageAsset)               | `src/core/assets/image-asset.ts` |
| Wallpaper URL set / Site asset / presence rule | `src/core/wallpaper-url.ts` |
| Gallery list request (site endpoint)           | `src/core/source/re1999/gallery-client.ts` |
| Gallery list payload and completeness          | `src/core/source/re1999/gallery-schema.ts` |
| Gallery state (ids + names + asserted) + Mirror buckets | `src/core/gallery/gallery-state.ts` |
| Analysis/report                                | `src/core/report/report.ts` |
| Run log reader and verdict                     | `src/core/report/run-log.ts` |
| Newest Run log and the file probe              | `src/application/run-log-file.ts` |
| The pipeline contract (types only)             | `src/core/pipeline/stage.ts` |
| Orchestration (RunService)                     | `src/application/services/run.service.ts` |
| The verdict's use case (VerdictService)        | `src/application/services/verdict.service.ts` |
| The two CLI entries (glue)                     | `src/interfaces/cli/main.ts`, `src/interfaces/cli/check-run.ts` |
| The one command                                | `scripts/wallpaper.ts` (dispatches `run` or `check`) |
| Discovery (the list → the Run's assets)        | `src/core/discovery/discovery.ts` |
| Download                                       | `src/core/download/download.ts` |
| The download's budget policy                   | `src/core/download/download-budget.ts` |
| The write-time image check                     | `src/core/download/image-check.ts` |
| The pre-commit branch guard                    | `scripts/check-branch.mjs` |

The tests mirror the modules they test under `tests/src/`, under the same
directories as `src/`; the document tests under `tests/docs/` guard the committed
documents. CI runs `pnpm fmt:check`, `pnpm lint`, `pnpm typecheck` and `pnpm test`;
there is no build and no release (ADR 0025).
