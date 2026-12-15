// ── The check command's verdict, in English ─────────────────────────
//
// `verdict.service.ts` answers the question and hands back structured data; this
// module is its one formatter (#47). The output is stdout's contract, one line
// each, so it can be piped and read; the verdict's own reason is data
// (`RunExplainedReason`) and the words below are this command's. The Mirror
// reading prints the archive's whole ledger — missing, extra, retired, the
// derived unknown and retired missing (#187) — so the operator does not have to
// open the log to subtract; an old log's unrecorded buckets are named as such.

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
 * English like the rest of this command's output. The Mirror reason names the
 * unknown files — the ones not accounted for by `retiredOnDisk`.
 */
function describeExplained(reason: RunExplainedReason, unknownOnDisk: readonly string[]): string {
  if (reason.kind === 'discovery-leak') return `discoveryLeak: ${reason.urls.join(', ')}`
  const names = unknownOnDisk.join(', ')
  return names.length > 0
    ? `mirrorGap: unknown ${reason.count}: ${names}`
    : `mirrorGap: unknown ${reason.count}`
}

/**
 * A reading the log may not carry: an old log omitted it, so it is "not
 * recorded"; a `null` still means "not checked", never zero.
 */
function recordedCount(value: number | null | undefined): string {
  if (value === undefined) return 'not recorded'
  return value === null ? 'unknown' : String(value)
}

/** A Mirror group an old log may not carry; absent is "not recorded", not zero. */
function recordedGroup(group: { count: number } | undefined): string {
  return group === undefined ? 'not recorded' : String(group.count)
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
    }, newFiles ${g.newFiles.length}, everListed ${recordedCount(g.everListed)}`,
  )
  line(
    `Mirror : ${
      g.mirror === null
        ? 'not checked (the Gallery list was unavailable)'
        : `missing ${g.mirror.missingFromDisk.count}, extra ${
            g.mirror.extraOnDisk.count
          }, retired ${recordedGroup(g.mirror.retiredOnDisk)}, unknown ${
            verdict.unknownOnDisk.length
          }, retired missing ${recordedGroup(g.mirror.retiredMissingFromDisk)}`
    }`,
  )
  line(
    `Download : ok ${d.ok}, skipped ${d.skipped}, failed ${d.failed}, successRate ${d.successRate}`,
  )
  line('Defects (verbatim from the Run report):')
  line(JSON.stringify(report.defects))
  if (verdict.explained.length > 0) {
    line('Explained (routine, recorded rather than failed):')
    for (const item of verdict.explained)
      line(`  - ${describeExplained(item, verdict.unknownOnDisk)}`)
  }
  line(`Claimed new files missing on disk : ${verdict.missingOnDisk.length}`)
  for (const filename of verdict.missingOnDisk) line(`  - ${filename}`)
}
