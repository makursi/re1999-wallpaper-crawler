# The crawler is the program: no page, no build, no release

Spec #142's trigger was a repository carrying a product it no longer needed. The
crawler is fifteen modules under `core/` and nineteen test files under `tests/`;
the Console wrapped around it was about 8,200 lines across 74 files, and the
release pipeline that shipped it another 3,200. The owner scrapes from the command line. The page
was opened on one afternoon in October 2026 and never again — its thumbnail cache
holds 1,055 files from that single session and nothing after — while the Mirror
and the Run logs are written continuously by command-line Runs. The prerequisites
for a watched Run had already gone: since Discovery became the Gallery list
(ADR 0018), a Run is one unauthenticated request and a download, with no browser
to drive, no session to capture and no coverage number to watch climb.

This ADR records what the program is now, why the Console's own triggers no
longer hold, and the clauses of the older records this decision supersedes or
amends. Those records are not edited: they record the decision of their day, and
the clauses named below are superseded here rather than rewritten there.

## The shape

The repository **is** the program, and there is nothing between the two:

```
core/                       the crawler: fifteen modules
tests/                      the module tests, the data-cycle and end-to-end
                            tests, and the document tests
scripts/check-branch.mjs    the pre-commit branch guard
```

The two entries are the two package scripts, run directly by `tsx` (ADR 0003):
`pnpm core:run` (`tsx core/main.ts`) asks the Gallery list and downloads its
Wallpapers; `pnpm check-run` (`tsx core/check-run.ts`) prints the newest Run's
verdict and exits `0`/`1`. There is no build step, no bundle, no built tree and no
"program directory" distinct from the checkout: what is committed is what runs,
so nothing can drift between the two. `pnpm install` resolves what the program
actually loads — `dotenv`, `pino`, `pino-pretty`, `undici`, `zod` — and the
tooling the four gates need.

The release pipeline goes whole: the esbuild bundles and the externals reading,
the boot probe and the boot smoke, the packager, the archive whitelist, the
shipped manifest with its generated lockfile and `.npmrc`, the package check, the
zip writer and reader, the changelog extraction, the tag check, the site-constants
template, the licence copy that travelled in the archive, the release workflow and
`CHANGELOG.md` itself. The Console goes whole: the service, its HTTP surface and
its routes, the token guard, the instance record and its handshake, the port
decision, the update check, the Run control and the exit control, the page with
its components, composables, libraries and typed dictionary, the design system,
the thumbnail cache, and the page's bundler and type program. `core/version.ts`
and `core/node-floor.ts` were the Console's only readers and go with it;
`engines.node` in the manifest remains the Node floor's one statement.

## What does not change

The Run is the contract, and nothing here touches it. The Gallery list is still
Discovery and the URL set is still the list (ADR 0018). `core/main.ts`'s
sequencing, the parallel batches, the content-hash skip, the 403 retry and the
Gallery-state refresh are untouched, and the terminal summary it prints is the
same one a Run printed before this decision. The Run report keeps every key and
every meaning —
the shape is a contract, and a log written before this decision must stay
readable — and the Run log keeps its `run-<runId>.jsonl` name, its opening
`run_meta` record, its synchronous write (ADR 0007) and its `run_report` record.
`check-run` keeps its output and its exit codes. `data/user.env` keeps its
layering, and the Mirror, the Gallery state and the Run logs keep their paths,
their shapes and their guarantees.

#143 added the proof this deletion needed before it started: a test that starts
`core/main.ts` as a real child process against a stub origin, with both injected
roots pointed at a temporary directory, and asserts the exit code, the report in
the Run log and the Wallpapers in the Mirror. It replaces the boot smoke's proof
(that the built tree starts) with the one that matters here (that the program
runs), and it is the only test that covers the sequencing of Discovery, Download
and the report.

## Why the Console's triggers no longer hold

ADR 0008's trigger was concrete: "a terminal, `pnpm save-wallpapers`, and twenty
minutes of a headed Chrome window that must not be touched". The page existed to
start that Run, watch it, and read the Mirror against the Gallery list. Each of
those reasons has since evaporated, and this deletion only finishes the question.

- **The browser crawl is gone (ADR 0018).** There is no headed window to keep
  untouched, no session to clear, no scroll to watch and no capture to wait on.
  Discovery is one unauthenticated request of about 160 ms; a Run is that
  request, a batch of downloads and a summary it prints itself.
- **The coverage number is gone with it.** `discovery.coverage` is `1` or `null`
  by construction — the URL set *is* the list — so there is no number climbing
  toward a hundred that a page could usefully draw.
