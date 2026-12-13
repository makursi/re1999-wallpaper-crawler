# Architecture restructure: the crawler becomes a layered modular monolith

## The question

#154's trigger was a crawler that works and a codebase that has stopped absorbing
change. Three things were true at once: `core/main.ts` held five jobs with
nothing naming the thing that composes a Run; the Run report still carried the
browser era's always-zero fields; and the program's one axis of extension — the
sequence of steps a Run performs — was a function body. The session asked what
shape makes the next pipeline stage cheap, which directory owns which concern,
and what has to be written down before seven slices move the tree. (#154, #163)

## Settled

Settled with the owner on 2026-12-13 in one grilling session; ADR 0026 is the
record, and each line below names the slice or record it became.

- **The destination is decisions, not code.** This effort produces the ADR, this
  note and the filed slices; the restructure is executed by those slices, not
  here. (#155, #156–#162)
- **Three triggers, taken together.** `core/main.ts`'s five jobs; the Run
  report's sediment (four always-zero Discovery fields, `coverage` always `1` or
  `null`, the Site asset and discovery-leak sections always empty); and nowhere
  to put a new pipeline stage. Any one alone is a patch; together they name a
  missing composition boundary. (ADR 0026)
- **The extension axis is the pipeline stage, not the source.** One site, one
  source; a second stage is the change this effort must make cheap. A stage
  declares `Stage<I, O>` and `RunContext`, and `RunService` links the stages in
  order — no registry, no executor. (#160, ADR 0026)
- **The code moves under `src/` in four layers.** `interfaces/`,
  `application/`, `core/`, `infrastructure/`; `src/` itself is a layout, not a
  layer. The domain modules keep their names and ownership inside `core/`, and
  the permitted import edges are one-way: `interfaces` → `application`;
  `application` → `core` and `infrastructure`; `core` → neither `application`
  nor `infrastructure`; `infrastructure` → neither `application` nor `core`'s
  rules. A test enforces the edges. (#156, #162, ADR 0026)
- **The data directory does not move.** `DATA_LAYOUT_VERSION` stays `1`;
  moving `metadata/`, `state/` and `config/` would refuse every existing data
  directory until a migration was written, and the user's data is not this
  effort's subject.
- **`ImageAsset` is a value type.** `id`, `url`, `filename`, `category?`,
  `mimeType?`, `bytes?` — and no `status` field. Nothing persists per-asset
  progress: a Download outcome is a return value, the Gallery state is a set of
  ids, and the Mirror is a set of file names. A `status` field would be a state
  machine with no store. Identity is the Gallery's own id, not recovered from a
  URL after the fact. (#158)
- **Two application services, no task manager.** `RunService` composes
  Discovery, Download and reporting into one Run and returns its report;
  `VerdictService` answers "was the newest Run clean" from the newest Run log.
  `core/pipeline/` holds only the contract types; there is no queue or
  scheduler, so there is no `TaskManager`. (#160)
- **One composition root.** `application/bootstrap.ts` constructs the
  infrastructure — the http client, the configuration, the logger, the storage —
  and injects it; there is no DI container. `infrastructure/config` reads the
  configuration once, and `core/config.ts`'s import-time parse goes, so
  importing a module has no side effect and a test needs no working
  configuration. (#159)
- **The layer boundary is a test.** A test parses the import graph of `src/`,
  maps `.js` specifiers to the `.ts` files they name, and fails naming the rule
  and the offending file. It is proved by breaking it once, because a static
  check that has only ever been green has not been tested. The rule is also
  written into ADR 0026 and later into `docs/agents/architecture.md`. (#162)
- **The report's writer stops, its reader stays tolerant.** The four always-zero
  Discovery fields, `discovery.coverage`, the Site asset section and
  `defects.discoveryLeak` leave the writer; `defects.siteAssetFalsePositive`
  survives, because its `null` still means "not checked" and the run-log reader
  ties it to the Mirror gap's. `parseRunReport` keeps accepting the retired
  keys, so an old Run log still yields a report and still produces a verdict.
  No `reportVersion` key: the report's version is the repository's. (#161)
- **`gallery-source.ts` splits in two.** A client (request, timeout, failure
  normalisation) and a schema (the payload's shape, its parse, and the short-page
  refusal); no separate parser module, because parsing has no independent
  failure mode. (#157)
- **One entry, two subcommands, a new name.** `pnpm wallpaper run` and
  `pnpm wallpaper check` replace `pnpm core:run` and `pnpm check-run`; the two
  entry files keep their names and stay glue. This supersedes ADR 0008's
  recorded dispatcher rejection: the owner wants one recognisable command, and
  the two capabilities are no longer two directories. The old reason — nobody
  types subcommands, and a framework would sit between an agent and two
  commands — described the aliases of the day; a two-word parse is not a
  framework, and #160 updates the runbook in the same change. (#160, ADR 0026)

**The handoff is seven execution slices, chained by their blocking edges.** Each
leaves the four gates green, so any slice can be reverted alone; #156 unblocks
the rest.

- [#156 — The tree moves: `src/` holds the crawler, with nothing else changed](https://github.com/makursi/re1999-wallpaper-crawler/issues/156):
  a pure `git mv` of every `core/` module into `src/core/` and every
  `tests/core/` test into `tests/src/core/`, with the script names unchanged.
- [#157 — The Gallery source splits: a client and a schema, no parser](https://github.com/makursi/re1999-wallpaper-crawler/issues/157).
- [#158 — The asset becomes the thing: `ImageAsset` replaces the URL string](https://github.com/makursi/re1999-wallpaper-crawler/issues/158).
- [#159 — The composition root: bootstrap builds, config is read once](https://github.com/makursi/re1999-wallpaper-crawler/issues/159).
- [#160 — The application layer arrives: `RunService`, `VerdictService`, one command](https://github.com/makursi/re1999-wallpaper-crawler/issues/160):
  needs #158 and #159.
- [#161 — The report sheds its sediment: the writer stops, the reader stays tolerant](https://github.com/makursi/re1999-wallpaper-crawler/issues/161).
- [#162 — The layer boundary becomes a test that fails](https://github.com/makursi/re1999-wallpaper-crawler/issues/162):
  needs #159 and #160, and graduates the first open branch.

**A Run does not change, and neither does its record.** The single Gallery-list
request, the batches, the 403 retry, the content-hash skip, the Run log names
and `run_report` shape (minus #161's writer keys), the three-state verdict and
its exit codes, the Mirror, the Gallery state and `data/user.env`'s layering are
the invariant every slice is proved against. The version does not move in this
effort's recording ticket and will not become a MAJOR; the number is decided
when the last slice lands. (#163)

## Open

- **Which import edges the layer test permits, and which module owns the
  check.** In scope but not sharp yet: the four directions are decided in ADR
  0026, but the concrete edge list is easier to draw against a real `src/` than
  against a diagram, and the test's failure message has to name a rule a reader
  can act on. #162 graduates this once the `src/` skeleton and the application
  layer have landed. The fallback, if it cannot be drawn in that slice, is the
  four directions stated in ADR 0026, enforced by review until the test exists.
- **Whether `check-run`'s printed output should get simpler.** `assessRun` reads
  `defects`, not the four dead fields, so the retirement may be a no-op for it.
  What is unknown is whether the three-state verdict is still the right shape
  for a report that no longer describes a browser capture. What would settle it
  is a reading of a post-#161 Run that finds the verdict right for the wrong
  reason; the fallback is the three-state verdict unchanged, which is what #161
  leaves. It is not this effort's question.

## Rejected

- **The data directory's arrangement** (`metadata/`, `state/`, `config/`) — it
  would move `DATA_LAYOUT_VERSION` to `2` and refuse every existing data
  directory until a migration was written; the user's data is not this effort's
  subject.
- **`shared/`** — no shared utility exists that a module does not own;
  `errorMessage` follows the module it serves, and a directory called "shared"
  is where every homeless function goes.
- **`infrastructure/image/` and `infrastructure/persistence/`** — nothing
  processes an image, and "persistence" is the same job as "storage".
- **`application/tasks/`** — `TaskManager` has no job: there is no queue and no
  scheduler.
- **`docs/architecture/`** — `docs/agents/architecture.md` is the authority for
  module ownership, and a second tree document is the copy that drifts.
- **A DI container library** — a handful of injected functions does not need
  one.
- **A multi-source or multi-game adapter registry** — the project serves one
  site, and the architecture document already rejects a second source; the
  extension axis is the stage, not the source.
- **Keeping the writer's sediment, or adding a `reportVersion`** — a reader
  cannot tell a signal from a relic, and the report's version is the
  repository's; the reader's tolerance is the contract. (#161)
- **Dropping the retired keys from the reader too** — an old Run log must still
  produce a verdict, and the history must stay readable. (#161)
- **Enforcing the layer rule as prose only** — a paragraph does not survive a
  session that never read the ADR; a test that names the rule and the file
  does. (#162)
- **Keeping the two command names** — the owner asked for one recognisable
  command, and the reason ADR 0008 recorded no longer holds. (#160)
- **A separate parser module** — parsing has no independent failure mode.
  (#157)
- **A `status` field on the asset** — a state machine with no store. (#158)
- **A stage registry or executor** — the contract types are the whole interface;
  `RunService` links the stages with no runtime lookup. (#160)
