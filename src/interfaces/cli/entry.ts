// ── What both entries share: the migration notice and the failure path ──
//
// `main.ts` and `check-run.ts` own their command's printing and exit code, and
// two pieces of that glue are the same in both: the notice a start-up migration
// earns before the command speaks, and the one failure path that turns a thrown
// error into a printed refusal and exit 1. They live here so the two entries
// cannot spell them differently — the same loop and the same refusal branches
// written twice is where one entry's behaviour drifts from the other's.

import process from 'node:process'

import { DataLayoutError, RunClaimError } from '../../application/bootstrap.js'
import type { LegacyMove } from '../../application/bootstrap.js'

/**
 * Announce each directory the start-up layout step moved, through the writer the
 * entry picks: a Run prints them on the terminal, a check on stderr so the
 * verdict stays stdout's contract.
 */
export function printMigrations(
  migrated: readonly LegacyMove[],
  write: (line: string) => void,
): void {
  for (const move of migrated) write(`数据已搬迁：${move.source} → ${move.target}`)
}

/**
 * The one failure path both entries end on: a data layout this program does not
 * understand, or a data directory another Run holds, is the user-facing Chinese
 * refusal, printed exactly as it is; anything else is a crash, printed as
 * `Fatal:` with the error. Both set exit code 1 without killing the process, so
 * a caller that awaited the entry sees it finish.
 */
export function reportFailure(error: unknown): void {
  if (error instanceof DataLayoutError || error instanceof RunClaimError)
    console.error(error.message)
  else console.error('Fatal:', error)
  process.exitCode = 1
}