- **The twenty-minute watched Run is the one thing the page was for, and it
  stopped existing in October 2026, not in this deletion.** A Run that finishes
  before the first status poll has nothing to watch.
- **The page was never opened again.** Its thumbnail cache holds 1,055 files from
  a single afternoon in October 2026 and nothing after, while the Mirror and the
  logs kept growing from command-line Runs. A surface opened once is a habit that
  never formed, not a capability that was taken away.
- **The one thing a terminal could not do was already cut.** ADR 0008 considered
  setting the desktop wallpaper and deliberately cut it, so the page never held a
  capability the command line lacked.

The release pipeline's only end-to-end proof was "the page opens". With the page
gone it had no proof and no consumer, and keeping it would mean maintaining a
pipeline whose one test boots something nobody installs.

## The rejection this does not re-open

The recorded rejection closest to this decision is the 2026-06-15 `HISTORY.md`
entry that split one file into four modules:

> **触因**：652 行单文件不可维护。
>
> - 层级选 **文件级拆分（A）**，否决工具库（B）/ Scrapy 式多站点框架（C）——单一抓取目标，简单优先

The trigger was a **652-line single file that could not be maintained**; the
decision was file-level splitting, and it rejected a utility library and a
Scrapy-style multi-site framework. What that entry rejects is the monolith — one
file holding config, discovery, download and the entry — not a program without a
page. This program is not that: it is fifteen modules under `core/`, each with
its own tests, and this decision deletes code rather than folding anything
together. The repository was a directory of modules when the Console arrived and
it is a directory of modules now; what it lost is a consumer, not its shape.

Beside the Console, ADR 0008 rejected *"Unify the three entries behind one
subcommand CLI (a `bin` with `run`, `check` and `console`)"*. That rejection
holds exactly as written: two entries keep their own files, names and exit codes,
and a dispatcher for commands nobody types would be a layer with no job. But it
is a rejection of a CLI framework, not a reason for a page to exist. A program
with no page is neither a 652-line monolith nor a subcommand CLI, and this
decision re-opens neither question.

## The version is 3.0.0

The version becomes `3.0.0`, and it is a MAJOR by the rule the repository already
states (ADR 0021, extended by ADR 0024): a MAJOR covers a change to the data
layout, to the configuration keys, or to the way the program is installed and
updated. This one takes the third clause to its limit — there is no installation
and no update any more. A checkout's `pnpm install` is the developer's step, and
`pnpm core:run` from the tree is the program. The data layout and the
configuration keys do not move, which is why the number is not a PATCH: the break
is that the thing `2.0.0` described cannot be installed at all.

`CHANGELOG.md` goes with the Release body it fed, so there is no per-version
section to write. `HISTORY.md` is the record of why the code is shaped as it is,
and this iteration's entry is there.

## The clauses this supersedes

**ADR 0008 (`console-is-the-human-entry`).** Superseded: the Console as the human
entry point, the page that starts and watches Runs, and the two flags (`--port`,
`--no-open`) that started it. Its no-dispatcher sentence — every entry keeps its
own file, name and exit code — is still the shape of what remains: two entries,
two files, two answers to "did it work" — but it no longer needs an ADR to defend
it, because there is nothing left to dispatch.

**ADR 0010 (`thumbnails-live-outside-the-mirror`).** Superseded whole: there are
no thumbnails, no cache, and no page that needs either. The concern that
outlives it is kept without the cache: the Mirror gap is still computed from the
Mirror's own Wallpaper file names, and the Gallery state file stays the one
dotfile the check skips.

**ADR 0011 (`first-build-artifact`).** Superseded: there is no build and no
artifact. `tsx` runs the committed TypeScript and nothing is emitted, so there
is no generated tree to ignore (ADR 0003).

**ADR 0012 (`the-human-entry-point-is-webui`).** Superseded: there is no human
entry command and no WebUI, so the `webui` name and the domain word Console retire
together. The command line is no longer "the agent's interface" set against a
page — it is the only interface, for the owner and the agent alike.

**ADR 0013 (`the-design-system-is-unocss-tokens`).** Superseded: there is no page,
no design system, no UnoCSS, no reka-ui and no component library; those
dependencies leave the manifest with it.

**ADR 0014 (`the-interface-speaks-two-languages`).** Superseded: there is no
interface, no typed dictionary and no code-versus-word split. The Chinese that
remains is the program's own terminal copy and its data-layout refusals —
sentences, not a second locale.

**ADR 0015 (`the-pages-type-is-three-self-hosted-ofl-roles`).** Superseded: there
is no page and no type, and the three font families leave the manifest with it.

