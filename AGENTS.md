# AGENTS.md

## Project identity

Wallpaper scraper for [Bluepoch](https://re.bluepoch.com). A Run asks the site's
own Gallery list for every Wallpaper URL in one unauthenticated request, then
downloads them in parallel into the data directory. There is no browser in the
pipeline: no Chrome, no `@playwright/cli`, no session (ADR 0018). The program is
the repository: `pnpm wallpaper run` runs a Run and `pnpm wallpaper check` reads
what it left behind. There is no build, no release, no packaged install and no
page.

## Prerequisites

**Working in this repository** takes Node 22 and pnpm, then `pnpm install` once
for project dependencies. A worktree's `node_modules` is a junction onto the
parent checkout: never run `pnpm install` there, and `verifyDepsBeforeRun: false`
in `pnpm-workspace.yaml` means its scripts install nothing. When a `pnpm` script
fails with `vitest` (or another bin) not recognised, the parent's store or bin
links are broken, not the worktree — the junction only exposes what the parent
owns — so run `pnpm install --frozen-lockfile --force` in the parent checkout
and leave the worktree alone.

A source Run needs one line in `.env` — `BASE_ORIGIN=https://re.bluepoch.com` —
and a missing or unusable configuration fails before the Run starts:
`src/application/bootstrap.ts` reads the two layers once, and refuses before
anything is written. `data/user.env` may override the line locally.

Before editing `README.md`, read `docs/readme-styleguide.md`: it is the standard
the change is held to.

## Commands

| Task | Command |
|------|---------|
| Scrape wallpapers | `pnpm wallpaper run` (`tsx scripts/wallpaper.ts run`) |
| Check the newest Run | `pnpm wallpaper check` (`tsx scripts/wallpaper.ts check`) |
| Tests | `pnpm test` (`vitest run`) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) |
| Lint | `pnpm lint` (`oxlint --type-aware .`) |
| Format | `pnpm fmt` / `pnpm fmt:check` (`oxfmt`) |

Three facts about working in this shell, not project commands:

- **Inspect a file** with the harness's `read <path>` tool, not `cat`/`Get-Content`: the edit guard counts the read tool's observation, so a shell read costs a step — the file must be read again before the next edit
- **Run a one-off snippet** by writing it to a file and running it — `node <file>.mjs`, or `pnpm exec tsx <file>.ts`; do not capture a spawned child's output through a pipe (`spawn`/`exec` default stdio): under the sandbox that pipe is refused with `EPERM`
- **Search the tree** with the harness's grep tool, or `git grep -n <pattern>` in this shell: `rg` is not installed on this machine, and PowerShell has no `grep`

