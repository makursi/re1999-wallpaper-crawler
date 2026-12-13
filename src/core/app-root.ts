// ── Where the application lives ─────────────────────────────────────
//
// The application root is an input, not a deduction: any code that derives
// "where am I" from its own module's depth breaks when the tree is laid out
// differently — silently, and only a Run then cannot find its configuration
// (#78).
//
// The entry points (`src/interfaces/cli/main.ts`, `src/interfaces/cli/check-run.ts`)
// resolve exactly one root with `resolveAppRoot`, and everything below them
// receives it: the configuration reads take it as a parameter.
//
// A source run (`pnpm wallpaper run`) runs at the repository root, so the entry
// point's explicit fallback — the process's working directory — is the root
// itself, with no environment variable set.
//
// `RE1999_APP_ROOT` / `RE1999_DATA_ROOT` remain the override for a caller that
// has to point somewhere else (a test does); a source run names neither. The
// root is never a module location: nothing here reads its own depth, and
// nothing else may start to.
//
// The data directory follows the same rule: `<appRoot>/data`, a child of the
// root. `RE1999_DATA_ROOT` is only the override for a caller whose data is
// elsewhere.

import * as path from 'node:path'
import process from 'node:process'

/** The environment variable a caller sets to override the application root. */
export const APP_ROOT_ENV = 'RE1999_APP_ROOT'

/** The environment variable a caller sets to override the data directory. */
export const DATA_ROOT_ENV = 'RE1999_DATA_ROOT'

/**
 * Resolve the one application root: the environment's `RE1999_APP_ROOT` when it
 * names one, otherwise the caller's explicit default.
 *
 * The fallback is a parameter rather than an implicit `process.cwd()` so the
 * entry points own the decision, and so a test can prove the environment wins
 * over a decoy working directory. An empty or whitespace-only value is silent,
 * exactly as an absent one.
 */
export function resolveAppRoot(env: NodeJS.ProcessEnv = process.env, fallback?: string): string {
  const configured = env[APP_ROOT_ENV]?.trim()
  if (configured !== undefined && configured.length > 0) return path.resolve(configured)
  return path.resolve(fallback ?? process.cwd())
}

/**
 * The data directory: `RE1999_DATA_ROOT` when the environment names one,
 * otherwise a `data` child of the application root — the default the source run
 * uses, where the repository holds both the program and its data.
 *
 * The child-by-default rule is what makes the layout predictable: the program
 * and its data sit in one place, and a Run's working directory names it (#117).
 * The override exists for a caller whose data is elsewhere — a test's.
 *
 * The user's own configuration (`data/user.env`) has lived here since #78; #80
 * puts the Mirror and the Run logs in the same place, under the arrangement
 * `src/infrastructure/storage/data-layout.ts` owns.
 */
export function dataRootOf(appRoot: string, env: NodeJS.ProcessEnv = process.env): string {
  const configured = env[DATA_ROOT_ENV]?.trim()
  if (configured !== undefined && configured.length > 0) return path.resolve(configured)
  return path.resolve(appRoot, 'data')
}
