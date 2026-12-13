// ── The check command's verdict, in English ─────────────────────────
//
// `verdict.service.ts` answers the question and hands back structured data; this
// module is its one formatter (#47). The output is stdout's contract, one line
// each, so it can be piped and read; the verdict's own reason is data
// (`RunExplainedReason`) and the words below are this command's.

import process from 'node:process'

import type {
  LogReading,
  RunCheck,
  RunExplainedReason,
} from '../../application/services/verdict.service.js'

/** One line of the verdict, on stdout, so the output can be piped and read. */
function line(text: string): void {
  process.stdout.write(`${text}\n`)
}

/**
 * One explained reason, as this command prints it. The verdict carries the
 * reason as data (#47) and this is its one formatter: the terminal's own format,
 * English like the rest of this command's output.
 */
function describeExplained(reason: RunExplainedReason): string {
  return reason.kind === 'discovery-leak'
    ? `discoveryLeak: ${reason.urls.join(', ')}`
    : `mirrorGap: extra ${reason.count}`
}

function describeLog(reading: LogReading): string {
  if (reading.kind === 'none') return 'none (no Run log in the log directory)'
  if (reading.kind === 'unreadable') return `${reading.file} — could not be read`
  return reading.file
}

/** Print everything the check command reports, from the service's one reading. */
export function printVerdict({
  verdict,
  reading,
  report,
  recordPresent,
  stateRunId,
}: RunCheck): void {
  line(`Run log : ${describeLog(reading)}`)
  line(`Verdict : ${verdict.verdict}`)

  if (report === null) {
    if (reading.kind === 'none') {
      line('Run report : none — no Run log to read, so nothing was checked')
    } else if (reading.kind === 'unreadable') {
      line('Run report : unreadable — the log could not be read, so nothing was checked')
    } else if (recordPresent) {
      // The record is there; this command just cannot read its shape. Saying
      // "missing" here would be a false statement about the log.
      line('Run report : present, but not a shape this command recognises — an older Run contract?')
      line('  Not a missing report, and not proof the Run failed: read the log by hand.')
    } else {
      // The runbook's inversion: a Run log that stops before its report is a
      // defect in the log, not proof the Run failed. Say so rather than leaving
      // it to be inferred from empty output.
      line('Run report : MISSING — this is a defect in the log, not proof the Run failed')
    }
    if (verdict.stateMatchesReport === null) {
      line('Gallery state : unreadable — was the Run killed before its last step?')
    } else if (verdict.stateMatchesReport) {
      line('Gallery state : names this same Run — it finished, its report is what is lost')
    } else {
      line(`Gallery state : names another Run (${stateRunId ?? 'unknown runId'})`)
    }
    return
  }

  const g = report.gallery
  const d = report.download
  line(`Run report : present`)
  line(`Run id : ${report.runId}`)
  line(
    `Gallery state : ${
      verdict.stateMatchesReport === null
        ? 'unreadable (not checked)'
        : verdict.stateMatchesReport
          ? 'matches the report'
          : 'does NOT match the report'
    }`,
  )
  line(
    `Gallery : officialTotal ${g.officialTotal ?? 'unknown'}, newSinceLastRun ${
      g.newSinceLastRun ?? 'unknown'
    }, newFiles ${g.newFiles.length}`,
  )
  line(
    `Mirror : ${
      g.mirror === null
        ? 'not checked (the Gallery list was unavailable)'
        : `missing ${g.mirror.missingFromDisk.count}, extra ${g.mirror.extraOnDisk.count}`
    }`,
  )
  line(
    `Download : ok ${d.ok}, skipped ${d.skipped}, failed ${d.failed}, successRate ${d.successRate}`,
  )
  line('Defects (verbatim from the Run report):')
  line(JSON.stringify(report.defects))
  if (verdict.explained.length > 0) {
    line('Explained (routine, recorded rather than failed):')
    for (const item of verdict.explained) line(`  - ${describeExplained(item)}`)
  }
  line(`Claimed new files missing on disk : ${verdict.missingOnDisk.length}`)
  for (const filename of verdict.missingOnDisk) line(`  - ${filename}`)
}
