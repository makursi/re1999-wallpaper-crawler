# The annotated architecture

The annotated tree of this repository: `src/` the program's source root, whose
four children are the layers — `interfaces/` (argv, printing and the exit code),
`application/` (the use cases and the composition root), `core/` (the rules) and
`infrastructure/` (the mechanisms); `tests/` the tests that mirror it; and
`docs/` and `scripts/` beside them. Each module gets one line — what it owns, and
whether it is unit-tested — so this is the authority the standards review cites
for module ownership: open it before moving a module, or before deciding which
file owns a rule. The steering file (`AGENTS.md`) keeps the orientation and the
pointer to this document. Its lines are kept current as the modules and tests
change.

```
src/                             — the program's source root (a layout, not a layer — ADR 0026)
├── interfaces/                  — argv, printing and the process exit code; imports application/ only
│   └── cli/
│       ├── main.ts              — the `run` command's glue: start the composition root → RunService → the terminal summary; owns the exit code (exercised by the end-to-end command test)
│       ├── check-run.ts         — the `check` command's glue: start the composition root → VerdictService → the verdict printer; owns exit 0/1 (exercised by the end-to-end command test)
│       ├── entry.ts             — what both entries share: the migration notice and the one failure path (a layout or Run refusal as itself, anything else as `Fatal:`), so the two glue files cannot spell them differently (exercised by the end-to-end command test)
│       ├── summary.ts           — the Run's terminal summary: the download numbers, the failures, the Mirror size and the Gallery total
│       └── verdict.ts           — the check command's output: the three-state verdict, the archive ledger readings (everListed, missing, extra, retired, unknown, retired missing), the defects and the explained reasons naming the unknown files, one line each
├── application/                 — the sequence and the use cases; imports core/ and infrastructure/
│   ├── bootstrap.ts             — the one composition root: reads the configuration once, claims a Run's resolved data directory for the Run's lifetime, refuses an unusable configuration, a busy data directory or an unsupported data layout before anything is written, then builds the storage for both commands — the Gallery state and the Mirror's size — and, for a Run, the logger, HTTP client and atomic write; a check takes no claim (exercised by the end-to-end command test)
│   ├── run-log-file.ts          — the newest Run log's name and the file probe (which shares isPresentWallpaperFile), the check command's filesystem input (unit-tested)
│   └── services/
│       ├── run.service.ts       — RunService: writes `run_meta` and the user notice, links Discovery → Download → Report, returns the report; the Gallery-state refresh reads the Mirror's entries and sizes (an unreadable entry reads absent, so the log still gets its report) and hands them to the rule, which also grows the names history and preserves the owner's assertion (exercised by the end-to-end command test)
│       └── verdict.service.ts   — VerdictService: the newest Run log, the Gallery state and the file probe → the three-state verdict the check command prints (unit-tested)
├── core/                        — the rules: no rule module reads a configuration, writes a file of its own accord, or imports application/ or infrastructure/
│   ├── app-root.ts              — the two injected roots: RE1999_APP_ROOT / RE1999_DATA_ROOT or their caller fallbacks; nothing derives either from module position (unit-tested)
│   ├── wallpaper-url.ts         — the Wallpaper URL set's vocabulary: isImageUrl, wallpaperNameOf, isWallpaperFile, isPresentWallpaperFile (the one presence rule: a non-hidden name and a non-zero size), Site asset rules, splitWallpaperUrls (unit-tested; the Site asset rules are vocabulary now, off the Run's path — ADR 0018)
│   ├── pipeline/
│   │   └── stage.ts             — the pipeline contract, types only: Stage<I, O> and RunContext; no registry, no executor
│   ├── assets/
│   │   └── image-asset.ts       — the pipeline's unit: ImageAsset carries the Gallery's own id, the URL and the file name Download puts the bytes under; category/mimeType/bytes are declared and kept absent, and there is no status (unit-tested)
│   ├── discovery/
│   │   └── discovery.ts         — Discovery: turns the Gallery list into the Run's ImageAsset set, the report's Discovery counters and the Site asset check (the list request itself stays in source/re1999/gallery-client.ts; unit-tested)
│   ├── download/
│   │   ├── download-budget.ts   — the pure budget policy: the 25 KB/s rate floor, the 60 s floor, the 10 min ceiling, the flat 5 min cap when no length is declared, and downloadBudgetMs(declaredLength), the one budget an attempt spends (unit-tested)
│   │   ├── download.ts          — continuous bounded downloads of the Run's ImageAssets, grouped inputs with the injected client, site and atomic write — attempt.ts streams chunks to archive.ts and validates image edges before publication; the skip asks isPresentWallpaperFile, so a 0-byte file is fetched again and the batch logs one untracked warning naming what it repaired; one attempt spends one budget from download-budget.ts — the header phase is bounded by the 60 s floor and the body timer gets the remainder of downloadBudgetMs(declaredLength) counted from the attempt's start, both sharing one abort controller; one classifier decides every failure's class, status and retryability for both the retry rule and the failed outcome; a transient failure — a 403, a 5xx, a rejected request or a timeout — gets one more attempt immediately (at most two attempts per download, only the 403 branch escalating the browser headers, every other class resending the first attempt's), while a permanent failure (any other 4xx, a failed write, a body that is not an image) fails once; the body is checked by image-check before the write and a refusal never calls it; a failed outcome carries its class — `timeout` when the deadline aborted it, `http` for a status, `not-an-image` when the bytes failed the check, `network` for a rejected request, `write` for a failed write — and the batch logs it — no session (unit-tested)
│   │   └── image-check.ts       — the write-time image check: a head table (JPEG `FF D8 FF`, PNG, GIF, WebP) and the tail rules with their tolerance windows (JPEG's end-of-image within the last 512 bytes, PNG's IEND within 64, GIF's 0x3B within 64, WebP's RIFF length equal to the actual length minus eight), on bytes already in memory; no image library, no second runtime; unit-tested
│   ├── gallery/
│   │   └── gallery-state.ts     — the cross-run id and file-name history, the owner's asserted names, the five-bucket Mirror ledger (listed present/missing, retired present/absent, unknown), its ever-listed count and the unknown-file subtraction the Run warning and the verdict share, as rules only; the snapshot carries each directory entry's name and byte count (null when unreadable), so the rule decides presence (unit-tested)
│   ├── report/
│   │   ├── report.ts            — pure analysis: classifyOutcomes and buildRunReport, the failed outcome's class, the failure groups that group by status when there is one and by class when there is not, and the archive counts the report carries (unit-tested)
│   │   └── run-log.ts           — the reverse: parseRunReport + assessRun, the three-state verdict with clean-when-every-extra-is-retired and the unknown bucket read from the gallery rule's subtraction, reading the current and pre-#161 report shapes with the pre-#186 archive keys optional too, the failure class optional so a pre-#178 log still reads (unit-tested)
│   └── source/
│       └── re1999/
│           ├── gallery-client.ts — the Gallery list request: the endpoint, the POST body, the timeout, and every failure normalised into GallerySourceError; the HTTP client is injected (unit-tested)
│           └── gallery-schema.ts — the list payload's zod schema, parseGalleryList, and the short-page refusal; officialNamesOf and falsePositivesAmong (unit-tested)
└── infrastructure/              — the mechanisms: http, config, logging and storage; imports no application/, and reaches core/ only through the allow-list (below)
    ├── config/
    │   ├── config-read.ts       — the configuration schema's one home: parseConfig (strict), readConfig (tolerant), readLayeredConfig (.env over defaults, data/user.env over the app layer), the data-relative defaults, the Gallery list URL, and the User-Agent default (parses nothing at import; unit-tested)
    │   └── config.ts            — the configuration, read once: loadConfig reads both layers in one call, refuses an unusable one with the schema's ZodError, and returns the values and paths a caller hands down (unit-tested)
    ├── http/
    │   └── http.ts              — the program's HTTP client: undici's fetch, the one place the implementation is named; the Gallery request and Download each take the smallest shape of it they use (exercised by the end-to-end command test)
    ├── logging/
    │   └── logger.ts            — pino: pretty console + synchronous JSONL Run log, with the level injected (ADR 0007) (unit-tested)
    └── storage/
        ├── atomic-write.ts      — the one atomic write: the payload goes to a hidden temporary sibling (`.` + final name + `.` + a unique token + `.part`), then a same-volume rename creates the final name; no fsync, a failure commits nothing, a leftover is never deleted; the Gallery state, the layout marker and Download write through it (unit-tested)
        ├── data-layout.ts       — the arrangement inside the data directory: images/, logs/, the layout.json version marker (written through the atomic write), and the forward-only same-volume rename of a pre-#80 checkout (unit-tested; never deletes)
        ├── error-code.ts        — the one Node error-code reading the storage mechanisms share: whether an unknown thrown value is an error with a given `code` (unit-tested)
        ├── gallery-state-file.ts — the Gallery state file's read and atomic write: images/.gallery-state.json, with a missing, corrupt or superseded record read as "no record yet" and a record written before `names` or `asserted` read as having neither (unit-tested)
        ├── archive.ts           — stream to a temporary file and publish its SHA-256 reference and image
        ├── mirror-size.ts       — the Mirror's total size in bytes for the terminal summary: the directory read and the stat sum, with core's Wallpaper-name rule injected (unit-tested)
        └── run-claim.ts         — the one-Run-per-data-directory claim: one OS-held name hashed from the resolved data directory (a Windows named pipe on the supported platform, or a Linux abstract Unix socket for CI/test-platform support), exclusive on bind and released when its holder closes or dies; no file, no staleness rule, and a typed refusal in the data-layout house style (unit-tested)
tests/                       — mirrors the sources it tests
├── src/
│   ├── layer-boundary.test.ts — the import graph of src/ over the whole tree: the four layers' one-way edges and the infrastructure → core allow-list; the enforcement of ADR 0026 (#162)
│   ├── interfaces/          — the command's tests
│   │   └── cli/
│   │       └── wallpaper-command-end-to-end.test.ts — the `wallpaper` command as a real child process: a Run against a stub origin, the repair of a seeded 0-byte Wallpaper (its bytes, no `.part`, a clean report and the one untracked warning), a Wallpaper whose 200 body is not an image (exit 0, the report's class, no file under the name and a `defect` check exit 1 for the missing listed Wallpaper), the retired-vs-unknown archive report from the name history and from the owner's assertion and the check it feeds (clean when every extra is retired, explained naming the unknown file), the one-Run-per-data-directory refusal while a Run is in flight (a third start after it exits, a killed holder, two data roots and `check` in flight), and the other refusals (a usage error, a newer layout, an unusable configuration)
│   ├── application/         — the use cases' tests
│   │   └── services/
│   │       └── verdict.service.test.ts — the newest-Run question answered from real logs, Gallery state and Mirror files
│   ├── core/                — the rules' tests
│   │   ├── app-root.test.ts
│   │   ├── data-cycle-survival.test.ts
│   │   ├── run-log-file.test.ts
│   │   ├── wallpaper-url.test.ts
│   │   ├── assets/
│   │   │   └── image-asset.test.ts
│   │   ├── discovery/
│   │   │   └── discovery.test.ts
│   │   ├── download/
│   │   │   ├── download-budget.test.ts — the budget's corners: the floor, the rate-derived middle, the ceiling and the no-length cap
│   │   │   ├── download.test.ts
│   │   │   └── image-check.test.ts — the head table, the tail windows and the WebP RIFF length as direct cases
│   │   ├── gallery/
│   │   │   └── gallery-state.test.ts
│   │   ├── report/
│   │   │   ├── fixtures/          — the two Run logs the tolerance is pinned on: written before and after the report's retirement (#161)
│   │   │   ├── list-run-report.test.ts
│   │   │   ├── report.test.ts
│   │   │   └── run-log.test.ts
│   │   └── source/
│   │       └── re1999/
│   │           ├── gallery-client.test.ts
│   │           └── gallery-schema.test.ts
│   └── infrastructure/      — the mechanisms' tests
│       ├── config/
│       │   ├── config-read.test.ts
│       │   └── config.test.ts
│       ├── logging/
│       │   └── logger.test.ts
│       └── storage/
│           ├── atomic-write.test.ts — the write's observable state: a final name only through the rename, an existing target replaced, a failure leaves it untouched and its temporary file behind, and the name's three properties read from the Mirror's side
│           ├── data-layout.test.ts
│           ├── error-code.test.ts
│           ├── gallery-state-file.test.ts
│           ├── mirror-size.test.ts — the summary's Mirror size: Wallpaper files only, `null` without a Mirror
│           └── run-claim.test.ts — the claim's own promise: a second claim on one data directory fails, releasing the first frees it, two data directories stay independent, and two spellings resolve to one claim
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
├── check-branch.mjs         — pre-commit guard: refuse to commit on the default branch
└── wallpaper.ts             — the one command: `run` and `check` read the first word and await that entry; a bare invocation prints the usage and exits 1
```

