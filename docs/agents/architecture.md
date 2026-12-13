# The annotated architecture

The annotated tree of this repository: `src/` the program's source root, whose
`core/` child is the crawler; `tests/` the tests that mirror it; and `docs/` and
`scripts/` beside them. Each module gets one line — what it owns, and whether it
is unit-tested — so this is the authority the standards review cites for module
ownership: open it before moving a module, or before deciding which file owns a
rule. The steering file (`AGENTS.md`) keeps the orientation and the pointer to
this document. Its lines are kept current as the modules and tests change.

```
src/                             — the program's source root
└── core/                        — the crawler
    ├── app-root.ts              — the two injected roots: RE1999_APP_ROOT / RE1999_DATA_ROOT or their caller fallbacks; nothing derives either from module position (unit-tested)
    ├── config.ts                — the pipeline's eager configuration: reads the two layers at import (an unusable pair fails a Run before it starts) and exports the constants the pipeline imports
    ├── config-read.ts           — the configuration schema's one home: parseConfig (strict), readConfig (tolerant), readLayeredConfig (.env over defaults, data/user.env over the app layer), the data-relative defaults, the Gallery list URL, and the User-Agent default (no eager parse; re-exported by config.ts) (unit-tested)
    ├── data-layout.ts           — the arrangement inside the data directory: images/, logs/, the layout.json version marker, and the forward-only same-volume rename of a pre-#80 checkout (unit-tested; never deletes)
    ├── logger.ts                — pino: pretty console + synchronous JSONL Run log (ADR 0007)
    ├── main.ts                  — orchestration: ask the gallery list → download its URLs → check the list → report
    ├── check-run.ts             — the verdict CLI: newest Run log + Gallery state + file probe → print, exit 0/1
    ├── wallpaper-url.ts         — the Wallpaper URL set's vocabulary: isImageUrl, wallpaperNameOf, isWallpaperFile, Site asset rules, splitWallpaperUrls (unit-tested; the rules are vocabulary now, off the Run's path — ADR 0018)
    ├── run-log-file.ts          — the newest Run log's name and the file probe, the verdict's filesystem input (unit-tested)
    ├── assets/
    │   └── image-asset.ts       — the pipeline's unit: ImageAsset carries the Gallery's own id, the URL and the file name Download writes; category/mimeType/bytes are declared and kept absent, and there is no status (unit-tested)
    ├── discovery/
    │   └── discovery.ts         — Discovery: turns the Gallery list into the Run's ImageAsset set, the report's Discovery counters and the Site asset check (the list request itself stays in source/re1999/gallery-client.ts; unit-tested)
    ├── download/
    │   └── download.ts          — parallel batch downloads of the Run's ImageAssets via undici (injected client and site inputs), no session, 403 retry (unit-tested)
    ├── gallery/
    │   └── gallery-state.ts     — cross-run id set + mirror check, writes <data>/images/.gallery-state.json (unit-tested)
    ├── report/
    │   ├── report.ts            — pure analysis: detectLeaks, classifyOutcomes, buildRunReport (unit-tested)
    │   └── run-log.ts           — the reverse: parseRunReport + assessRun, the three-state verdict, reading both the current and the pre-#161 report shape (unit-tested)
    └── source/
        └── re1999/
            ├── gallery-client.ts — the Gallery list request: the endpoint, the POST body, the timeout, and every failure normalised into GallerySourceError (unit-tested)
            └── gallery-schema.ts — the list payload's zod schema, parseGalleryList, and the short-page refusal; officialNamesOf and falsePositivesAmong (unit-tested)
tests/                       — mirrors the sources it tests
├── src/
│   └── core/                — the crawler's tests
│       ├── app-root.test.ts
│       ├── config-read.test.ts
│       ├── data-cycle-survival.test.ts
│       ├── data-layout.test.ts
│       ├── logger.test.ts
│       ├── run-entry-end-to-end.test.ts
│       ├── run-log-file.test.ts
│       ├── wallpaper-url.test.ts
│       ├── assets/
│       │   └── image-asset.test.ts
│       ├── discovery/
│       │   └── discovery.test.ts
│       ├── download/
│       │   └── download.test.ts
│       ├── gallery/
│       │   └── gallery-state.test.ts
│       ├── report/
│       │   ├── fixtures/          — the two Run logs the tolerance is pinned on: written before and after the report's retirement (#161)
│       │   ├── list-run-report.test.ts
│       │   ├── report.test.ts
│       │   └── run-log.test.ts
│       └── source/
│           └── re1999/
│               ├── gallery-client.test.ts
│               └── gallery-schema.test.ts
└── docs/                    — the tests whose subject is a committed document, not source
    ├── adr-index.test.ts    — every ADR in docs/adr/ has an index line, and every line names one (#109)
    ├── readme-styleguide.test.ts — the README style guide is committed and the steering file points at it (#125)
    ├── readme.test.ts       — the product document's facts and the licence agreement (#121, #150)
    └── steering-file.test.ts — the two pointers AGENTS.md must keep, at docs/agents/architecture.md and CODING_STANDARDS.md, resolve, and its size stays inside its budget (#134, #135)
docs/
├── adr/                     — one decision per file, indexed by subject in docs/adr/README.md (#109)
├── agents/                  — these files: how agents read the repo
├── notes/                   — one design note per topic, explained by docs/notes/README.md
└── readme-styleguide.md     — the standard a README change is held to (#125)
scripts/
└── check-branch.mjs         — pre-commit guard: refuse to commit on the default branch
```