**ADR 0016 (`the-webui-is-the-only-human-entry`).** Superseded: the WebUI as the
only human entry, and the command line as the agent's surface, both go; a human
and an agent now run the same two commands. Its log-name sentence was never about
the page — Run logs are still `run-<runId>.jsonl`, with the legacy
`save-wallpapers-<runId>.jsonl` name still readable — and the glossary states it
now.

**ADR 0017 (`the-http-surface-routes-with-a-library`).** Superseded whole: there
is no HTTP surface, no request to identify, no route to translate a refusal for
and no response header to hand-build; hono leaves the manifest with it.

**ADR 0020 (`one-program-one-service-one-window`).** Superseded whole: there is no
service, no window, no second start to hand back, no instance record and no probe.
A second `core:run` is simply a second Run; that is the different question ADR
0009's amendment below answers.

**ADR 0021 (`the-release-is-one-portable-zip`).** Superseded whole: nothing is
packaged, so the archive's shape, its whitelist, the generated lockfile, the
update check and the semver reading it carried have no subject. The version rule
survives in this ADR's own terms, stated above.

**ADR 0022 (`the-page-owns-an-exit`).** Superseded whole: there is no page and no
exit control. A Run stops how it always could — the terminal's signal — and a log
that stops before its report is the log defect the runbook names (ADR 0007), not
a stop protocol.

**ADR 0023 (`the-release-body-is-one-fixed-template`).** Superseded whole: there
is no Release, no tag and no `CHANGELOG.md`; the template's only consumer was a
body no job produces.

**ADR 0024 (`the-release-is-a-flat-install-folder`).** Superseded whole: there is
no install folder, no `npm install`/`npm start`, no shipped manifest, no lockfile
generated at package time and no update's three steps. Its install-folder-as-
program-root rationale is replaced by this ADR's shape: the checkout is the
program root, and `data/` is its child exactly as before.

## The clauses this amends

**ADR 0009 (`a-run-is-its-run-log`).** Amended in part. What survives is the
decision itself: a Run's truth is its Run log, not the handle that started it —
the newest-log pick, the rule that only `run_meta` and `run_report` are contract
and that no new record type is added to serve a view, and "a missing Run report
is a defect in the log, not evidence that the Run failed". `check-run` is now that
reader's only consumer and reads the same log the same way. What goes:
**"One Run at a time"**, whose premise was a persistent browser session a Run
cleared and deleted as its first step (ADR 0018 removed the session) and whose
refusal was a start request only the service accepted (nothing accepts one now);
the **whole-tree stop** and its confirmation, because the tree was the service,
the loader, the browser CLI and a browser window, and none of them exist; and the
**Orphaned Run as a state the Console reports and cleans up**, because there is no
reporter. The Orphaned Run survives as vocabulary — the log directory alone can
still show a log with a `run_meta`, no `run_report` and a recent mtime — and
nothing acts on it. Nothing refuses a second Run any more: two Runs share no
session and each writes the Mirror through the same content-hash skip, and the
one file they both write is the Gallery state, whose write is last-writer-wins —
the only number a concurrent pair can make wrong is `newSinceLastRun`.

