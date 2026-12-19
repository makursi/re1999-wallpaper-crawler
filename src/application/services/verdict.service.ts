// ── VerdictService: was the newest Run clean? (#160) ────────────────
//
// The use case the check entry calls: find the newest Run log, read the Run
// report out of it, read the Gallery state and the Mirror's file probe, and ask
// the pure verdict (`src/core/report/run-log.ts`) what to make of them. The
// answer is three-state — clean, explained or defect — and never a boolean,
// because the runbook asks the operator to judge facts a boolean throws away.
//
// The filesystem reads are this service's, not the entry's — not because an entry
// may not read a file (`node:fs/promises` is a built-in, outside the layer graph) but
// because the two rules these reads state belong to `core/`: which log is newest
// (`application/run-log-file.ts`) and what the log means (`core/report/run-log.ts`).
// `interfaces/` may import `application/` only (ADR 0026), so those rules can
// reach the entry only through this service. The entry prints the result and owns
// the exit code; the verdict itself stays in the pure module, so it is testable
// without a filesystem and cannot drift from the Run log's shape.
//
// Three readings the runbook insists on, encoded below and in the pure verdict:
//   - a Run log that stops before its `run_report` is a defect in the log, not
//     evidence that the Run failed;
//   - "not checked" is never folded into "clean";
//   - a log that could not be read is not the same as one that is absent.

import * as fs from 'node:fs/promises'
import * as path from 'node:path'

import type { ParsedRunReport, RunVerdict } from '../../core/report/run-log.js'
import {
  assessRun,
  logRunIdOf,
  parseRunReport,
  runReportRecordPresent,
} from '../../core/report/run-log.js'
import type { Bootstrapped } from '../bootstrap.js'
import { createFileProbe, newestRunLogPath } from '../run-log-file.js'

// The types the entry prints, reaching it through the service it calls.
export type { ParsedRunReport, RunExplainedReason, RunVerdict } from '../../core/report/run-log.js'

/**
 * What the newest Run log gave us. Three states, because the runbook reads "no
 * Run ran" out of this line — conflating a log that could not be read with one
 * that is absent would assert something this command does not know.
 */
export type LogReading =
  | { kind: 'none' }
  | { kind: 'unreadable'; file: string }
  | { kind: 'text'; file: string; text: string }

/** Everything the check entry prints, assembled once here. */
export interface RunCheck {
  verdict: RunVerdict
  reading: LogReading
  report: ParsedRunReport | null
  /** The log carries a `run_report` line, whether or not this command can read its shape. */
  recordPresent: boolean
  stateRunId: string | null
}

/**
 * The newest Run log: its path and its text. The pick is
 * `src/application/run-log-file.ts`'s — the one function that answers "which Run is
 * newest", so the pick and the verdict cannot disagree.
 */
async function readNewestLog(dir: string): Promise<LogReading> {
  const file = await newestRunLogPath(dir)
  if (file === null) return { kind: 'none' }
  try {
    return { kind: 'text', file, text: await fs.readFile(file, 'utf8') }
  } catch {
    return { kind: 'unreadable', file }
  }
}

/**
 * Read the newest Run and answer for it: the verdict, the log it came from, the
 * report when the log carries a readable one, and the Gallery state's Run.
 *
 * The log's own name says which Run it is, which is what a *missing* report
 * still needs in order to be told from a Run that never finished.
 */
export async function checkNewestRun({ config, storage }: Bootstrapped): Promise<RunCheck> {
  const reading = await readNewestLog(config.logDir)
  const logText = reading.kind === 'text' ? reading.text : ''
  const report = parseRunReport(logText)
  const state = await storage.readGalleryState(config.galleryStateFile)
  const logRunId = reading.kind === 'text' ? logRunIdOf(path.basename(reading.file)) : null
  const verdict = assessRun(report, state, await createFileProbe(config.imagesDir), logRunId)

  return {
    verdict,
    reading,
    report,
    recordPresent: runReportRecordPresent(logText),
    stateRunId: state?.runId ?? null,
  }
}
