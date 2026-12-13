// ── The Run's two log sinks ────────────────────────────────────────
//
// The logging mechanism, in one construction: the terminal's pretty stream and
// the Run log's synchronous JSONL file (docs/adr/0007). The directory and the
// level are injected inputs — `loadConfig` is what reads a `.env` line, so this
// module consults the environment only as a default for a caller that has no
// configuration to hand it.

import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'

import type { Logger } from 'pino'
import pino from 'pino'
import pretty from 'pino-pretty'

export type { Logger } from 'pino'

/** The level a configuration with no `LOG_LEVEL` falls back to. */
const DEFAULT_LOG_LEVEL = 'debug'

/**
 * Build the logger a Run writes through. `logDir` is where the Run log goes and
 * is created here; `level` is the configured level, or the process's own / the
 * default when the caller has none to inject.
 */
export function createLogger(
  logDir: string,
  level: string | undefined = process.env.LOG_LEVEL ?? DEFAULT_LOG_LEVEL,
): Logger {
  fs.mkdirSync(logDir, { recursive: true })

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  // The name is neutral and carries only the Run: it must not name a command
  // that may be deleted. The readers still accept the legacy
  // `save-wallpapers-<runId>.jsonl` every old log on disk has (ADR 0016); the
  // name predicates live in `src/core/report/run-log.ts`.
  const logFile = path.join(logDir, `run-${timestamp}.jsonl`)

  // The Run log is the Run's audit trail, so it is written on this thread, not
  // by a pino transport worker: `sync: true` means every record is on disk
  // before the logging call returns. It also keeps the lower level of the two
  // sinks, and multistream writes in level order with no error isolation, so
  // the record reaches the file before a console stream that throws can eat
  // it. Raising this level above the console's would invert that, and the array
  // order below would not undo it. See docs/adr/0007.
  return pino(
    { level },
    pino.multistream([
      { level: 'debug', stream: pino.destination({ dest: logFile, sync: true }) },
      { level: 'info', stream: pretty({ colorize: true }) },
    ]),
  )
}