The layers' edges are one-way (ADR 0026), and `tests/src/layer-boundary.test.ts`
is their enforcement: it reads the import graph of `src/` — the relative
`import` and `export ... from` specifiers, with each `.js` specifier mapped to
the `.ts` file it names — and a violation names the rule, the importing file,
the imported file and the fix away from the layer. `node:` built-ins and package
specifiers are outside the graph, and a relative specifier that resolves to no
file fails rather than being skipped. `application/` may import `core/` and
`infrastructure/`; it is the only layer that may know both a rule and a
mechanism. The four rules:

1. `core/` imports neither `application/` nor `infrastructure/`.
2. `interfaces/` imports `application/` only — no `core/`, no `infrastructure/`.
3. `infrastructure/` imports no `application/`.
4. `infrastructure/` → `core/` only through this exact allow-list, each edge
   with its reason:
   - `config/config-read.ts` → `core/app-root.ts` — the data-root default the
     layered read needs;
   - `storage/gallery-state-file.ts` → `core/gallery/gallery-state.ts` — the
     Gallery state's type and version.

   Any other `infrastructure/` → `core/` edge fails, so a new one must be added
   to the allow-list with a reason rather than appear quietly.

`src/core/pipeline/stage.ts` is the pipeline contract and nothing else. A stage
is a value, `{ name, run(input, context) }`, and `RunService` links the stages in
order — Discovery, Download and Report. There is no registry and no executor, so
adding a validation pass is adding a stage and one link, not editing an entry.