**ADR 0019 (`data-lives-beside-the-program`).** Amended in part. What survives:
the data directory is an injected root (`core/app-root.ts` resolves
`<appRoot>/data`, and `RE1999_DATA_ROOT` is the override a test sets),
`layout.json` is its version marker, `core/data-layout.ts` owns the arrangement
inside it, the Mirror and the log directory stay configurable and resolve against
it, a pre-#80 checkout migrates by same-volume rename only, a newer or
unrecognisable marker refuses to start before anything is written, and the
program never deletes under the data directory. What goes: `cache/thumbnails/`
leaves the arrangement — the program neither creates nor reads the thumbnail
cache, and an existing `cache/` (or a checkout's `web/.console-cache/`) is left
exactly where it is; and the version marker does not move —
`DATA_LAYOUT_VERSION` stays `1`, no migration is invented for a directory that
was disposable by ADR 0010's own reasoning, and every existing data directory
keeps validating. The layout is now `layout.json`, `images/`, `logs/` and
`user.env`. Its launcher clause was already superseded by ADR 0024 and needs
nothing further: the install folder that replaced the launcher goes here, so the
source-run shape is the only shape — the checkout is the app root, and
`RE1999_APP_ROOT` is the test's override.

## Considered options

- **Keep the page as a read-only viewer** (drop the Run control and the exit):
  rejected. Everything that made it exist would stay — the service, the HTTP
  surface, the token guard, the build, the bundler, the design system, the
  dictionary, the fonts and the cache — and what it buys is a second rendering of
  two things the owner already reads with `check-run` and the Run's terminal
  summary. A viewer opened once costs more than the crawler it views.
- **Restore the Console later as a hedge**: rejected. The code is in the git
  history; reviving it would be a new decision with a new trigger, and keeping
  the dependencies and the documents alive for a need nobody has named is the
  carrying cost this iteration removes.
- **Keep the release pipeline and publish the checkout as an archive, or publish
  to npm**: rejected. The pipeline's only end-to-end proof was "the page opens",
  and with no page it proves nothing; the owner runs the checkout, the repository
  is not a published package, and a release with no consumer is maintenance with
  no user. An archive of the source is `git archive`.
- **Keep `CHANGELOG.md` and the release-note template for a future release**:
  rejected. The template's only consumer was a Release body; a changelog nobody
  cuts a release from would be a second history beside `HISTORY.md`, which is
  already the record of why the code is shaped as it is.
- **Bump `DATA_LAYOUT_VERSION` and migrate the thumbnail cache out** (or delete
  it during the migration): rejected. The cache was disposable by ADR 0010's own
  reasoning, nothing reads it once the page is gone, and a bump would refuse
  every existing data directory in order to remove a directory nobody needs —
  the failure ADR 0019's marker exists to prevent, not a use of it.
- **Delete the owner's leftover thumbnail cache, built tree or packaged archive
  from the program**: rejected. The program never deletes a user-visible
  directory, and the leftover directories are the owner's to remove by hand — the
  program may not, and this change does not either.
- **Fold the crawler back into one file**: rejected on the 2026-06-15 record's
  reason. The 652-line single file could not be maintained, and the
  one-module-one-rule shape with its tests is what replaced it; nothing about
  removing a consumer argues for folding the producer.
- **Unify the two entries behind one subcommand CLI**: rejected on ADR 0008's
  reason, still true. Nobody types subcommands, the runbook names the two
  commands, and each keeps its own file and exit code.
- **Rewrite the superseded ADRs instead of superseding them**: rejected. They are
  dated records, and ADR 0024 already set the rule: the clause named here is
  superseded here, and the old text is not re-pointed at a tree that moved.
- **Keep the boot smoke as a test that "the tree runs"**: rejected — there is no
  built tree to boot. #143 replaced its proof with the end-to-end entry test,
  rather than removing it.

## Consequences

- The repository is the crawler: fifteen modules under `core/`, nineteen test
  files under `tests/`, and `scripts/check-branch.mjs`. `pnpm fmt:check`,
  `pnpm lint`, `pnpm typecheck` and `pnpm test` are the whole gate, and CI runs
  them in one job — no build step and no boot step.
- The owner's installation is a checkout: `pnpm install` once, the one
  `BASE_ORIGIN` line in `.env`, and `pnpm core:run`. There is no release to
  download and no update to perform; pulling the branch is the update, and the
  data directory sits outside the files a pull changes.
- `tsx` is now the owner's runtime as well as the development runner (ADR 0003).
  Nothing is emitted, and the Node floor is `engines.node` in the manifest alone:
  there is no second enforcement, because there is no boot check to carry one.
- The thumbnail cache is inert. `data/cache/`, a checkout's `web/.console-cache/`,
  a `build/` tree and a packaged archive may still sit on disk from a previous
  version; the program never reads or deletes them, and the layout version stays
  `1` so every existing data directory keeps validating.
- A Run log's `run_report` is still the last structured Run event, and the
  terminal summary lines follow it into the same stream; the reader does not
  assume the report is the file's last line, and the end-to-end test pins the
  event order rather than the file's tail.
- The vocabulary and the map catch up in the same change: `CONTEXT.md` retires
  the Console, the install root, the program directory, the artifact, the start
  command, the update, the fallback point, the site-constants template and the
  release notes; `CONTEXT-MAP.md` drops the Console and Distribution contexts and
  names only modules that exist.
- A static export of the Mirror was considered and deliberately not built. It is
  the design note's open branch, and nothing here decides it.
- The deleted Console stays recoverable in the git history; the documents and the
  ADRs it contradicted are dated records, not current law.

Related: ADR 0002 (the report lives inside the JSONL), ADR 0003 (ESM under tsx;
unchanged, and now the only way the program runs), ADR 0007 (the synchronous Run
log), ADR 0018 (Discovery is the Gallery list — the trigger this decision stands
on), #142, #143–#150.