`LICENSE` at the root is MIT, with a plain statement that the wallpapers belong
to the official site and that this project stores or distributes none;
`package.json`'s `license` field is the same word rather than a second truth.
`tests/docs/readme.test.ts` pins that agreement.

A Run's data lives in the data directory — the repository root's `data/` child,
or whichever root `RE1999_DATA_ROOT` names: `<data>/images` (the Mirror),
`<data>/logs` (the Run logs) and `<data>/layout.json` (the version marker), with
`<data>/user.env` for local overrides (#78).
`src/core/data-layout.ts` owns that arrangement and the marker; a pre-#80
checkout is migrated by a same-volume rename on the first start, and an
unrecognised or newer layout refuses to start instead of guessing. Nothing under
the data directory is ever deleted by the program (ADR 0019).

Tests mirror the source tree under `tests/` (`src/core/report/report.ts` →
`tests/src/core/report/report.test.ts`); `vitest.config.ts` scopes collection to
`tests/**/*.test.ts`, so a test file left in a source tree never runs. There is
one deliberate exception: a test whose subject is a committed document rather
than source follows the document, never a feature or a source path. It keeps the
document's basename — `tests/docs/readme-styleguide.test.ts` guards
`docs/readme-styleguide.md` and the steering file's pointer at it,
`tests/docs/readme.test.ts` guards `README.md` — or, where the prose has its own
word for the document, the repository's name for it: `tests/docs/adr-index.test.ts`
guards the index over `docs/adr/`, and `tests/docs/steering-file.test.ts` guards
the steering file's two pointers — at `docs/agents/architecture.md` and
`CODING_STANDARDS.md` — and its size budget (#134, #135).

**Discovery is the Gallery list** (ADR 0018, closing the gate ADR 0006 opened):
the site's own list endpoint returns every entry and every `pictureUrl` in one
unauthenticated request, and before #76 that list was only the authority the
browser capture was checked against. Now it *is* the URL set — one Run covers the
whole gallery — which also makes `gallery.officialTotal` exact and the
new-vs-known delta id-keyed. A Run has no browser, no session and no captured
traffic to filter; the Site asset rules in `src/core/wallpaper-url.ts` remain the
vocabulary for "is this a Wallpaper", off the Run's path.
