---
name: save-images
description: Run the wallpaper scraper for the Bluepoch gallery. Use when the user wants to save or re-scrape wallpapers, or asks whether the newest Run was clean.
---

# Save Images

The operating procedure for the wallpaper scraper: ask the Bluepoch site for its
gallery list, download the Wallpaper URL set to disk, and prove the Run was
clean. There is no browser in the pipeline — no Chrome, no `@playwright/cli`, no
session (ADR 0018) — and nothing is built or served ahead of a Run: the
repository is the program.

## The run

A scrape is three steps; each ends on a state you can check.

**Preflight — machinery and access.** A Run needs a usable layered configuration
(`.env`, or `data/user.env`, with `BASE_ORIGIN`); zod validates every key at
startup and fails fast. `.env` needs nothing from you.

A Run requires **full sandbox access on its first call**, and that is
structural, not environmental — ask for it up front instead of discovering it
by failing. Confined sandbox modes forbid named pipes, and the esbuild service
tsx starts needs one, so the Run dies with `spawn EPERM`. pnpm may also need its
store operation lock at `%LOCALAPPDATA%\pnpm-store-operation-locks\all-stores.lock`
— outside the workspace — and fail with
`ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK` (os error 5, access denied). The
approval reason is read by the user, so give them the cause in the language they
wrote their request in:

> The scraper's tsx loader starts a compiler service through a pipe, which the
> confined sandbox forbids, and pnpm may need its store lock outside this
> workspace — it needs full sandbox access for the Run.

That buys one predictable approval at a moment you choose. The known
alternatives are dead ends, already measured — do not re-test them, and never
answer a denial with a "retry another way", which the harness rules forbid
outright (the 2026-10-18 session lost five calls to exactly that): another
launcher cannot avoid the pipes, because it is the pipeline's *own* children
that need them; `node node_modules/tsx/dist/cli.mjs` is the same tsx; and
`node src/interfaces/cli/main.ts` under Node's native type stripping dies at module
resolution, because the source imports siblings with `.js` specifiers Node does
not rewrite to `.ts` — which is why ESM with tsx stands (ADR 0003). The
measurements are in HISTORY.md.

_Done when `.env` is known to validate, and the sandbox-access request for the
Run's first call is ready to send._

**Run — one command, launched as a background job.** `pnpm wallpaper run`
(tsx runs `scripts/wallpaper.ts run`, which starts
`src/interfaces/cli/main.ts`). It is the one command that starts a Run, for a user as
much as for a session. One request to the gallery list (about a second) and the
download batches stream into `data/logs/run-<ts>.jsonl` — in the log, since a
background job has no terminal to watch. The Run has no browser child to outlive
it, so the wrapper exits with the Run.

One data directory runs one Run at a time: a second `pnpm wallpaper run` on the
same data directory is refused before it writes anything, with a Chinese message
naming the directory. Wait for the Run in flight (or read its log with
`pnpm wallpaper check`) instead of starting another; a Run on a different data
directory is not refused, and a killed Run releases the claim because the OS
holds it. The program's supported platform is Windows, where the claim is a named
pipe; the Linux abstract Unix socket is CI/test-platform support with the same
no-file, exclusive, released-on-close properties, and other POSIX platforms are
refused.

The proof is the state, never the process exit code. Three things say the Run
finished and are checked by one command, **`pnpm wallpaper check`** (exit 0 for
`clean`/`explained`, 1 for `defect`): the Run log carries a `run_report`, the
Gallery state carries that report's `runId`, and the report's claimed new files
are on disk and non-empty. A Run log that stops before its `run_report` is a defect in the
log, not evidence the Run failed — read `data/images/.gallery-state.json` first, as
the missing-report trap below says, which separates "finished, log lost" from
"never got there".

_Done when a `run_report` is in the Run log, the Gallery state carries the same
`runId`, and the claimed new files are on disk and non-empty — `pnpm wallpaper check`
answers all three, and the process exit code is not the proof either way._

**Verify — the Run report.** One command reads the newest Run log and prints the
Run's verdict, `pnpm wallpaper check`, passing the report's defect block through
verbatim and separating the routine classes from the rest:

- `clean` (exit 0) — no defect at all, including a Mirror whose only extras are
  retired entries: retired art on disk is the archive working, not a gap. A log
  written before #186 carries no `retiredOnDisk`, so with extras it cannot be
  clean — it keeps the verdict it had (`explained`), and old clean logs stay
  clean.
- `explained` (exit 0) — only a `discoveryLeak` whose leaked URLs are **all**
  also in the report's `siteAssets.urls` (the subset rule; only a log written
  before #161 still carries both keys, and its leak is empty because #76 had
  stopped producing one), or only extra files the archive cannot account for.
  That remainder is the **unknown bucket**: `extraOnDisk` minus
  `retiredOnDisk`. The check prints its count on the Mirror line and names
  every unknown file under `Explained`; a log without `retiredOnDisk` names
  all of its extras. They are still printed and named, so the decision gets
  recorded; the verdict only keeps them from reading as failures.
- `defect` (exit 1) — anything else, including a Wallpaper today's list names
  and the disk lacks (`mirrorGap.missing`), a missing `run_report`, a Gallery
  state whose `runId` does not match (or an unreadable one), a claimed new file
  the check rejects, and every not-checked reading.

Gate on the exit code when you only need the verdict; read the output when you
need the numbers. It is the one command's `check` subcommand
(`tsx scripts/wallpaper.ts check`), so it needs the same sandbox access as the
Run. When the output is not enough, read the log by hand:
each Run writes one JSONL file in `data/logs/` (`run-<runId>.jsonl`; Runs from before
the rename wrote `save-wallpapers-<runId>.jsonl`, and both count as a Run log);
read the newest. Grep `"type":"run_report"` — one structured record with all
metrics and the detected defects, the basis for judging stability, finding
defects and proposing optimizations. One neighbour sets it in context:
`"type":"run_meta"` carries the runId, the start time and the config snapshot (to
rule out config drift); the discovery-script records older logs carry
(`DISCOVERY_SCRIPT_SHA`, `"type":"discovery_script"`) went with the browser
crawl (#76) and are context, never a verdict input.

Judge the report block by block:

- **Discovery**: `discovery.converged` is now "the gallery list answered", and
  `combinedCount` equals the list's entry count (shown next to
  `gallery.officialTotal`); `networkCount` is the deduplicated URL count and
  `discoveryDurationMs` the list request's time. A log written before #161 also
  carries `coverage` (`1` whenever the list was read — the URL set *is* the
  list, so the old 18–45% screening number is retired, ADR 0018) and the four
  zero counters (`stableRounds`, `totalIdleSec`, `domCount`,
  `thumbnailsClicked`); the current writer emits neither. A `coverage: null` in
  an old log means the list was not read, which also sets
  `gallerySourceUnavailable` and `emptyResult`.
