# Wallpaper Scraper — Project Context

A wallpaper scraper for Bluepoch's official wallpaper gallery (re.bluepoch.com).
It asks the site's own gallery list for every Wallpaper URL in one unauthenticated
request, then downloads them in parallel to disk. The repo is one project split
into two sub-domains — **Discovery** and **Download** — joined by the
**ImageAsset**.

## Language

Every entry names its term in English, the language the code, the Run log and
the contracts are written in. The parenthesis carries the term's Chinese
canonical name — the word the program's own Chinese copy uses, in a Run's output
and in its data-layout refusals — so a reader meeting 「镜像」 there can find
Mirror here.

### Shared

**Wallpaper (壁纸)**:
An image the gallery lists, queued for download to disk. The Gallery list is
what decides this; the Site asset rules are the older vocabulary for "is this a
Wallpaper", kept off the Run's path (ADR 0018).
_Avoid_: picture, background, 图片, 背景

**ImageAsset**:
The pipeline's unit: one Wallpaper's Gallery id, URL and file name together, so
a stage receives a Wallpaper rather than a string. `category`, `mimeType` and
`bytes` are declared and stay absent until a stage can answer them; there is no
`status`, because nothing persists per-asset progress (ADR 0026).
_Avoid_: URL string, image object, asset record

**Wallpaper URL set**:
The deduplicated collection of Wallpaper URLs the Gallery list names, in the
list's order. Since #76 the list is the Run's source; since #158 each URL travels
inside an `ImageAsset`, with the Gallery's own id and the file name the Mirror
compares.
_Avoid_: URL list, allUrls, manifest

### Discovery

**Discovery**:
The sub-domain that produces the Run's `ImageAsset`s from the Gallery list.
Since #76 it is one request to the Gallery list, not a browser crawl
(`src/core/discovery/discovery.ts`).
_Avoid_: scraping, crawling

**Site asset (站点资源)**:
A resource the page or the CDN serves alongside the gallery that is not a
Wallpaper: the page's own HTML document, analytics pixels, and the site's UI
art (page background, cover art for the in-game music, icons). Marked by the
rules in `src/core/wallpaper-url.ts`. Since #76 nothing captures those URLs, so the
rules no longer sit on the Run's path; they remain the vocabulary for "is this a
Wallpaper" (ADR 0004, ADR 0018).
_Avoid_: junk, noise, non-image (a Site asset can be an image)

