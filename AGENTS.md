# AGENTS.md

## Start here

This Windows CLI reads Bluepoch's Gallery list and archives wallpapers locally.
Use Node >=22.22.1 and the pnpm version pinned in `package.json`. Install with
`pnpm install` in the primary checkout. A worktree sharing its node_modules
junction uses the primary checkout's dependencies.

| Task | Command |
| --- | --- |
| Download from the live site | `pnpm wallpaper run` |
| Read the newest Run | `pnpm wallpaper check` |
| Also verify local images | `pnpm wallpaper check --deep` |
| Format | `pnpm fmt` |
| Local CI | `pnpm fmt:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test` |

Use the temporary installations and stub server in the CLI tests for changes
to the pipeline. A live Run writes the configured archive. See [README](README.md)
for configuration, data locations, exit codes and recovery.

## Find the relevant rules

- Start with [CONTEXT-MAP.md](CONTEXT-MAP.md) and the relevant sections of
  [CONTEXT.md](CONTEXT.md). Consult [active decisions](docs/adr/README.md)
  for the area being changed. Retired entries are historical evidence.
- Before changing ownership or data layout, read
  [the architecture](docs/agents/architecture.md). For pipeline changes,
  consult [lessons](docs/lessons.md) on the affected mechanism.
- Before editing the README, read [its guide](docs/readme-styleguide.md).
- For a scrape or Run diagnosis use [save-images](.agents/skills/save-images/SKILL.md).
  For log writer changes read [Run log constraints](docs/agents/branch-reference.md).
- Review against [CODING_STANDARDS.md](CODING_STANDARDS.md).

## Code style

Use strict TypeScript, ESM and explicit imports. Follow the existing oxlint
and oxfmt configs. Keep CLI formatting and exit codes in interfaces, rules
in core, and filesystem and network mechanisms outside core. Compose them
in application. Preserve archived files and compatibility with older logs.

## Git and handoff

1. Update main with `git pull --ff-only` and create a topic branch before edits.
   Never commit on main or detached HEAD.
2. Use English conventional commits. Keep the branch and lint hooks enabled.
3. Run all four local CI commands before pushing. Push with upstream tracking
   and create a PR against main. Include scope, validation and residual risks.
4. Check `gh pr checks` for the current head. Pull any autofix commits before
   further edits. Report CI and wait for explicit confirmation before merging.
5. After approval use `gh pr merge --squash --delete-branch`, return to main,
   pull fast-forward only and fetch with pruning.

## What belongs in the repository

Use `gh` for [issues and specs](docs/agents/issue-tracker.md) and follow the
[triage labels](docs/agents/triage-labels.md). Keep open questions on the
relevant issue and execution results in the PR or CI. Use a temporary directory
for drafts. A routine change needs no session diary or design note.

Update the document that owns a changed rule. Add an indexed ADR for a lasting
decision with meaningful alternatives. Keep a lesson only when a failure is
easy to repeat and the reason is hard to infer from the code or tests.