`scripts/wallpaper.ts` is the one command: `pnpm wallpaper run` starts a Run and
`pnpm wallpaper check` reads what it left behind. The dispatcher reads the first
word and awaits the named entry, so each entry keeps its own printing and exit
code; an invocation with no subcommand is refused rather than treated as a Run.

`LICENSE` at the root is MIT, with a plain statement that the wallpapers belong
to the official site and that this project stores or distributes none;
`package.json`'s `license` field is the same word rather than a second truth.
`tests/docs/readme.test.ts` pins that agreement.

A Run's data lives in the data directory — the repository root's `data/` child,
or whichever root `RE1999_DATA_ROOT` names: `<data>/images` (the Mirror),
`<data>/logs` (the Run logs) and `<data>/layout.json` (the version marker), with
`<data>/user.env` for local overrides (#78).
`src/infrastructure/storage/data-layout.ts` owns that arrangement and the marker;
a pre-#80 checkout is migrated by a same-volume rename on the first start, and an
unrecognised or newer layout refuses to start instead of guessing. Nothing under
the data directory is ever deleted by the program (ADR 0019).

The Mirror is an archive of every Wallpaper the site has ever listed, not a
snapshot of today's list (ADR 0027). Today's Gallery list decides what is still
missing; the Gallery state's `names` history (which grows by union and is never
pruned) and the owner's `asserted` names (which every Run preserves unchanged)
decide which unlisted file is a retired entry; a complete file no list has
named and the owner has not asserted is unknown.
`src/core/gallery/gallery-state.ts` computes the five buckets and their
ever-listed count in one place, and its `unknownOnDiskOf` is the one
`extraOnDisk` minus `retiredOnDisk` subtraction the Run's warning and the
verdict read. The report carries `gallery.everListed`,
`gallery.mirror.retiredOnDisk` and `gallery.mirror.retiredMissingFromDisk`
beside the unchanged `missingFromDisk`, `extraOnDisk` and `defects.mirrorGap`
(#186, #188); the Mirror gap is `missingFromDisk` and `extraOnDisk`, and the
two retired groups are archive readings in the same `gallery.mirror` block,
not gap members. Nothing is moved, renamed or deleted for a classification.

A Run also claims its resolved data directory for its lifetime
(`src/infrastructure/storage/run-claim.ts`): one OS-held name, a Windows named
pipe — the program's supported platform — or, on Linux only as CI/test-platform
support, an abstract Unix socket with the same no-file, exclusive and
released-on-close properties; other POSIX platforms are refused. The name is
hashed from the resolved path, exclusive on bind and released when the Run ends
or the process dies. A second Run on one directory refuses before it writes
anything, while a Run on another root and `check` (which takes no claim) proceed;
no file is created and nothing is deleted. The decision and its rejected
alternatives are in `docs/notes/concurrent-runs.md` (#182).

The configuration lives in `src/infrastructure/config/`: `config-read.ts` is the
schema's one home and reads `.env` and `data/user.env` over the schema's defaults
(the user layer wins), and `config.ts` is the one call (`loadConfig`) that reads
it. Importing either parses nothing; `src/application/bootstrap.ts` performs the
read once and hands the resulting value to the entry, so a Run that cannot read
its configuration still fails before anything is written, and a check never
opens a log directory by asking for a configuration.

Tests mirror the source tree under `tests/` (`src/core/report/report.ts` →
`tests/src/core/report/report.test.ts`); `vitest.config.ts` scopes collection to
`tests/**/*.test.ts`, so a test file left in a source tree never runs. The one
test whose subject is the source root rather than a module mirrors `src/`
itself: `tests/src/layer-boundary.test.ts` reads the graph over everything
under it (#162). The one end-to-end seam follows the command rather than a
module: it starts `scripts/wallpaper.ts` as a real child process, so
`tests/src/interfaces/cli/` holds it. There is one deliberate exception to
mirroring source: a test whose subject is a committed document rather than
source follows the document, never a feature or a source path. It keeps the
document's basename —
`tests/docs/readme-styleguide.test.ts` guards `docs/readme-styleguide.md` and the
steering file's pointer at it, `tests/docs/readme.test.ts` guards `README.md` —
or, where the prose has its own word for the document, the repository's name for
it: `tests/docs/adr-index.test.ts` guards the index over `docs/adr/`, and
`tests/docs/steering-file.test.ts` guards the steering file's two pointers — at
`docs/agents/architecture.md` and `CODING_STANDARDS.md` — and its size budget
(#134, #135).

**Discovery is the Gallery list** (ADR 0018, closing the gate ADR 0006 opened):
the site's own list endpoint returns every entry and every `pictureUrl` in one
unauthenticated request, and before #76 that list was only the authority the
browser capture was checked against. Now it *is* the URL set — one Run covers the
whole gallery — which also makes `gallery.officialTotal` exact and the
new-vs-known delta id-keyed. A Run has no browser, no session and no captured
traffic to filter; the Site asset rules in `src/core/wallpaper-url.ts` remain the
vocabulary for "is this a Wallpaper", off the Run's path.