CI (`.github/workflows/ci.yml`) runs `fmt:check`, `lint`, `typecheck` and `test`
on every PR and on pushes to `main`; there is nothing else to compile. The page
bundle, the build and the boot check it used to run went with the Console
(#143–#148). `.github/workflows/autofix.yml` runs `pnpm lint:fix && pnpm fmt` on
PRs and commits the result back to the branch, so a PR does not have to be
formatted by hand — it needs the
[autofix.ci App](https://github.com/apps/autofix-ci) installed on the repo.

## Git Conventions (every iteration)

All work lands on `main` only through a merged PR. **Never commit on `main`
(or `master`), and never touch a file before the branch exists** — the first
action of every iteration is step 1, not an edit.

This is enforced, not just asked: `simple-git-hooks` (configured in
`package.json`) runs `scripts/check-branch.mjs` on pre-commit, which refuses a
commit when HEAD is on `main`/`master` or detached, and then `lint-staged`
(`oxlint --fix --deny-warnings` on the staged files). The `prepare` script
installs the hooks — `pnpm install` runs it, and `pnpm prepare` re-runs it.

`git commit --no-verify` bypasses it — if you ever use it, say why in the PR.

Pre-push runs `pnpm typecheck && pnpm test`; that is a **subset** of CI, which
also runs `pnpm lint` and `pnpm fmt:check`. Push only after all four pass.
**Before a pull request is called ready, read CI's verdict for its head commit**
(`gh pr checks <number>`): the local gate is the subset, so a green local run is
not yet CI's verdict.

Every iteration ships via this exact flow, in order:

1. `git checkout -b <type>/<short-slug>` — type: `feat` / `fix` / `refactor` / `docs` / `chore`
   — **before** editing anything
2. Commit in English, conventional style (never Chinese in commit messages)
3. `git push -u origin <branch>`
4. `gh pr create --base main` (title = commit subject), then after review:
   `gh pr merge --squash --delete-branch`
5. `git checkout main && git pull`

## Agent skills

### Issue tracker

Issues and specs live as GitHub issues, driven by the `gh` CLI (it infers the repo from `git remote`). See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles map 1:1 to `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: `CONTEXT-MAP.md` at the repo root names the contexts, whose
glossaries are sections of the single root `CONTEXT.md`, plus `docs/adr/` and
`HISTORY.md`. See `docs/agents/domain.md`.

A decision's subject finds its number in `docs/adr/README.md`: one line per ADR,
ascending by number, with the clause it decides.

Design notes are the third way a decision is recorded: a design or grill session
opens by looking for prior art in open issues and `docs/notes/`, and closes by
writing its decision tree to one note. See `docs/agents/design-notes.md`.

## Project history (read before changing pipeline internals)

`HISTORY.md` records **why the code is shaped the way it is** — each iteration's
trigger, decision (including rejected approaches), verification numbers, and
lessons. Scan it before modifying discovery/download internals or re-proposing
any approach listed there as rejected; it keeps prior dead ends from being
re-walked. It does not repeat current facts — those live above, in `src/core/` and
in `CONTEXT.md`; `docs/adr/` and the older entries are **dated** decisions,
quoting the paths of their day, and are deliberately not re-pointed when the
tree moves.

## Analyzing a run's logs

The Run-log reading reference has exactly one home: the runbook
`.agents/skills/save-images/SKILL.md`, step **"Verify — the Run report"** — the
log workflow, the field-by-field reading, every reading trap and the
optimization leads. This pointer is how a session that never loads the runbook
— one answering "was last night's Run clean?" — still reaches the rules.

One fact stays here because it is the one most often misread: **a missing
`run_report` is a defect in the log, not evidence that the Run failed** — an
exit code of 0 does not prove the report was written. The runbook's Verify step
carries the check that separates "the Run finished, the log is lost" from "the
Run never got there".

## Architecture

Open `docs/agents/architecture.md` before moving a module, before deciding which
file owns a rule, and before changing where the data lives: it holds the
annotated tree — one line per module, with what it owns and what is unit-tested
— along with the licence agreement and the data layout, and the standards
review cites it as the authority for module ownership.

## Standards review

The Standards axis of a review reads `CODING_STANDARDS.md`, its one source. It points at the code-style section below, the architecture document, the context map and glossary, and the ADRs rather than restating them, and it states the live-prose rule no guardrail can enforce.

## Gotchas

### Transient retry

A download gets one more attempt after a transient failure: a 403, a 5xx, a
rejected request or a timeout. It is immediate, so at most two attempts run per
download, and the second attempt's failure is final. Every attempt sends the UA
and a Referer (the site origin); only the 403 branch of the Transient retry
escalates to the full browser headers (`Sec-Fetch-Dest`, `Sec-Fetch-Mode`,
`Sec-Fetch-Site`, `Accept`, `Accept-Language`), and every other class resends the
first attempt's headers. No session cookie is sent — the CDN answers
anonymously, so the extra headers are the CDN's header policy, not auth. A 404, a
410, any other 4xx, a body that is not an image and a failed write are not
retried: the next Run is their retry.

### The report's shape is the reader's contract, not the writer's

#161 stopped the writer emitting every key that could not carry a value: the four
always-zero Discovery counters, `discovery.coverage`, `siteAssets` and
`defects.discoveryLeak` are gone from `RunReport`. The reader still accepts a log
written before it — it keeps the retired keys an old log carries, and an absent
one reads as empty ("nothing leaked", "nothing dropped"), never as "not checked"
— because an old Run log must still produce a verdict. `siteAssetFalsePositive`
is still written, as `{count: 0, urls: []}` whenever the list was read — **not**
`null`, because the run-log reader ties that `null` to the Mirror gap's and would
refuse every new report. A new report key is declared in
`src/core/report/report.ts` and read back in `src/core/report/run-log.ts`; a key
only the writer knows is a field the verdict cannot see.

### pnpm 12 refuses just-published versions

`pnpm install` fails with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` when the
lockfile names a version published within the last 24h — a supply-chain guard
pnpm 12 applies by default. Pin the previous release (`oxlint@1.82.0`, not the
same-day `1.83.0`) rather than relaxing the policy.

### Build scripts need an allow-list

`pnpm-workspace.yaml` carries the `allowBuilds` list (`esbuild`,
`simple-git-hooks`). Without it `pnpm install` exits non-zero with
`ERR_PNPM_IGNORED_BUILDS`. pnpm 12 reads its settings from that file, **not**
from a `pnpm` field in `package.json` (which it now warns about and ignores).

## Branch-specific reference (the Run log)

**Run-log work** opens one document first: `docs/agents/branch-reference.md`. It
carries the one lesson that survives — the Run log is written synchronously, and
must stay that way. A new lesson that only Run-log work needs goes there, not
here: this file keeps what a first command needs.

## Code style

- Lint: **oxlint** (`pnpm lint` → `oxlint --type-aware .`), configured in
  `.oxlintrc.json`: the `correctness` category (error) and `suspicious` (warn),
  plus a handful of named rules. It replaced `@antfu/eslint-config` on
  2026-09-15 — see `HISTORY.md` for why, and for the rules deliberately kept
  (`eqeqeq` ignoring `!= null`, `import/no-unassigned-import` allowing
  `dotenv/config` — loading dotenv for its side effect is the point of the
  import, so there is no binding to assign).
- Format: **oxfmt** (`pnpm fmt` → `oxfmt`; `pnpm fmt:check` gates CI) — run it
  instead of hand-aligning. Its rules live in `.oxfmtrc.json`, which is their one
  source of truth and not a second statement here; `.editorconfig` states the
  editor defaults for the files oxfmt does not reach.
- TypeScript strict mode, ESM module system, run via `tsx` at run time
  (ADR 0003): `pnpm wallpaper run` dispatches `src/interfaces/cli/main.ts`, and
  nothing bundles or transpiles ahead of it.
- A CLI entry is glue: `src/interfaces/cli/main.ts` and
  `src/interfaces/cli/check-run.ts` own the process's printing and its exit
  code, and the logic that can be wrong lives in a module with a test beside it.
  Keep the split — the verdict is `src/core/report/run-log.ts`, not the CLI.
