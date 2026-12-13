// ── wallpaper run: one Run, from the command line (#160) ────────────
//
// The `run` subcommand's entry, and glue: it starts the composition root, hands
// everything to `RunService`, and prints the summary the Run's report earns. The
// orchestration is the service's and the words are `summary.ts`'s; this file
// owns the process's filesystem reads and its exit code, and nothing else.
//
// `scripts/wallpaper.ts` awaits `finished` when it dispatches `run`; running
// this file directly starts the same command. The composition root reads the
// configuration once and refuses an unusable configuration or an unsupported
// data layout before anything is written.

import process from 'node:process'

import { bootstrapRun, DataLayoutError } from '../../application/bootstrap.js'
import { executeRun, mirrorSizeBytes } from '../../application/services/run.service.js'
import { printSummary } from './summary.js'

async function main(): Promise<void> {
  const bootstrap = bootstrapRun()

  // A pre-#80 checkout's data was moved into the data directory by the layout
  // step; say so before the Run's own records, as this entry always has.
  for (const move of bootstrap.migrated) {
    process.stdout.write(`数据已搬迁：${move.source} → ${move.target}\n`)
  }

  const report = await executeRun(bootstrap)
  printSummary(bootstrap.logger, report, mirrorSizeBytes(bootstrap.config.imagesDir))
}

function fail(err: unknown): void {
  // A layout this program does not understand is a user-facing explanation, not
  // a crash: print the refusal as it is, exactly as this entry printed it before
  // the composition root threw it.
  if (err instanceof DataLayoutError) {
    console.error(err.message)
    process.exit(1)
  }
  console.error('Fatal:', err)
  process.exit(1)
}

/**
 * The command's completion, exported so `scripts/wallpaper.ts` can await the Run
 * it started when it imported this module. Running this file directly starts
 * the same command; nowhere else imports an entry.
 */
export const finished: Promise<void> = main().catch(fail)
