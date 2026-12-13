// ── The Run's terminal summary ──────────────────────────────────────
//
// What the `run` command prints after the Run's report: the download numbers,
// the failures, the Mirror's size and the gallery's total against the Mirror.
// Printing is the interface layer's job (#160): the numbers come from the
// report, the size from the application service that read the Mirror, and this
// module only chooses the words and the order.

import type { Logger } from '../../application/bootstrap.js'
import type { RunReport } from '../../application/services/run.service.js'

/** The terminal's summary of one finished Run. */
export function printSummary(logger: Logger, report: RunReport, mirrorBytes: number | null): void {
  const m = report.download
  const g = report.gallery

  logger.info('========================================')
  logger.info('           DOWNLOAD SUMMARY')
  logger.info('========================================')
  logger.info(`  Wallpapers in list : ${report.discovery.combinedCount}`)
  logger.info(`  Wallpapers found   : ${m.total}`)
  logger.info(`  Successfully saved : ${m.ok}`)
  logger.info(`  Skipped (existing) : ${m.skipped}`)
  logger.info(`  Failed             : ${m.failed}`)

  if (m.failures.length > 0) {
    logger.info('  Failed URLs:')
    for (const f of m.failures) {
      logger.info(`    - ${f.url}`)
      logger.info(`      Reason: ${f.reason}`)
    }
  }

  if (mirrorBytes !== null) {
    logger.info(`  Total size on disk  : ${(mirrorBytes / 1024 / 1024).toFixed(1)} MB`)
  }

  logger.info('========================================')
  logger.info('           GALLERY TOTAL')
  logger.info('========================================')
  if (g.officialTotal === null) {
    logger.info('  Official wallpapers : unavailable (list endpoint failed)')
  } else {
    const delta =
      g.newSinceLastRun === null ? 'new: unknown (first record)' : `+${g.newSinceLastRun} new`
    logger.info(`  Official wallpapers : ${g.officialTotal}  (${delta})`)
    if (g.newFiles.length > 0) logger.info(`  New this run        : ${g.newFiles.join(', ')}`)
    if (g.mirror) {
      logger.info(`  Missing from disk   : ${g.mirror.missingFromDisk.count}`)
      logger.info(`  Not in the gallery  : ${g.mirror.extraOnDisk.count}`)
    }
  }
  logger.info('========================================')
}