**Site asset filter**:
The rule set that used to partition a browser capture into Wallpapers and Site
assets before Download. Off the Run's path since #76: the list is the authority,
so there is nothing to drop. The report no longer carries a Site asset section
(#161); the one trace left is the check that a dropped URL was not really a
Wallpaper (`siteAssetFalsePositive`), empty whenever the list was read.
_Avoid_: cleanup, sanitizer

### Gallery tracking

**Gallery list (官方清单)**:
The site's own inventory of the gallery, from its list endpoint: every entry
with the id the gallery numbers it by, plus the total. One request, no session.
It is the authoritative Wallpaper URL set — and since #76, a Run's Discovery.
_Avoid_: API, endpoint, manifest

**Gallery total**:
What the Gallery list says the gallery holds. Not a count of local files, and
it can fall when the site retires an entry. `null` when the list could not be
read.
_Avoid_: image count, total images, 图片总数

**Gallery state**:
The persisted record of the entry ids and file names previous Runs have seen,
plus the names the owner asserted were official before that history
(`<data>/images/.gallery-state.json`), which is what lets a Run report
`newSinceLastRun` and recognise a retired entry's file. Ids and names are never
forgotten: the site can retire an entry and put it back, and a name is how the
archive knows a file on disk was once official. `names` are deduplicated,
sorted and grow by union, never pruned. `asserted` is the owner's one-time
assertion of files that predate the history: every Run preserves it unchanged
— same names, same order, not merged into `names`, sorted, pruned or turned
into an ignore list — and its names are still counted and classified as
retired. Both fields are optional in the reader (absent reads as empty), with
no version bump. It lives beside the Mirror it describes and is written through
the atomic write.
_Avoid_: cache, checkpoint

**New since the last Run**:
The entries whose id the previous Run's Gallery list did not carry — the answer
to "did the site publish anything?". `null`, not `0`, on a first Run: there is
nothing to compare against.
_Avoid_: delta, growth, 新增

**Mirror (镜像)**:
The archive of every Wallpaper the site has ever listed — the Wallpaper files
in `<data>/images/`, under the user's data directory rather than the program's
(ADR 0019, ADR 0027). A file counts as a Wallpaper the owner has only when it is
complete: its final name exists and it holds at least one byte (#172). Today's
Gallery list decides what is still missing; it never decides that a file on
disk is junk, and the program never moves, renames or deletes a file because the
list stopped naming it.
_Avoid_: library, collection, dataset, snapshot

**Mirror gap (镜像缺口)**:
A difference between today's Gallery list and the Mirror: `missingFromDisk`
(entries the list names with no complete file — a 0-byte file counts as
missing) and `extraOnDisk` (complete local files today's list does not name).
`extraOnDisk` is the sum of `retiredOnDisk` and the unknown files; an unknown
file is the only extra that deserves a look. The same `gallery.mirror` block
carries the archive's retired readings: `retiredOnDisk` (a retired entry still
on disk, a subset of `extraOnDisk`) and `retiredMissingFromDisk` (a retired
entry no longer on disk). They are archive readings, not gap members. A 0-byte
file the list does not name is not extra: it is not a Wallpaper (#172). A
retired entry present on disk is not a gap in the archive (ADR 0027).
_Avoid_: diff, drift

**Retired entry (退役条目)**:
A Wallpaper official in an earlier Gallery list, or a name the owner asserted
was official before the name history, that today's list no longer names. Its
file name comes from the Gallery state's `names` or `asserted`, never from the
file name's shape. On disk it is counted in `retiredOnDisk` (part of
`extraOnDisk`); missing from disk it is counted in `retiredMissingFromDisk`,
because an official Wallpaper that was kept and is now gone is an event to
report. Both are archive readings in the `gallery.mirror` block, not parts of
the Mirror gap. Retirement is not a defect and nothing is moved or deleted for
it (ADR 0027).
_Avoid_: delisted extra, removed file (it is still official art)

**Unknown file**:
A complete file in the Mirror that no Gallery list the program has recorded has
ever named and that the owner has not asserted. It is what remains of
`extraOnDisk` after `retiredOnDisk` is subtracted — the only extra that asks
for a human look. It is never inferred from a file name's shape or extension.
_Avoid_: junk, extra (extra includes retired entries; a non-image file with no
list history is unknown too)

**Ever listed (曾上榜)**:
The count of distinct file names the program has ever seen in a Gallery list or
the owner has asserted — the union of today's list, the Gallery state's `names`
and its `asserted`; `gallery.everListed`. It is the ledger's anchor: listed
present + listed missing + retired present + retired absent. `null` when the
Gallery list was unavailable: not checked, never zero. A re-uploaded entry
under a new name is a second listing; names are never pruned (ADR 0027).
_Avoid_: total ever, official count

**Discovery coverage (覆盖率)**:
The share of the Gallery list that one Run's URL set contained. Since #76 the
URL set *is* the list, so it was always `1` whenever the list was read — #161
retired the number from the report, because a key that cannot vary carries
nothing. The number the old crawl was judged by (`18–45%`) went with it
(ADR 0018).
_Avoid_: hit rate, recall

### Download

**Download**:
The sub-domain that consumes the `ImageAsset`s, fetches each asset's URL, and
hands the bytes to the storage mechanism, which puts them on disk under the
asset's file name. A file already there is skipped only when it is complete; a
0-byte file is fetched again, and the Run logs one untracked warning naming what
it repaired (#172). One attempt has one budget: the header phase is bounded by
the 60 s floor, and once the response's length is known the body timer gets what
remains of the budget derived from that length — a rate floor, a floor and a
ceiling, and a flat cap when no length is declared — counted from the attempt's
start; an abort is a `failed` outcome of class `timeout` (#179). A transient
failure gets one more attempt (Transient retry, #180).
The bytes are checked before they are written: a body whose head is not JPEG,
PNG, GIF or WebP, or whose tail is cut short, is a `failed` outcome of class
`not-an-image`, and the atomic write is never called (#181).
_Avoid_: fetching, saving

**Download outcome**:
The classification of one attempted download — `ok`, `skipped`, or `failed`.
A repaired empty file is `ok`, because the Run did fetch it this time.
A `failed` outcome carries its class: `http` when the failure had an HTTP
status, `network` when the request rejected, `timeout` when the deadline aborted
it, `not-an-image` when the bytes failed the image check, and `write` when the
commit's write failed. The union declares all five; #178 produced `http` and
`network`, #179 added `timeout`, #181 added `not-an-image`, and the review of
spec #176 split the failed write out of `network` as `write`. The Run report's
failure entries carry the class, and `failureGroups` groups by status when there
is one and by class when there is not.
_Avoid_: result, status

**Content-hash skip**:
Skipping a download because a complete file with the same name is already on
disk: its final name exists and it holds at least one byte. CDN filenames embed
a content hash, so same name means same content: a Wallpaper file only ever
appears under its final name once its bytes are written, because Download hands
them to the atomic write (#170–#171). A 0-byte file is therefore not skipped; it
is downloaded again (#172).
_Avoid_: dedup, existing-file check

**Transient retry**:
The one more attempt a download makes after a transient failure: a 403, any 5xx,
a rejected request and a timeout. It is immediate, a download gets at most two
attempts, and a failure of the second attempt is final. The 403 is the case that
escalates the headers — its retry sends the full browser headers (Accept,
Sec-Fetch-*) because the CDN rejects minimal requests; every other transient
class resends the first attempt's headers. It is header policy, not auth: no
session cookie is sent (ADR 0018). A 404, a 410, any other 4xx, a body that is
not an image and a failed write are not retried — the next Run is their retry. A
failed outcome after the retry carries `retried: true`, which the report counts
as a persistent failure (#180).
_Avoid_: 403 retry, header escalation (it is one branch of the retry rule)

### Diagnostics

**Run (运行)**:
One invocation of the whole scraper, from the gallery-list request through the
download summary, producing one JSONL log and one Run report. One data directory
holds one Run at a time: a second start is refused before it writes anything
(see Run claim).
_Avoid_: execution, session run

**Run claim (占用)**:
The one operating-system-held name a Run takes on its resolved data directory
before it writes anything (`src/infrastructure/storage/run-claim.ts`). The name
carries a hash of the resolved directory, so a second Run on the same directory
is refused with a Chinese explanation and a non-zero exit, while a Run on
another directory and `check` are not refused. It is not a file: nothing is
created or deleted, there is no staleness rule, and the OS releases it when the
Run ends, is killed, or crashes (#182). The program's supported platform is
Windows, where the name is a named pipe; on Linux the same no-file, exclusive,
released-on-close claim uses an abstract Unix socket so the Ubuntu CI suite
exercises the promise, and other POSIX platforms are refused.
_Avoid_: lock, lock file, 锁 (the claim is an OS object with no age to judge)

**Run log (运行日志)**:
The one JSONL file a Run writes, opened by its `run_meta` record and closed by
its `run_report`. The report is the last structured Run event, not the file's
last line: the Run logs the report and then prints its terminal summary into the
same stream, so untracked summary lines follow it. It is that Run's audit trail,
so the Run is only verifiable through it: a Run log that stops before
`run_report` is a defect in the log, **not** evidence that the Run failed. See
docs/adr/0007 and docs/adr/0025.
_Avoid_: log file, log output, 日志

**Orphaned Run (孤儿运行)**:
A Run left over from an earlier session, identified from the Run log directory
alone: a log with a `run_meta`, no `run_report` and a recent modification time.
It names a log defect, not an error path — a missing Run report is a defect in
the log, not evidence that the Run failed (see docs/adr/0007). Nothing reports it
and nothing cleans it up: there is no service to surface it, and the log
directory is the only place it is visible. Do not look for a reporter; name the
state and read the log as the record it is (docs/adr/0025).
_Avoid_: stuck Run, zombie Run, dead Run, hung Run

**Run 稳定性 (Run stability)**:
The degree to which a single Run completes both pipelines and produces a
trustworthy outcome, measured by: whether the Gallery list answered, download
success rate, transient retry rescue rate, and absence of anomaly signals.
Cross-run consistency is tracked for the Gallery total; the list-driven Run repeats
exactly what the list holds, so entry counts are expected to match across Runs.
_Avoid_: reliability, health

**Run parity (运行等价)**:
The standard for accepting a pipeline change: a post-change Run's `run_report`
structure must be byte-identical in shape to a pre-change baseline (same
fields, same contract), and its observable metrics — download counts, success
rate, list availability — must not materially regress. Used to prove an
implementation swap (e.g. module system, runtime) kept behavior equivalent.
_Avoid_: run quality, 运行质量, no regression

**运行缺陷 (Run defect)**:
An anomaly detectable from the log that shows the Run deviated from
expectations. Classes: discovery leak (empty since #76, and no longer written
since #161 — only an older log carries one), convergence failure (now: the list
did not answer), empty result, persistent failure, empty file, Site asset false
positive (empty when the list was read), gallery source unavailable, mirror gap.
Cross-run drift beyond the Gallery list is a future, aggregation-phase class.
_Avoid_: bug, error, failure (as a blanket term)

**Run report**:
The single structured log record (`type: run_report`) that aggregates one
Run's stability signals, its Gallery numbers, the Mirror gap and the archive's
retired readings, the Site asset check, Discovery's counters, and detected
defects, so an Agent can assess the run without re-parsing the whole log. Its
shape is the reader's contract: #76
re-pointed fields without dropping any, and #161 stopped writing the keys that
could not vary — a log written before it still reads (ADR 0018, ADR 0026).
The archive keys `gallery.everListed`, `gallery.mirror.retiredOnDisk` and
`gallery.mirror.retiredMissingFromDisk` joined in #186, each optional to the
reader on its own; `missingFromDisk`, `extraOnDisk` and `defects.mirrorGap`
keep their definitions (ADR 0027).
_Avoid_: summary, dashboard, report file

**run_meta**:
The first log record of a Run carrying runId, timestamps, and a config
snapshot, so cross-run analysis is not confounded by config drift.
_Avoid_: header, preamble

### Data

**Data directory (数据目录)**:
The program root's `data/` child — the checkout's own `data/`, or
`RE1999_DATA_ROOT` when a caller points the data elsewhere. It holds the Mirror
(`images/`), the Run logs (`logs/`) and the user's `user.env`, and `layout.json`
is the layout's version marker. The program neither creates nor reads a thumbnail
cache, and a `cache/` an earlier version left behind is left exactly where it is,
unread and undeleted. The program only reads and writes inside the data directory
and never deletes; moving or removing it is the owner's act
(docs/adr/0019, docs/adr/0025).
_Avoid_: storage, workspace, user folder

**Complete file**:
The state a Wallpaper file is in when its final name exists and it is non-empty.
That is the one meaning of presence (#172): the content-hash skip, the Mirror
readings and the check command's file probe all demand it, so a 0-byte file is
absent.
Since #181 a new download is checked before it is committed — the bytes must be
a complete image — but a file already on disk is not re-read: a non-empty
truncated file an older version wrote is still "complete" to this program.
Checking existing files is the open half (`docs/notes/bounded-downloads.md`,
Open).
_Avoid_: valid image, verified image, intact file (the write-time check reads a
new download's bytes; presence does not)

**Partial file**:
A file a write did not finish. It never carries a Wallpaper's name: an atomic
write goes to a hidden temporary sibling named `.<final name>.<unique token>.part`
and reaches the final name only through a rename, so a partial file waits under
that temporary name, invisible to the Mirror's file list and size, for the owner
to remove. The program never deletes it.
_Avoid_: temp file, incomplete file, .part file (the suffix is one property of the
name, not the term)

## Architecture

### The Gallery list is Discovery (the core principle)

Discovery is one unauthenticated request: `POST` the site's picture-query
endpoint with `{ current: 1, pageSize: 2000 }` and take every `pictureUrl`. The
list carries the whole inventory, so a Run's URL set is complete by construction
— no rendering, no scrolling, no network capture, no session (ADR 0018).

### Discovery pipeline

1. Ask the Gallery list (`src/core/source/re1999/gallery-client.ts`, one
   implementation).
2. Turn the list into the Run's Discovery (`src/core/discovery/discovery.ts`): the
   deduplicated asset set (each with the Gallery's id, URL and file name), the
   report's `discovery` block, and the Site asset check.
3. A list failure is reported, never papered over: `gallerySourceUnavailable`,
   `emptyResult`, no downloads, and Mirror readings and a Site asset check that
   read "not checked" rather than clean.

### Download pipeline

1. Download with concurrency limited by `BATCH_SIZE`; skip files that are already
   complete — the final name exists and the file is non-empty (Content-hash
   skip). A 0-byte file is downloaded again. One attempt has one budget: the
   header phase is bounded by the 60 s floor and the body timer takes what
   remains of the budget derived from the declared length, counted from the
   attempt's start; an abort is a `timeout` failure that leaves no file. No
   session cookie is sent. A body that is not a complete image is a
   `not-an-image` failure, refused before the atomic write (#181); a commit whose
   write fails is a `write` failure.
2. A transient failure — a 403, a 5xx, a rejected request or a timeout — gets
   one more attempt immediately (Transient retry), at most two attempts per
   download; only the 403 branch escalates to the full browser headers. A
   permanent failure (a 404, a 410, any other 4xx, a body that is not an image,
   a failed write) fails once, and the next Run is its retry.
3. Summarize ok / skipped / failed + total size on disk, then refresh the
   Gallery state from the same list: compare it with the Mirror and record the
   ids and file names for the next Run.

## Gotchas

- **The report's shape is the reader's contract**: #161 stopped the writer
  emitting what could not vary (`coverage`, the always-zero Discovery counters,
  `siteAssets`, `defects.discoveryLeak`), and the reader still accepts a log
  written before that. `siteAssetFalsePositive` stays `{count: 0, urls: []}`
  whenever the list was read — not `null`, which means "the list was
  unavailable" and is tied to the Mirror gap by the run-log reader (ADR 0018,
  ADR 0026). #186's three archive keys are each optional on their own in the
  same reader; `everListed` is `null` when the list was unavailable (never
  zero), and neither retired group requires the other. Since #187 the verdict
  subtracts `retiredOnDisk` from `extraOnDisk`: a Run whose extras are all
  retired is `clean`, the unknown remainder keeps it `explained`, and a log
  written before the retired bucket cannot be clean while it has extras.
- **A legacy `.env` still validates**: `PAGE_PATH`, `SESSION_NAME` and
  `PLAYWRIGHT_CONFIG` left the schema; zod ignores unknown keys, so an existing
  file with them keeps working and the keys simply mean nothing.
- **The list endpoint is undocumented**: a short or capped response is refused
  (`parseGalleryList`), not reported as "new" or "missing". The failure mode is
  loud: `gallerySourceUnavailable` + exit 1 from `pnpm wallpaper check`.