- **Download**: `download.successRate` = ok / (ok+failed),
  `download.rescueRate` = `retryRescued / retryTotal`: the share of retried
  downloads the second attempt rescued, whichever transient class failed.
  `download.failed`, `download.statusHistogram`, `download.failureGroups`.
  Each entry in `download.failures` carries its `class`; `failureGroups` groups
  by `status` when the failure had one and by `class` when it did not, so a
  rejected request — `class: "network"`, no status — is countable there (#178).
  An entry whose `retried` is true is one the Transient retry was tried on and
  still failed: the first attempt failed with a transient class (a 403, a 5xx, a
  rejected request or a timeout), so one more attempt ran, and that attempt
  failed too — whatever its own class. A 404, a 410, any other 4xx, a failed
  write and a body that is not an image are never retried as the first failure,
  so they carry `retried: false` — but a second attempt that ends in one of them
  still carries `retried: true`, because it followed a transient first failure.
  An entry that was an empty file before
  this Run appears as `ok`, not `skipped`, and the Run log carries one untracked
  warning naming the files it repaired (#172). A `class: "timeout"` failure is
  one the download's deadline aborted: the attempt spent its one budget — the
  header stalled at the one-minute floor, or the body trickled past what remained
  of the budget derived from its declared length (#179). It is not a session or
  header problem, and it leaves no file under the Wallpaper's name.
  A `class: "not-an-image"` failure is one the write-time check refused: the
  body's head named none of JPEG, PNG, GIF or WebP, or its tail was cut short
  (#181). It leaves no file under the Wallpaper's name either, so the next Run
  tries it again. When one appears, fetch the URL by hand and look at it, then
  decide whether the bytes are genuinely broken (an error page served with a
  200, a truncated transfer) or the check is wrong (a valid image that falls
  outside a tolerance window) — and record which. A guess here is how a false
  rejection becomes permanent.
  A `class: "write"` failure is one whose bytes arrived and passed the image
  check but whose atomic write failed (a full disk, a missing directory): the
  final name is created only by the rename, so the Mirror keeps what it held and
  the next Run tries again. It is not a network failure and is not retried; read
  the reason and check the disk.
- **Gallery**, read against the site's own list:
  - `gallery.officialTotal` — what the site says the gallery holds. `null` means
    the list call failed (`defects.gallerySourceUnavailable`), which makes every
    gallery number in this Run unknown rather than zero. It is the site's number,
    not a count of our files, and it moves: the 2026-09-04 "the gallery is
    exhausted at 971" reading was falsified when the 09-07 batch appeared.
  - `gallery.newSinceLastRun` — how many entries are new. `0` means the site has
    nothing new; a positive number answers "did it find anything?"; `null` means
    there is no earlier record to compare against (`firstRun: true`), which is
    **not** the same as 0.
  - `gallery.newFiles` — which entries those are.
  - `gallery.everListed` — distinct file names the program has ever seen
    listed: today's list plus the Gallery state's `names` history and the
    owner's `asserted` names. `null` means the list was unavailable — not
    checked, not zero. The ledger adds up: ever listed = listed present +
    listed missing + retired present + retired absent; today's list = listed
    present + listed missing; disk files = listed present + retired present +
    unknown; extra on disk = retired present + unknown.
  - `gallery.mirror` — today's list against `data/images/`. `missingFromDisk`
    (`count`/`files`: Wallpapers the list names that we do not have) and
    `extraOnDisk` (`count`/`files`: complete files today's list does not name)
    are the Mirror gap. The same block carries the archive's retired readings,
    not gap members: `retiredOnDisk` (`count`/`files`: files named by an
    earlier list or asserted by the owner — official art the site has
    delisted) and `retiredMissingFromDisk` (`count`/`files`: retired entries
    no longer on disk). `retiredOnDisk` is a subset of `extraOnDisk`;
    the unknown files are `extraOnDisk` minus `retiredOnDisk`, so subtract
    rather than guess — there is deliberately no `unknown` key. `null` means it
    could not be checked. The check command does the subtraction for you: its
    Mirror line prints `missing`, `extra`, `retired`, `unknown` and `retired
    missing` in that order, and its Gallery line prints `everListed`; an old
    log's absent buckets read `not recorded`, never as zero. Presence means a
    complete file: a 0-byte file is missing, and a 0-byte file the list does
    not name is not extra (#172). A log written before #186 has no `everListed`
    and no retired buckets; its old keys read as before.
- **Site assets**: `siteAssets` left the report in #161, so a new report has no
  such key; only a log written before it carries `siteAssets.count` /
  `siteAssets.urls`, always `{0, []}` since #76 because nothing captures a URL to
  filter. `download.total` is therefore the list's count, and
  `defects.siteAssetFalsePositive` is the vacuous `{count: 0, urls: []}` whenever
  the list was read (`null` when it was not). `defects.discoveryLeak` went with
  `siteAssets`: an old log's is always empty, because #76 had stopped producing
  one.
- **Defects**, auto-detected in `defects`, one class each: `nonConverged`,
  `emptyResult`, `persistentFailures`, `emptyFiles`, `siteAssetFalsePositive`,
  `gallerySourceUnavailable`, `mirrorGap` — plus `discoveryLeak`, which only a
  log written before #161 carries. Reading them: `nonConverged` / `emptyResult`
  now mean the gallery list did not answer — read whether
  `gallerySourceUnavailable` is set, then check the endpoint by hand.
  `persistentFailures` / `emptyFiles` are Download-side. `persistentFailures`
  counts the failures whose `retried` is true — a second attempt was made and
  still failed — whatever the class; `emptyFiles` cannot come from a current Run
  (an empty body is refused as `not-an-image` before the write), so only an old
  log carries it. A `download.statusHistogram` full of 403s points at the CDN's
  header policy (the 403 branch of Transient retry), not at a session: no Cookie
  header is sent any more. A `failureGroups` group carrying
  `class: "timeout"` points at responses that stalled rather than at the
  request; that class is retried once too, so a timeout group means both
  attempts ran out. A `class: "not-an-image"` group points at what the CDN sent
  rather than at the request; if it refuses real Wallpapers, the check's windows
  are the suspect, not the file. A `class: "write"` group points at the disk or
  the destination path rather than at the CDN: the bytes were fetched and
  accepted. The next Run is the retry for anything that failed.
  `siteAssetFalsePositive`, `mirrorGap` and `gallery.everListed` are `null`
  when the gallery list was unavailable, and `gallerySourceUnavailable` is the
  flag that says so: **not checked is not the same as checked-and-clean**.

Reading traps — the numbers that get misread:

- A re-scrape where every file already exists reports `download.successRate: 0`
  with everything skipped and 0 failed — that is **by design** (ok / (ok+failed),
  Content-hash skip), not a failure. "Already exists" means complete: a 0-byte
  file is downloaded again and counted as `ok`.
- `gallery.newSinceLastRun: null` is not "nothing new": it means no previous
  record existed (or the list was unavailable). Only `0` means the site added
  nothing.
- `mirrorGap: null` means **not checked** (the list was unavailable), not
  "clean"; `mirrorGap: { missing: 0, extra: 0 }` is the clean reading.
  `missing` = entries today's list names with no complete local file (a 0-byte
  file counts as missing); `extra` = complete local files today's list does not
  contain. `extra` is the sum of the retired entries
  (`gallery.mirror.retiredOnDisk`, a subset) and the unknown files; subtract
  `retiredOnDisk` for the unknown count — and that subtraction is the verdict:
  a Run whose extras are all retired is `clean`, while an unknown file keeps it
  `explained`. An old log with extras but no retired bucket can never satisfy
  that clean condition, so it keeps `explained`; do not read its old `extra`
  count as retired art. `gallery.everListed` is `null` with the list
  unavailable, not zero, and a log written before #186 has neither it nor the
  retired buckets. `defects.siteAssetFalsePositive: null` reads the same way as
  `mirrorGap: null`.
- `combinedCount` below `gallery.officialTotal` is **not** expected any more. It
  can only be lower if the list carried duplicate URLs (the URL set is
  deduplicated) — otherwise the two counts match, and a mismatch means the list
  changed between the Discovery step and the gallery-state step.
- **No `run_report` at all is a defect in the log, not proof the Run failed.**
  Run `2026-09-15T09-36-50` exited 0 and finished its work while every log
  record after the Site asset dump was lost, `run_report` included — the cause
  was the Run log's file target living in a pino transport worker, which can
  stop while the pipeline keeps going, and that is now gone (the Run log is
  written synchronously on the main thread, ADR 0007). A missing report still
  happens if the Run is killed or dies before its last step. When the report is
  missing, read `data/images/.gallery-state.json` **first**: its `runId` and
  `updatedAt` are written at the end of a Run, which separates "the Run
  finished, the log is gone" from "the Run never got that far". Then verify the
  outcome directly — fetch the official list and diff it against `data/images/` —
  rather than accepting the Run as clean on an exit code.
- **Cross-run trends**: compare `gallery.officialTotal` /
  `gallery.newSinceLastRun` / `download.successRate` / `defects` across files.
  The Gallery numbers are the cross-run signal (ADR 0006) — a drop in
  `combinedCount` alone says nothing, and by construction it now equals the
  list. Aggregation beyond that is not yet automated.

Optimization leads to look for: low `rescueRate` ⇒ the transient retry or the
403 branch's header policy;
`failureGroups` dominated by one status or class ⇒ that status's or class's
handling (a `timeout` group ⇒ the CDN is stalling the response, not rejecting
the request; a `not-an-image` group ⇒ fetch one of the URLs by hand first — the
check refusing a real image is a false reject, not a CDN fact; a `write` group ⇒
the disk or the destination path, not the CDN); high
`avgDownloadMs` ⇒ batch-size/parallelism tuning;
`gallery.mirror.missingFromDisk` ⇒ a listed Wallpaper we do not have (the list
carries the URL, so a re-download is possible);
`gallery.mirror.retiredMissingFromDisk` ⇒ an official retired entry we once
kept is gone; `retiredOnDisk` ⇒ normal archive; the unknown remainder of
`extraOnDisk` after subtracting `retiredOnDisk` ⇒ a file no list has ever named
— look at it; a list failure ⇒ the endpoint's availability/`pageSize`, not the
render.

Accept the Run when no defect is reported, or record the decision for every
defect (accept / re-run / investigate) so the log stays the audit trail.

_Done when every defect is either absent or explained with a recorded
decision._

## The one-time assertion (files older than the name history)

The Gallery state's `names` history begins with #186. A file the site retired
before it has no recorded listing, so it stays in the unknown bucket until the
owner asserts it — that is the honest reading, not a bug. If you know specific
files on disk were official, make this one-time edit:

1. **Wait for the Run to finish.** The state is written at the end of a Run; a
   Run still in flight would overwrite your edit with its own write.
2. **Edit `data/images/.gallery-state.json` by hand.** Append the exact file
   names, as they appear on disk, to its `asserted` array:
   `"asserted": ["978.竖版-2560x1440_....jpg", "979.横版-1125x2436_....jpg"]`.
   The field is optional — a state without it reads as having none — and the
   file must stay valid JSON. Do not derive an entry id from a file name's
   leading number: most names do not begin with their entry's id (625 of 1001
   measured), and ids are not what the Mirror compares. Do not use an ignore
   list instead: `asserted` classifies, it does not hide — an asserted file is
   still counted and still classified as retired.
3. **Start the next Run.** It counts every asserted name in
   `gallery.everListed`. An asserted name today's list does not name is
   classified as retired: on disk it appears in `gallery.mirror.retiredOnDisk`
   (still part of `extraOnDisk`), and missing from disk it appears in
   `gallery.mirror.retiredMissingFromDisk`. An asserted name is never in the
   unknown remainder, and the file is not moved, renamed or deleted. Every Run
   preserves `asserted` unchanged — same names, same order, not merged into
   `names`, sorted or pruned — so the edit is needed once.

## Reference

The context around the run lives outside this file — this skill is the
operator's runbook, not the project's memory. The Run-log reading rules have no
second copy either: they are above, in **Verify**.

- **HISTORY.md** — why the pipeline is shaped this way, the approaches already
  rejected, and the open questions. Read it before trusting a defect as new.
- **CONTEXT.md** — domain vocabulary: Wallpaper, Wallpaper URL set, Site asset,
  Gallery list, Gallery total, Gallery state, Mirror, Mirror gap, Discovery
  coverage, Retired entry, Unknown file, Ever listed, Content-hash skip,
  Transient retry, Run log, Run report, Run defect.
- **docs/adr/** — decision history: 0001 network-first capture (retired by
  0018), 0002 run report in JSONL, 0003 ESM with tsx, 0004 Site asset filter,
  0005 persisted gallery total (superseded), 0006 the gallery list is the
   source, 0007 the Run log is written synchronously, 0009 a Run is its Run log,
  0018 Discovery is the gallery list, not a browser crawl, 0025 the crawler is
  the program — no Console, no build, no release, 0026 the layered modular
  monolith and the one `wallpaper` command, 0027 the Mirror is an archive.

## Invoking

- Any agent in this repo discovers the skill from `.agents/skills/` — the
  cross-agent convention honored by pi, Codex, Gemini CLI, and Cursor.
  (Claude Code reads `.claude/skills`; wire it via settings there if needed.)
- pi explicit form: `/skill:save-images`
- No arguments: the scraper's inputs come from `.env`.
