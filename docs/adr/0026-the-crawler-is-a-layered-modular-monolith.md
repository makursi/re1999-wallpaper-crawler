# The crawler is a layered modular monolith under `src/`

Spec #163, carrying the wayfinder map #154, asked what shape lets the crawler
absorb the next change. The trigger is a program that works and a codebase that
has stopped absorbing: three things are true at once, and each makes the others
worse. The owner settled the shape in one grilling session on 2026-12-13. This
ADR records it — four layers under `src/`, the pipeline stage as the unit of
extension, an asset value in place of a URL string, one composition root and one
command — with its three triggers, the alternatives that lost, and the two
clauses of record it supersedes or amends. The restructure is executed by seven
slices (#156–#162), and `docs/notes/architecture-restructure.md` is the decision
tree and the handoff.

## The three triggers

- **`core/main.ts` holds five jobs.** It asks the Gallery list and downloads its
  Wallpapers; builds the Run meta and the config snapshot; prints the terminal
  summary; reads and writes the Gallery state; and raises one warning per Run
  defect. Every new concern — a validation pass, a deduplication pass, a second
  output — begins by adding a sixth, and nothing names the thing that composes a
  Run, so every change re-decides where it belongs.
- **The Run report carries sediment.** Four Discovery fields are always `0` —
  `stableRounds`, `totalIdleSec`, `domCount`, `thumbnailsClicked` —
  `discovery.coverage` is always `1` or `null`, and the Site asset and
  discovery-leak sections are always empty. ADR 0018 kept them because the
  report's shape is a contract and an old Run log must still produce a verdict;
  that contract was made to protect the *reader*, and ever since the browser
  left the writer has emitted the browser era's fields. A reader cannot tell a
  field that carries a number from a field that can only ever carry one value.
- **There is nowhere to put a new pipeline stage.** The program has exactly one
  axis — the sequence of steps a Run performs — and that sequence is a function
  body. Making a step optional, inserting one, or testing one in isolation means
  editing the orchestration.

Taken together they name one failure: the program has a shape for its rules and
none for its composition. Any one of the three could be patched alone, and each
patch would leave the other two in place. All three are the decision's trigger;
a shape that answers one of them does not answer the decision.

## The shape

```
src/
├── interfaces/     argv, printing and the process exit code: the two entries
├── application/    the sequence and the use cases — RunService, VerdictService
│                   and bootstrap.ts, the one composition root
├── core/           the rules: Discovery, Download, Gallery state, the report,
│                   the run-log reader, the asset, the pipeline contract and the
│                   Gallery schema; reads no configuration and writes no file
│                   of its own accord
└── infrastructure/ the mechanisms: http, config, logging and storage
```

The source root is a **layout**, not a layer (the ADR 0025 amendment below says
why). It is where the program's files live; it owns no rule and no edge, and
nothing imports it. The four directories inside it are the layers.

The domain modules do not disappear into the layers. `core/` keeps
`discovery/`, `download/`, `gallery/` and `report/` as modules, with the names
and ownership they have today. HISTORY.md's 2026-09 entry chose the domain axis
for the `src/` of its day and rejected a technical layer axis because a layer
word conflicts with the domain vocabulary. This ADR puts layer directories at
the top of `src/`, and it is not the rejected proposal: that one made a layer
*out of* the browser and the analysis, replacing the domain modules; this one
puts dependency direction *above* the domains, which survive unchanged beneath
it. The trigger is a missing composition boundary, not a misnamed module, and
the layer words describe edges, not features.

## The layers and their edges

The permitted direction, stated once: `application` may import `core` and
`infrastructure`. It owns the sequence, the use cases and the composition root,
and it is the only layer that may know both a rule and a mechanism. The four
rules that constrain the rest follow, and `tests/src/layer-boundary.test.ts` is
their enforcement, not this paragraph.

1. `core` imports neither `application` nor `infrastructure`. It owns the rules,
   reads no configuration and writes no file of its own accord.
2. `interfaces` imports `application` only — no `core`, no `infrastructure`. It
   owns argv, printing and the process exit code.
3. `infrastructure` imports no `application`. It owns the mechanisms — http,
   config, logging, storage.
4. `infrastructure` → `core` is allowed only through this exact allow-list, each
   edge with its reason:
   - `config/config-read.ts` → `core/app-root.ts` — the data-root default the
     layered read needs;
   - `storage/gallery-state-file.ts` → `core/gallery/gallery-state.ts` — the
     Gallery state's type and version.

   Any other `infrastructure` → `core` edge fails, so a new one must be added
   here with a reason rather than appear quietly.

Only relative specifiers between modules under `src/` are the graph; `node:`
built-ins and package specifiers are outside it. The test walks `src/**/*.ts`,
parses the relative `import` and `export ... from` specifiers, maps each `.js`
specifier to the `.ts` file it names, resolves it under `src/`, and classifies
each file by its first directory segment. A relative specifier that resolves to
no file is a failure, so a typo cannot hide an edge. A violation names the rule,
the importing file, the imported file and the fix, so a reader can act without
opening this ADR; the message and this section use the same numbered rules. The
test is a static check, not a behavioural seam: it imports no application
module, starts no process and reads no data directory. A static check that has
only ever been green has not been tested, so #162 proves it by making
`core/app-root.ts` import `infrastructure/config/config-read.ts` once and then
reverting that import; the suite stays green.

Each directory answers the question this effort asked every proposed directory:
what fails if this does not exist. A layer's job is its permitted edge, not a
noun in the tree.

## The pipeline stage is the unit of extension

The program's extension axis is the pipeline stage, not the source: there is one
site and one source, and a second stage is the change this effort must make
cheap. A stage declares what it takes and what it returns:

```ts
interface Stage<I, O> {
  name: string
  run: (input: I, context: RunContext) => Promise<O>
}
```

`core/pipeline/` holds only those contract types — `Stage<I, O>` and
`RunContext` — with no registry and no executor. `RunService` links the stages
in order, so adding a validation pass is adding a stage and one link, not
editing an entry. A stage takes its stated input and returns its stated output,
so one stage cannot quietly depend on another's internals.

## The asset, not the URL, flows

A Gallery entry's own id, its URL, its file name and its type travel together as
one value, so a stage can talk about a Wallpaper instead of a string:

```ts
interface ImageAsset {
  id: number
  url: string
  filename: string
  category?: string
  mimeType?: string
  bytes?: number
}
```

There is no `status` field. Nothing in this program persists per-asset progress:
a Download outcome is a return value, the Gallery state is a set of ids, and the
Mirror is a set of file names. A `status` field would be a state machine with no
store, and a mutable field every stage may write is the opposite of a stage
taking its stated input and returning its stated output. Identity is the
Gallery's own id, so nothing has to recover it from a URL after the fact.

## One composition root, and configuration read once

`application/bootstrap.ts` is the one composition root. It constructs the
infrastructure — the http client, the configuration, the logger, the storage —
and hands it to whichever entry is running. There is no dependency-injection
container: a handful of injected functions does not need a framework, and the
wiring stays readable in one file.

`infrastructure/config` reads the configuration exactly once, so "where does
this value come from" has one answer. `core/config.ts`'s import-time parse goes
with it: importing a module has no side effect, and a module can be tested
without a working configuration. An unusable configuration still fails before a
Run starts; bootstrap is what reads it, and a missing or unusable value refuses
the Run before anything is written.

## The report's contract moves from the writer to the reader

The writer stops emitting every key that cannot carry a value: the four
always-zero Discovery counters, `discovery.coverage`, the Site asset section,
and `defects.discoveryLeak`, whose list is always empty.

The terminal summary lost its `Discovery coverage` line with the key that fed
it, and the Gallery total it still prints is the Gallery list's own count, not a
count of local files.

`defects.siteAssetFalsePositive` is **not** retired. It is still written — as
`{count: 0, urls: []}` whenever the Gallery list was read, and as `null` when it
was not — so it carries a value that varies: `null` means "not checked", and the
run-log reader reads it that way. The reader ties it to the Mirror gap, refusing
a record where `defects.mirrorGap` and `defects.siteAssetFalsePositive` disagree
about being checked, so a writer that emitted `null` unconditionally (or dropped
the key) would refuse every new report and no Run would produce a verdict. The
key survives because its `null` still means something.

The reader keeps accepting the retired keys, so a Run log written before this
change still yields a report and still produces a verdict; the three-state
verdict and `check-run`'s exit codes do not move. No `reportVersion` is added:
the report's version is the repository's version, and a second version number
would be a second source of truth.

ADR 0018 kept every key because the reader's contract required the shape. The
reader keeps that guarantee; the writer's half of it ends in #161. That is a
change to ADR 0018's writer-side sentence and is recorded here so the two
records do not disagree; what 0018 protected — an old Run log stays readable —
is untouched.

## The Gallery source becomes two modules

`gallery-source.ts` splits in two (#157): a client that owns the request, its
timeout and its failure normalisation, and a schema that owns the payload's
shape, its parse and the rule that a short page is refused rather than reported
as missing. There is no third parser module: parsing has no independent failure
mode — the schema and the short-page refusal share one cause, so a separate file
would be a seam with nothing on either side of it.

## One command, two subcommands

`pnpm wallpaper run` and `pnpm wallpaper check` replace `pnpm core:run` and
`pnpm check-run`. One command, two subcommands: the way to run the program does
not depend on remembering which module a capability lives in. The mechanism is
one package script and a thin dispatcher, `scripts/wallpaper.ts`: it reads the
first word, awaits the entry it names, and refuses an invocation with no
subcommand — printing the usage it accepts and exiting `1` — instead of
treating a bare `pnpm wallpaper` as a Run. There is no CLI framework, no help
table and no third entry.

The two CLI entry files keep their current names — `main.ts` and `check-run.ts`,
because the runbook, an ADR and a skill name them — and live in
`src/interfaces/cli/`, the layer that owns printing and the process exit code.
Each is glue: it starts the composition root, calls one application service
(`RunService` or `VerdictService`) and prints what it returns, and it owns its
exit code. A Run still writes the same Run log and a check still prints the same
verdict and exits `0`/`1`; the runbook's two command names are updated in the
same change that renames them.

## The clause this supersedes

**ADR 0008 (`console-is-the-human-entry`).** ADR 0008 rejected "Unify the three
entries behind one subcommand CLI (a `bin` with `run`, `check` and `console`)"
for a recorded reason: with the alias scripts preserved, no caller ever types
the subcommands, so the framework would buy help output for commands nobody
runs, and it would add a layer between an agent and the two commands its runbook
names. That was the right rejection of the proposal of its day; it is superseded
here, and the reason no longer holds clause by clause:

- **The premise has flipped.** The owner now wants one recognisable command with
  two subcommands (#163). "Nobody types subcommands" described the habit that
  would be preserved; the habit is now what the owner is asking for.
- **The two capabilities are no longer two directories.** Since #156 the
  program lives under one source root, and since #160 both commands are use
  cases of one program behind one composition root. A dispatcher no longer
  stands between an owner and two unrelated programs; it is the one door into
  one program.
- **What was rejected was a framework, not a word.** The 0008 proposal was a CLI
  framework that buys help output nobody asked for. `wallpaper` reads its first
  word and calls one of the two existing entries: no `--help` framework, no
  third entry, no new dependency.
- **The document dependency is an edit, not a law.** The runbook and the
  always-loaded instructions name the two commands, and #160 updates them in the
  same change that renames the commands. The exit codes, the Run log and the
  verdict contract do not move.

What survives from ADR 0008: no CLI framework and no help dependency, each
capability on its own entry file, and one exit code per command. Its Console
clauses were already superseded by ADR 0025 and are not re-opened here.

## The clause this amends

**ADR 0025 (`the-crawler-is-the-program`).** ADR 0025 decided that "the
repository **is** the program, and there is nothing between the two". `src/`
inserts a directory between them, and that clause has to say what it is: **the
source root is a layout, not a layer.**

- **A layout.** `src/` is where the program's files live. It owns no rule and no
  behaviour, has no import edge of its own, and nothing imports it; the import
  graph and its constraints begin inside it. It is an arrangement of source,
  the way `tests/` is an arrangement of tests.
- **Not a layer.** A layer is a directory with a job and a permitted direction,
  and the four inside `src/` are those. `src/` is the container they share.
  Calling it a layer would give a directory a job it does not have, which is the
  move this effort rejects everywhere else.

What the clause was protecting still holds: the checkout is the program root,
what is committed is what runs, `tsx` executes it directly (ADR 0003), and no
build, bundle, packaged install or page stands between repository and program.
Its sentence "the two entries are the two package scripts" follows the command
decision above: one package script with two subcommands, the two entry files
remaining. Every other clause of ADR 0025 — no page, no build, no release, no
packaged install, the Run's contract and the data directory — stands.

## Considered options

- **`shared/`.** Rejected: no shared utility exists that a module does not own.
  `errorMessage` follows the module it serves, and a directory called "shared"
  is where every homeless function goes.
- **`infrastructure/image/`.** Rejected: nothing processes an image. Download
  writes bytes; no module reads or transforms a picture.
- **`infrastructure/persistence/`.** Rejected: persistence and storage are the
  same job, and the storage mechanism already has one home without a second
  directory splitting it by verb.
- **`application/tasks/` (a `TaskManager`).** Rejected: no queue and no
  scheduler exist to manage. `RunService` links stages in order, and that is the
  whole composition.
- **`docs/architecture/`.** Rejected: `docs/agents/architecture.md` is the
  authority for module ownership. A second tree document is the copy that
  drifts, and the architecture page is updated in the same PR that moves the
  tree.
- **A dependency-injection container library.** Rejected: a handful of injected
  functions does not need a framework; `bootstrap.ts` is the container.
- **A multi-source or multi-game adapter registry.** Rejected: the project
  serves one site, and the architecture document already rejects a second
  source. The extension axis is the pipeline stage, not the source.
- **Keep the report's sediment in the writer, or add a `reportVersion` key.**
  Rejected: the sediment is what makes the writer's contract unreadable; the
  reader's tolerance is the real contract, and the report's version is the
  repository's version, so a second number is a second source of truth. (#161)
- **Delete the retired keys from the reader too.** Rejected: a Run log written
  before this change must still produce a verdict, and the reader's tolerance is
  what keeps the history readable. (#161)
- **Enforce the layer rule as prose only.** Rejected: a paragraph does not
  survive a session that never read the ADR, and a wrong-direction import would
  pass review. A test that names the rule and the offending file is the
  enforcement. (#162)
- **Keep the two command names (the two package scripts).** Rejected by the
  owner's request for one recognisable command; the reason ADR 0008 recorded no
  longer holds, as stated above. (#160)
- **Move the data directory into the new arrangement** (`metadata/`, `state/`,
  `config/`). Rejected: it would move `DATA_LAYOUT_VERSION` to `2` and refuse
  every existing data directory until a migration was written, and the user's
  data is not this effort's subject.
- **A separate parser module beside the client and the schema.** Rejected:
  parsing has no independent failure mode. (#157)
- **A `status` field on the asset.** Rejected: a state machine with no store.
  (#158)
- **A stage registry or executor in `core/pipeline/`.** Rejected: the contract
  types are the whole interface. `RunService` links the stages and there is no
  runtime lookup.

## Consequences

- The tree is `src/` with four layers, tests mirror it under `tests/src/...`,
  and #162's test is the enforcement of the edges. Each slice updates
  `docs/agents/architecture.md` in the same PR that moves the modules it
  describes, because live prose is present-tense.
- A Run does not change: the same single unauthenticated Gallery-list request,
  the same parallel batches, the same 403 retry and content-hash skip, the same
  Run log names and `run_report` shape (minus the retired writer keys, #161),
  the same verdict and exit codes, and the same data directory.
- The data directory does not move, and `DATA_LAYOUT_VERSION` stays `1`: no
  existing data directory is refused, and no migration is written.
- Importing a module has no side effect; configuration is read once, by
  bootstrap. A Run still fails before it starts on a missing or unusable
  configuration, now through the composition root rather than an import.
- The version moves from `3.0.0` to `3.1.0` in #162: a MINOR, because none of
  the repository's three MAJOR conditions — a change to the data layout, to the
  configuration keys, or to how the program is installed and updated (ADR 0021,
  ADR 0024, ADR 0025) — happens in this effort. A restructure under `src/` is
  none of the three.
- The seven slices are chained by their blocking edges: #156 unblocks the rest,
  #157–#159 follow it, #160 needs #158 and #159, #161 follows, and #162 needs
  #159 and #160 and graduates the map's first open branch. Each leaves the four
  gates green, so any slice can be reverted alone.
- The old command names go in #160, and the runbook follows in that PR. A Run
  log written before the change still produces a verdict. `check-run`'s printed
  output is untouched; simplifying the three-state verdict is the map's open
  question, not this effort's.

Related: ADR 0003 (ESM under `tsx`), ADR 0008 (the dispatcher rejection,
superseded here), ADR 0018 (the Gallery list and the report's keys), ADR 0019
(the data directory), ADR 0025 (the crawler is the program, amended here),
#154–#163.
