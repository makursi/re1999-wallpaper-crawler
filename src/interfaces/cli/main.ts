// ── wallpaper run: one Run, from the command line (#160) ────────────
//
// The `run` subcommand's entry, and glue: it starts the composition root, hands
// everything to `RunService`, and prints the migration notice the data layout
// earned and the summary the Run's report earns. The orchestration is the
// service's and the words are `summary.ts`'s; this file owns the command's flow,
// its printing and the process's exit code, and nothing else.
//
// Importing this module has no side effect: `main()` is the Run, and
// `scripts/wallpaper.ts` awaits it when it dispatches `run`. The composition
// root reads the configuration once, claims the resolved data directory, and
// refuses an unusable configuration, a data directory another Run is using, or
// an unsupported data layout before anything is written. This entry releases
// that claim when the Run ends.

import process from 'node:process'

import { bootstrapRun } from '../../application/bootstrap.js'
import { executeRun } from '../../application/services/run.service.js'
import { printMigrations, reportFailure } from './entry.js'
import { printSummary } from './summary.js'

/** Run one Run and print its summary; this entry owns the process's exit code. */
export async function main(): Promise<void> {
  try {
    const bootstrap = await bootstrapRun()

    try {
      // A pre-#80 checkout's data was moved into the data directory by the layout
      // step; say so before the Run's own records, as this entry always has.
      printMigrations(bootstrap.migrated, line => process.stdout.write(`${line}\n`))

      const report = await executeRun(bootstrap)
      const mirrorBytes = await bootstrap.storage.mirrorSizeBytes(bootstrap.config.imagesDir)
      printSummary(bootstrap.logger, report, mirrorBytes)
    } finally {
      // Releasing before the process ends is the honest form; a crash or kill
      // releases the OS object just the same.
      bootstrap.claim.release()
    }
  } catch (error) {
    reportFailure(error)
  }
}
