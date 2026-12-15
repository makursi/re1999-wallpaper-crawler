# Removing the web layer: the crawler is the program

## The question

#142's trigger was a repository carrying a product it no longer needed: a
crawler of fifteen modules under `core/` and nineteen test files, wrapped in a
Console of about 8,200 lines across 74 files and a release pipeline of another
3,200. The page was opened on one afternoon in October 2026 and never again — its
thumbnail cache holds 1,055 files from that single session and nothing after —
while the Mirror and the Run logs are written continuously by command-line Runs.
Since ADR 0018 made Discovery one unauthenticated request, there is no browser
crawl, no session and no coverage number for a page to watch. What is the
repository when the crawler is the whole program, and what has to be true before
the rest can be deleted? (#142, #143–#150)

## Settled

- **The proof goes in before the deletion.** #143 starts the real Run entry as a
  child process against a stub origin, with both injected roots in a temporary
  directory, and asserts the exit code, the `run_report` in the Run log and the
  Wallpapers in the Mirror. It replaces the boot smoke's proof (the built tree
  starts) with the one that survives (the program runs), so the proof chain has
  no gap while the tree is being emptied. (#143)
- **The release pipeline goes whole.** The release workflow, the tag check, the
  changelog extraction and `CHANGELOG.md` (#144); the packager, the archive
  whitelist, the shipped manifest, the generated lockfile, the package check and
  the zip reader and writer (#145). Its only end-to-end proof was "the page
  opens", and there is no page and no consumer. (ADR 0025)
- **The build goes.** The esbuild bundles, the externals reading, the boot probe
  and the boot smoke, the built tree, `pnpm build`, `pnpm webui` and the
  `RE1999_VERSION` / `RE1999_NODE_FLOOR` defines. What is committed is what runs,
  so nothing can drift between the two. (#146, ADR 0025)
- **The Console goes whole.** The service, its HTTP surface and routes, the token
  guard, the instance record and handshake, the port decision, the update check,
  the Run control and its exit, the page with its buckets and typed dictionary,
  the design system, the thumbnail generation and the page's bundler and type
  program. `core/version.ts` and `core/node-floor.ts` were its only readers and
  go with it, leaving `engines.node` as the floor's one statement. (#147, ADR
  0025)
- **The data layout stops naming the thumbnail cache.** The arrangement becomes
  `layout.json`, `images/`, `logs/` and `user.env`; the program neither creates
  nor reads `cache/`, and an existing cache directory is left exactly where it
  is. `DATA_LAYOUT_VERSION` stays `1`: a bump would refuse every existing data
  directory in order to remove a directory that was disposable by ADR 0010's own
  reasoning. (#148, ADR 0019 amended by 0025)
- **One record carries the decision.** ADR 0025 supersedes 0008, 0010, 0011,
  0012, 0013, 0014, 0015, 0016, 0017, 0020, 0021, 0022, 0023 and 0024 by number;
  amends 0009 in part (the log stays the truth; one-at-a-time, the whole-tree stop
  and the Orphaned Run's reporter go) and 0019 in part (the injected versioned
  data directory and the no-delete rule stay; the cache leaves the arrangement and
  the marker does not move); and states why the recorded rejection of a 652-line
  single file and of a unified subcommand CLI does not apply to a program without
  a page. (#149)
- **The version is `3.0.0`.** The repository's own rule makes removing the way
  the program is installed and updated a MAJOR, and `2.0.0` described a shape
  that cannot be installed at all now. (#149)
- **The vocabulary and the map describe only what exists.** `CONTEXT.md` retires
  the Console, the install root, the program directory, the artifact, the start
  command, the update, the fallback point, the site-constants template and the
  release notes; keeps the data directory minus its cache; and corrects the Run
  log to "the report is the last structured Run event, not the last line".
  `CONTEXT-MAP.md` keeps Discovery, Download, Gallery tracking and the shared
  Wallpaper URL set, and names only paths that exist. (#149)
- **What does not change is the point.** The Run's sequencing, the report's keys,
  the log's name and JSONL shape, `check-run`'s output and exit codes, the
  Mirror, the Gallery state, `data/user.env`'s layering, the 403 retry, the
  content-hash skip and the data-layout refusals are untouched. (#142, #143,
  ADR 0025)

## Open

- **A static export of the Mirror as a viewing surface.** Considered and not
  built: a Run or `check-run` could write one HTML file over the Mirror and the
  newest report, giving a page without a service, a build or a token guard. What
  is unknown is whether reading the Mirror wants a surface at all — the terminal
  summary and `check-run` answer the two questions the owner asks. What would
  settle it is a real look at files whose answer those two cannot give; the
  fallback is nothing, because the Mirror is a directory and the report is one
  record.
- ~~**Two Runs at once have no program-level refusal.** The one-at-a-time rule
  went with the service that accepted the second start. Two Runs share no session
  and write the Mirror independently; the one file both write is the Gallery
  state, so the only number a concurrent pair can make wrong is
  `newSinceLastRun`. What would settle it is an interleaved pair against one data
  directory, or an owner who actually starts two; the fallback is the owner
  starting one at a time.~~ **Settled by #182:** a second Run on one resolved
  data directory is refused before it writes anything, with a Chinese explanation
  naming the directory; the claim is OS-held and releases when its holder dies,
  so no staleness rule exists. Two data directories still run side by side and
  `check` takes no claim. The decision is `docs/notes/concurrent-runs.md`.
- **The retired configuration keys are still accepted.** An older `.env` or
  `data/user.env` may carry `PAGE_PATH`, `SESSION_NAME` or `PLAYWRIGHT_CONFIG`;
  the schema ignores unknown keys, so they are inert. Removing them from the
  schema is out of scope (#142); the fallback is that they keep meaning nothing.
- **Leftovers on the owner's disk.** A `build/` tree, a packaged archive, an
  instance record and a thumbnail cache may still exist from a previous version.
  Nothing in the program reads or deletes them, and no migration was invented for
  them; removing them is the owner's hand job, and the fallback is that they stay
  exactly where they are.

## Rejected

- **Restoring the Console or the page** (a read-only viewer, or the whole thing
  brought back later). Rejected: everything that made it exist would come back
  with it — the service, the HTTP surface, the token guard, the build, the
  bundler, the design system, the dictionary, the fonts and the cache — and what
  it would buy is a second rendering of two files the owner already reads with
  `check-run` and the terminal summary. It was opened once and never again; a
  viewer with no habit is carrying cost, not a capability. The code stays in the
  git history, and reviving it would be a new decision with a new trigger.
  (#142, #147)
- **The unified subcommand CLI.** Rejected in ADR 0008 and still rejected: the
  runbook names the two commands, nobody types subcommands, and each entry keeps
  its own file, name and exit code. A dispatcher would put a layer between the
  owner and two commands to buy help output nobody asked for. Removing the page
  does not make that layer useful. (ADR 0008, ADR 0025)
- **Keeping the release pipeline** (publish the checkout as an archive, or keep
  the changelog and the release-note template for a future release). Rejected:
  the pipeline's only end-to-end proof was "the page opens", and with no page it
  proves nothing; the owner runs the checkout, and an archive of the source is
  `git archive`. The changelog would be a second history beside `HISTORY.md`,
  which already records why the code is shaped as it is. (#144, #145, ADR 0023
  superseded)
- **Deleting the owner's existing data directories from the program** (the
  thumbnail cache, the built tree, the packaged archive). Rejected: the program
  never deletes a user-visible directory, and the cache was disposable by ADR
  0010's own reasoning, so there is nothing worth a migration or a delete. The
  version marker stays at `1`, the leftovers stay where they are, and removing
  them is the owner's act. (#148, ADR 0019, ADR 0025)
