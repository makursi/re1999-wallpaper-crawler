// ── wallpaper check: print the newest Run's verdict (#160) ──────────
//
// The `check` subcommand's entry, and glue: it starts the composition root,
// asks `VerdictService` what the newest Run log says, hands that to the
// printer, and owns the exit code (0 for `clean`/`explained`, 1 for `defect`).
// The verdict is the pure `src/core/report/run-log.ts`; the filesystem reads are
// the service's; the terminal's words are `verdict.ts`'s.
//
// `scripts/wallpaper.ts` awaits `finished` when it dispatches `check`; running
// this file directly starts the same command.

import process from 'node:process'

import { bootstrapCheck, DataLayoutError } from '../../application/bootstrap.js'
import { checkNewestRun } from '../../application/services/verdict.service.js'
import { printVerdict } from './verdict.js'

async function main(): Promise<void> {
  // The composition root reads the configuration once and brings a pre-#80
  // checkout's data into the data directory before this command reads it. The
  // verdict is stdout's contract, so migration notes go to stderr.
  const bootstrap = bootstrapCheck()
  for (const move of bootstrap.migrated) {
    console.error(`数据已搬迁：${move.source} → ${move.target}`)
  }

  const check = checkNewestRun(bootstrap)
  printVerdict(check)
  process.exitCode = check.verdict.verdict === 'defect' ? 1 : 0
}

function fail(error: unknown): void {
  // The layout refusal is the Chinese explanation this command has always
  // printed, not a crash: print it as it is, and refuse with exit 1.
  if (error instanceof DataLayoutError) {
    console.error(error.message)
    process.exitCode = 1
    return
  }
  console.error('Fatal:', error)
  process.exitCode = 1
}

/**
 * The command's completion, exported so `scripts/wallpaper.ts` can await the
 * check it started when it imported this module. Running this file directly
 * starts the same command; nowhere else imports an entry.
 */
export const finished: Promise<void> = main().catch(fail)
