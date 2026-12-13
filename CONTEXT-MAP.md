# Context Map

## Contexts

- **Discovery** — asks the site's Gallery list and turns it into the Run's
  Wallpaper URL set.
  Owns: `src/core/discovery/discovery.ts`; orchestrated by `src/core/main.ts` (step 1),
  with the list request itself in Gallery tracking's
  `src/core/gallery/gallery-source.ts`. Vocabulary in CONTEXT.md → Discovery.
- **Download** — consumes the Wallpaper URL set and writes files to disk.
  Owns: `src/core/download/download.ts`; orchestrated by `src/core/main.ts` (step 2).
  Vocabulary in CONTEXT.md → Download.
- **Gallery tracking** — the site's own inventory of the gallery, the mirror
  check against the data directory's `images/`, and the cross-run memory of
  which entries have been seen.
  Owns: `src/core/gallery/gallery-source.ts` (the list endpoint),
  `src/core/gallery/gallery-state.ts` (`<data>/images/.gallery-state.json`); `src/core/main.ts`
  fetches the list once as the Run's Discovery (step 1) and writes the state at
  the end of the Run (step 3). Vocabulary in CONTEXT.md → Gallery tracking.
- **Wallpaper URL set** (shared) — the vocabulary for what counts as a
  Wallpaper lives in `src/core/wallpaper-url.ts`; Download's input, the mirror check
  and the report's Site asset section all read it, while Discovery's URL set
  comes from the Gallery list (ADR 0018). Vocabulary in CONTEXT.md → Shared.

## Relationships

- **Gallery list → Discovery → Download**: the list is the Run's URL set
  (ADR 0018), so Download consumes exactly what the site lists and writes it to
  the data directory's `images/` (ADR 0019).
- **Wallpaper URL set → Download and the Mirror check**: Download names each
  file with `wallpaperNameOf`, and the mirror check counts the Mirror with
  `isWallpaperFile`, so one vocabulary decides what is downloaded and what is
  counted.
- **Gallery list → Site asset filter (vocabulary)**: the rules in
  `src/core/wallpaper-url.ts` still decide what a Wallpaper is, but nothing on the
  Run's path drops a URL, so the false-positive check is vacuous
  (`{count: 0, urls: []}`) whenever the list was read and `null` when it was not.
- **Gallery list ↔ Mirror**: the list is compared with the Wallpaper files on
  disk in both directions (missing / extra), which is what makes a Mirror gap
  visible.
- **Gallery list → Discovery**: one Run's URL set is the list, so
  `discovery.coverage` is `1` or `null` — kept as the gate's archive (ADR 0018).
- **Run → Run log → `check-run`**: a Run writes one JSONL log
  (`<data>/logs/run-<runId>.jsonl`), and `check-run` reads the newest to print the
  verdict from the report it carries, so a Run is known by its log rather than by
  a handle (ADR 0007, ADR 0009).

## Where things live

| Concern                                  | File |
|------------------------------------------|------|
| The two roots                            | `src/core/app-root.ts` |
| The composition root                     | `src/application/bootstrap.ts` (reads the configuration once, builds the client, the logger and the storage) |
| Configuration (.env and `data/user.env`) | `src/infrastructure/config/config-read.ts` (the schema and the layered read), `src/infrastructure/config/config.ts` (the one read, and the value it returns) |
| Data layout and its version marker       | `src/infrastructure/storage/data-layout.ts` |
| The Gallery state file                   | `src/infrastructure/storage/gallery-state-file.ts` (the read/write mechanism) |
| Logging                                  | `src/infrastructure/logging/logger.ts` |
| The HTTP client                          | `src/infrastructure/http/http.ts` |
| Wallpaper URL set / Site asset rules     | `src/core/wallpaper-url.ts` |
| Gallery list (site endpoint)             | `src/core/gallery/gallery-source.ts` |
| Gallery state + Mirror gap               | `src/core/gallery/gallery-state.ts` |
| Analysis/report                          | `src/core/report/report.ts` |
| Run log reader and verdict               | `src/core/report/run-log.ts` |
| Newest Run log and the file probe        | `src/core/run-log-file.ts` |
| Orchestration (the Run entry)            | `src/core/main.ts` |
| The verdict entry                        | `src/core/check-run.ts` |
| Discovery (the list → the Run's URL set) | `src/core/discovery/discovery.ts` |
| Download                                 | `src/core/download/download.ts` |
| The pre-commit branch guard              | `scripts/check-branch.mjs` |

The tests mirror the modules they test under `tests/src/core/`; the document tests
under `tests/docs/` guard the committed documents. CI runs `pnpm fmt:check`,
`pnpm lint`, `pnpm typecheck` and `pnpm test`; there is no build and no release
(ADR 0025).
