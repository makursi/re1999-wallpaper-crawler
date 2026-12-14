// ── The pipeline contract: a stage, and the Run it runs in ──────────
//
// The Run's one axis of extension is the sequence of steps it performs, so a
// step declares what it takes and what it returns and `RunService`
// (`src/application/services/run.service.ts`) links the steps in order (ADR
// 0026). Adding a validation pass is adding a stage and one link, not editing
// an entry.
//
// This module holds types only: no registry and no executor. A stage is a
// value, `{ name, run(input, context) }`, so there is no runtime lookup and no
// framework to outgrow a handful of steps.
//
// `RunContext` is what every stage of one Run shares — the things a Run reads
// from the configuration and the mechanisms the composition root built. A stage
// still takes its own stated input and returns its own stated output; the
// context is only the ground they stand on, never a channel between stages.

import type { Logger } from 'pino'

import type { DownloadFetch, DownloadSite, DownloadWrite } from '../download/download.js'
import type { GalleryStateStore } from '../gallery/gallery-state.js'
import type { RunMeta } from '../report/report.js'

/** One Run's shared ground: its identity, its site, its mechanisms and paths. */
export interface RunContext {
  /** The Run's identity and start time; the Run report and Gallery state carry them. */
  meta: RunMeta
  /** The Run's logger: the terminal stream and the synchronous JSONL Run log (ADR 0007). */
  logger: Logger
  /** The program's HTTP client, as Download calls it. */
  http: DownloadFetch
  /** The one atomic write, bound by the composition root: Download hands it the bytes. */
  writeFile: DownloadWrite
  /** The site a download speaks to: the origin and the `User-Agent`. */
  site: DownloadSite
  /** The Mirror: where Download puts the Run's files, through the injected write. */
  imagesDir: string
  /** How many downloads one batch carries. */
  batchSize: number
  /** The cross-run Gallery state, bound to its file by the composition root. */
  galleryState: GalleryStateStore
}

/**
 * One step of a Run. A stage declares its input and its output as types, so one
 * stage cannot quietly depend on another's internals. `name` is part of the
 * recorded contract (ADR 0026), not a lookup key: `RunService` links the stages
 * by value and nothing reads the name, because there is no registry.
 */
export interface Stage<I, O> {
  name: string
  run: (input: I, context: RunContext) => Promise<O>
}
