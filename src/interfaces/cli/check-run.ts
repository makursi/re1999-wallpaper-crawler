import process from 'node:process'
// ── wallpaper check: print the newest Run's verdict (#160) ──────────
//
// The `check` subcommand's entry, and glue: it starts the composition root,
// asks `VerdictService` what the newest Run log says, hands that to the
// printer, and owns the exit code (0 for `clean`/`explained`, 1 for `defect`).
// The verdict is the pure `src/core/report/run-log.ts`, and the service makes
// the reads it needs; the terminal's words are `verdict.ts`'s.
//
// Importing this module has no side effect: `check()` is the command, and
// `scripts/wallpaper.ts` awaits it when it dispatches `check`.

import { bootstrapCheck } from '../../application/bootstrap.js'
import { inspectArchive } from '../../application/services/integrity.service.js'
import { checkNewestRun } from '../../application/services/verdict.service.js'
import { printMigrations, reportFailure } from './entry.js'
import { printVerdict } from './verdict.js'

/** Answer "was the newest Run clean?" and set the check command's exit code. */
export async function check(): Promise<void> {
  try {
    // The composition root reads the configuration once and brings a pre-#80
    // checkout's data into the data directory before this command reads it. The
    // verdict is stdout's contract, so migration notes go to stderr. A check
    // takes no Run claim: it writes nothing and keeps working while a Run is in
    // flight.
    const bootstrap = bootstrapCheck()
    printMigrations(bootstrap.migrated, line => console.error(line))

    const result = await checkNewestRun(bootstrap)
    printVerdict(result)
    process.exitCode = result.verdict.verdict === 'defect' ? 1 : 0
    if (process.argv.slice(3).includes('--deep')) {
      const report = await inspectArchive(bootstrap.config.imagesDir)
      process.stdout.write('Deep check: ' + JSON.stringify(report) + '\n')
      if (report.failed.length > 0) process.exitCode = 1
    }
  } catch (error) {
    reportFailure(error)
  }
}
