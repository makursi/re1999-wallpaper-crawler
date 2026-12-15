// ── Run log: reading a Run's verdict back ───────────────────────────
//
// `src/core/report/report.ts` builds a Run report from a Run's data; this module
// reads one back. It answers the question the operator runbook asks at the end
// of a Run — was it clean? — from the Run log's own records, so the answer is
// mechanical rather than four hand-written parses and a reconciliation done in
// the agent's head.
//
// The module is pure: the filesystem stays in `src/application/services/verdict.service.ts`,
// which passes in the file check as a probe. That is what keeps the verdict
// testable without a filesystem.
//
// Two inversions the runbook insists on, encoded here:
//   - a Run log that stops before its `run_report` is a defect in the log, not
//     evidence that the Run failed;
//   - "not checked" (`null` Mirror gap, `null` Site asset check) is never folded
//     into "clean".
//
// It reads both report shapes. #161 retired the report's sediment from the
// writer — the four always-zero Discovery counters, `coverage`, the Site asset
// section and the leak check — and this reader still accepts a log written
// before that, so the history stays readable. An old log keeps the retired keys
// it wrote; a report without them reads them as the retirement means: no leak
// and no dropped Site asset, never "not checked" (only a `null` is that). The
// verdict is three-state either way, and a defect an old log carries is still a
// defect. A failure's class (#178) is likewise optional here: a log written
// before it still reads, and its status-only failure groups still parse. The
// archive keys (#186) are optional too: a log written before them still reads,
// and its verdict is the verdict it always produced.
//
// Since #187 the routine extra is narrower. A Run is `clean` when every file in
// `extraOnDisk` is also in `retiredOnDisk` — retired art on disk is the archive
// working, not a gap. It stays `explained` when the subtraction leaves an
// unknown file, the one extra that asks for a human. The unknown bucket is
// derived here, never stored in the report: `extraOnDisk` minus
// `retiredOnDisk`. An old log records no retired bucket, so every extra it
// carries is unknown and it cannot be clean; its verdict is the one it always
// had.

import { z } from 'zod'

import type { GalleryState, GalleryStats, MirrorGap } from '../gallery/gallery-state.js'
import { DOWNLOAD_FAILURE_CLASSES } from './report.js'
import type {
  DiscoveryStats,
  DownloadFailure,
  DownloadFailureClass,
  DownloadMetrics,
  RunReport,
} from './report.js'

/** The Discovery counters and `coverage` #161 retired: only an older log has them. */
export interface RetiredDiscoveryStats {
  stableRounds?: number
  totalIdleSec?: number
  domCount?: number
  thumbnailsClicked?: number
  coverage?: number | null
}

/**
 * The Run report's defect block as a log may carry it: `type: run_report`'s
 * block, plus the leak check #161 retired, which an older log still writes.
 */
export type RunDefects = RunReport['defects'] & {
  /** Absent in a report written after #161; an absent leak is "no leak". */
  discoveryLeak?: { count: number; urls: string[] }
}

/**
 * A failure entry as a Run log may carry it: the current writer's shape, with
 * the failure class optional because a log written before #178 lacks it.
 */
export type ParsedFailure = Omit<DownloadFailure, 'class'> & { class?: DownloadFailureClass }

/** The report's download block as a log may carry it, with optional failure classes. */
export type ParsedDownloadMetrics = Omit<DownloadMetrics, 'failures'> & {
  failures: ParsedFailure[]
}

/**
 * The report's Mirror block as a log may carry it: the current writer's shape,
 * with the retired buckets optional because a log written before #186 lacks
 * them. An absent retired bucket is "not recorded", never "recorded as none".
 */
export type ParsedMirrorStats = Omit<
  NonNullable<GalleryStats['mirror']>,
  'retiredOnDisk' | 'retiredMissingFromDisk'
> & {
  retiredOnDisk?: MirrorGap
  retiredMissingFromDisk?: MirrorGap
}

/** The report's Gallery block as a log may carry it, with the archive keys optional. */
export type ParsedGalleryStats = Omit<GalleryStats, 'everListed' | 'mirror'> & {
  everListed?: number | null
  mirror: ParsedMirrorStats | null
}

/**
 * A Run report as a Run log carries it: the current writer's shape plus the keys
 * an older log still has (#161). The retired keys are optional because a new
 * report does not write them; their absence reads as the retirement says — no
 * leak and no Site asset section — never as "not checked", which stays the
 * meaning of the `null`s the writer still writes.
 */
export type ParsedRunReport = Omit<
  RunReport,
  'discovery' | 'defects' | 'download' | 'failures' | 'gallery'
> & {
  discovery: DiscoveryStats & RetiredDiscoveryStats
  defects: RunDefects
  download: ParsedDownloadMetrics
  failures: ParsedFailure[]
  gallery: ParsedGalleryStats
  /** The Site asset section the writer stopped emitting in #161. */
  siteAssets?: { count: number; urls: string[] }
}

export type VerdictState = 'clean' | 'explained' | 'defect'

/**
 * One routine defect class the verdict explained — structured data, not a
 * sentence (#47). The check command's printer (`src/interfaces/cli/verdict.ts`)
 * is its one formatter; the data stays structured so each reader can own its
 * own words. The Mirror reason counts the unknown files — the extras
 * `retiredOnDisk` does not account for — and their names travel beside it in
 * `RunVerdict.unknownOnDisk` (#187).
 */
export type RunExplainedReason =
  | { kind: 'discovery-leak'; urls: string[] }
  | { kind: 'mirror-gap-extra'; count: number }

/**
 * The verdict: not a boolean, because the runbook asks the operator to judge
 * facts (numbers, defects, the state match) that a boolean would throw away.
 */
export interface RunVerdict {
  verdict: VerdictState
  /** The Run this verdict is about; `null` when no Run report was found. */
  runId: string | null
  reportPresent: boolean
  /** `null` when the Gallery state is unreadable — never confused with `false`. */
  stateMatchesReport: boolean | null
  /** Claimed new files the probe rejected (absent, zero bytes, or a hidden name). */
  missingOnDisk: string[]
  /** The Run report's defect block, verbatim, so the verdict cannot disagree with the log. */
  defects: RunDefects | null
  /** The routine defect classes that were detected, as structured reasons. */
  explained: RunExplainedReason[]
  /**
   * The unknown bucket: complete files in `extraOnDisk` that
   * `retiredOnDisk` does not account for (#187). Empty when the Mirror was not
   * checked or every extra is retired art.
   */
  unknownOnDisk: string[]
}

/**
 * Answers "is this Wallpaper file present?": the Mirror holds its name and the
 * file is non-empty, per the one presence rule (`src/core/wallpaper-url.ts`).
 * Injected so the verdict never touches the filesystem; the CLI entry supplies
 * the real one.
 */
export type FileProbe = (filename: string) => boolean

// ── the Run report record ──────────────────────────────────────────

// A Run report record and every part of it, so what comes back really is the
// record the log carried. Every field that can be `null` in the contract stays
// nullable — a `null` that silently became `0` would turn "not checked" into
// "clean". The report is written by this repo, so the check guards against a
// truncated or foreign record, not an adversary. The retired keys are optional
// because both shapes must read: a log written before #161 carries them, a
// report written after it does not.
const gapSchema = z.object({ count: z.number().int(), files: z.array(z.string()) })

const discoverySchema = z.object({
  converged: z.boolean(),
  networkCount: z.number().int(),
  combinedCount: z.number().int(),
  discoveryDurationMs: z.number(),
  // #161 retired these; an older log keeps them, a new report omits them.
  stableRounds: z.number().int().optional(),
  totalIdleSec: z.number().optional(),
  domCount: z.number().int().optional(),
  thumbnailsClicked: z.number().int().optional(),
  coverage: z.number().nullable().optional(),
})

const failureSchema = z.object({
  url: z.string(),
  status: z.number().optional(),
  reason: z.string(),
  retried: z.boolean(),
  // #178: the writer always carries it; a log written before it does not.
  class: z.enum(DOWNLOAD_FAILURE_CLASSES).optional(),
})

const failureGroupSchema = z.union([
  z.object({ status: z.string(), count: z.number().int() }),
  z.object({ class: z.enum(DOWNLOAD_FAILURE_CLASSES), count: z.number().int() }),
])

const downloadSchema = z.object({
  total: z.number().int(),
  ok: z.number().int(),
  skipped: z.number().int(),
  failed: z.number().int(),
  successRate: z.number(),
  retryRescued: z.number().int(),
  retryTotal: z.number().int(),
  rescueRate: z.number(),
  emptyFiles: z.number().int(),
  emptyFilenames: z.array(z.string()),
  persistentFailures: z.number().int(),
  totalBytes: z.number(),
  avgDownloadMs: z.number(),
  statusHistogram: z.record(z.string(), z.number().int()),
  failureGroups: z.array(failureGroupSchema),
  failures: z.array(failureSchema),
})

const galleryStatsSchema = z.object({
  officialTotal: z.number().int().nullable(),
  newSinceLastRun: z.number().int().nullable(),
  newFiles: z.array(z.string()),
  firstRun: z.boolean(),
  // #186: optional because a log written before the archive keys stays readable.
  everListed: z.number().int().nullable().optional(),
  mirror: z
    .object({
      missingFromDisk: gapSchema,
      extraOnDisk: gapSchema,
      retiredOnDisk: gapSchema.optional(),
      retiredMissingFromDisk: gapSchema.optional(),
    })
    .nullable(),
})

const defectsSchema = z.object({
  discoveryLeak: z.object({ count: z.number().int(), urls: z.array(z.string()) }).optional(),
  nonConverged: z.boolean(),
  emptyResult: z.boolean(),
  persistentFailures: z.number().int(),
  emptyFiles: z.array(z.string()),
  siteAssetFalsePositive: z
    .object({ count: z.number().int(), urls: z.array(z.string()) })
    .nullable(),
  gallerySourceUnavailable: z.boolean(),
  mirrorGap: z.object({ missing: z.number().int(), extra: z.number().int() }).nullable(),
})

// The annotation is load-bearing, not decoration: `z.ZodType<RunReport>` makes
// the compiler refuse this schema the moment the contract in `report.ts` gains a
// required field the schema does not carry — measured by adding one to
// `DiscoveryStats`, which fails right here with TS2322. Do not drop it for a
// bare `z.object`.
const reportSchema: z.ZodType<ParsedRunReport> = z
  .object({
    type: z.literal('run_report'),
    runId: z.string(),
    startedAt: z.string(),
    finishedAt: z.string(),
    durationMs: z.number(),
    discovery: discoverySchema,
    download: downloadSchema,
    gallery: galleryStatsSchema,
    // #161 retired the Site asset section; an older log still carries it.
    siteAssets: z.object({ count: z.number().int(), urls: z.array(z.string()) }).optional(),
    defects: defectsSchema,
    failures: z.array(failureSchema),
  })
  .refine(
    // Both `null`s mean "the Gallery list was unavailable, so this was not
    // checked". The invariant is the writer's: all three come from the single
    // list fetch in `main.ts`, which `unavailableGalleryStats` in
    // `gallery-state.ts` encodes. A record where only one is `null` is not one
    // this repo wrote, and accepting it would open the door to a half-checked
    // Run reading clean. The archive keys are optional, but when a record
    // carries one it must agree about being checked: `everListed` is `null`
    // exactly when the Mirror was not checked, and the two retired buckets are
    // recorded together (#186).
    ({ gallery, defects }) => {
      const checked = gallery.mirror !== null
      const retiredRecorded =
        gallery.mirror === null ||
        (gallery.mirror.retiredOnDisk === undefined) ===
          (gallery.mirror.retiredMissingFromDisk === undefined)
      return (
        checked === (defects.mirrorGap !== null) &&
        checked === (defects.siteAssetFalsePositive !== null) &&
        (gallery.everListed === undefined || checked === (gallery.everListed !== null)) &&
        retiredRecorded
      )
    },
    {
      error:
        'the Mirror gap, the Site asset check and the gallery counts disagree about being checked',
    },
  )

/** The log lines that mention a `run_report`, which the read and the check both start from. */
function runReportLines(logText: string): string[] {
  return logText.split(/\r?\n/).filter(line => line.includes('"run_report"'))
}

/**
 * The `run_report` record in a Run log's text, or `null`.
 *
 * `null` covers more than one case, so the caller must not read it as "there is
 * no report": it also means a record this command's schema refuses — an older
 * Run contract, since `logs/` holds reports from before the Mirror gap and the
 * Site asset check existed — and a log cut off mid-write. A report written
 * before #161 is *not* refused: the keys it retired are optional here, so both
 * shapes read. `runReportRecordPresent` carries the fact `null` cannot. The
 * report is one record among many and is not assumed to be the last line: a
 * line that is not parseable JSON is skipped, so a log truncated at the end
 * still yields the report that precedes it.
 */
export function parseRunReport(logText: string): ParsedRunReport | null {
  for (const line of runReportLines(logText)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    const report = reportSchema.safeParse(parsed)
    if (report.success) return report.data
  }
  return null
}

/**
 * Whether the log carries a readable `run_report` record, whatever shape it is
 * in — the fact `parseRunReport`'s `null` cannot carry on its own.
 *
 * A record this command does not recognise is still a record. Reporting it as a
 * missing report would be a false statement about the log, and the runbook reads
 * a missing report as "the Run's last step never ran", which is a different
 * finding altogether.
 */
export function runReportRecordPresent(logText: string): boolean {
  return runReportLines(logText).some(line => {
    try {
      JSON.parse(line)
      return true
    } catch {
      return false
    }
  })
}

// ── the Run log's name ─────────────────────────────────────────────

// The one pattern that decides what a Run log name is, and which Run it belongs
// to. Two prefixes are accepted and both are permanent: the writer's current
// `run-<runId>.jsonl` and the legacy `save-wallpapers-<runId>.jsonl` that every
// log already on disk carries. The old files are a historical fact, not a
// transitional state — nothing is renamed — so this is not an expiry-dated
// branch (ADR 0016).
//
// It lives here, in the pure layer, because two seams need the same answer: the
// newest-log pick (`src/core/run-log-file.ts`) and the verdict's log-to-Run
// identification (`assessRun`'s `logRunId`), plus the tests. A pattern repeated
// in the filesystem reader could drift from this one and make the pick and the
// check command's verdict disagree about which file is a Run log.
const RUN_LOG_NAME = /^(?:save-wallpapers-|run-)(.+)\.jsonl$/

/**
 * The Run a log file belongs to, from its name, or `null` when the name is not
 * a Run log. One predicate answers both halves of the question: the `runId`
 * being `null` is exactly "this is not a Run log".
 *
 * This is what lets a *missing* Run report still answer "did the Run finish?".
 * The Gallery state's `runId` is written by a Run's last step, so a state naming
 * this log's Run means the Run finished and only its report is lost, while a
 * state naming an older Run means this one never got that far.
 *
 * The pick orders by the returned `runId`, because the whole file name cannot be
 * compared across the two prefixes (see `newestRunLogName`).
 */
export function logRunIdOf(filename: string): string | null {
  return RUN_LOG_NAME.exec(filename)?.[1] ?? null
}

// ── the verdict ────────────────────────────────────────────────────

/** Every defect class the runbook does not call routine. */
function unexplainedDefects(defects: RunDefects, siteAssetUrls: readonly string[]): string[] {
  const found: string[] = []
  if (defects.nonConverged) found.push('nonConverged')
  if (defects.emptyResult) found.push('emptyResult')
  if (defects.persistentFailures > 0) found.push('persistentFailures')
  if (defects.emptyFiles.length > 0) found.push('emptyFiles')
  if (defects.siteAssetFalsePositive === null) found.push('siteAssetFalsePositive: not checked')
  else if (defects.siteAssetFalsePositive.count > 0) found.push('siteAssetFalsePositive')
  if (defects.gallerySourceUnavailable) found.push('gallerySourceUnavailable')
  // A `null` Mirror gap is "not checked", which the runbook never accepts as clean.
  if (defects.mirrorGap === null) found.push('mirrorGap: not checked')
  else if (defects.mirrorGap.missing > 0) found.push('mirrorGap: missing')
  // A leak is routine only as a whole, so a partly-accounted leak is a defect.
  if (leakedUrlsOf(defects).length > 0 && !leakAccountedFor(defects, siteAssetUrls))
    found.push('discoveryLeak')
  return found
}

/**
 * The leaked URLs a report carries. An absent leak is "no leak", not "not
 * checked": #161 stopped writing the key because a Run with no capture had
 * nothing left to leak, and only a `null` can mean "not checked".
 */
function leakedUrlsOf(defects: RunDefects): readonly string[] {
  return defects.discoveryLeak?.urls ?? []
}

/**
 * Whether the report accounts for its whole leak — the runbook's subset rule,
 * and the one judgement this command makes about a leak. `false` for an empty
 * leak, which is "no leak", not "an explained one".
 */
function leakAccountedFor(defects: RunDefects, siteAssetUrls: readonly string[]): boolean {
  const leaked = leakedUrlsOf(defects)
  return leaked.length > 0 && leaked.every(url => siteAssetUrls.includes(url))
}

/**
 * The unknown files the Mirror holds: `extraOnDisk` minus `retiredOnDisk`
 * (#187). Derived, never stored — the subtraction is the reading. An old log
 * records no retired bucket, so every extra it carries is unknown: it cannot
 * satisfy the clean condition and keeps the verdict it had.
 */
function unknownOnDiskOf(mirror: ParsedMirrorStats | null): string[] {
  if (mirror === null) return []
  const retired = new Set(mirror.retiredOnDisk?.files ?? [])
  return mirror.extraOnDisk.files.filter(file => !retired.has(file)).toSorted()
}

/**
 * The routine classes that were detected, as structured reasons. Data, not
 * prose: the check command's printer is the formatter (`#47`).
 */
function explainedDefects(
  defects: RunDefects,
  siteAssetUrls: readonly string[],
  unknownOnDisk: readonly string[],
): RunExplainedReason[] {
  const named: RunExplainedReason[] = []
  if (leakAccountedFor(defects, siteAssetUrls))
    named.push({ kind: 'discovery-leak', urls: [...leakedUrlsOf(defects)] })
  // Retired art on disk is clean, not explained; only an extra nobody can
  // account for keeps the Run explained.
  if (unknownOnDisk.length > 0)
    named.push({ kind: 'mirror-gap-extra', count: unknownOnDisk.length })
  return named
}

/**
 * The verdict for one Run. Pure: the file check arrives as the `probe`, and the
 * Run the log belongs to as `logRunId` (`logRunIdOf`, from the log's filename).
 *
 * A defect is anything the report found that the runbook does not call routine
 * — non-convergence, an empty result, persistent failures, empty files, a Site
 * asset false positive, an unavailable Gallery source, or a Mirror gap with
 * files missing — plus a claimed new file the probe rejects, plus a Gallery
 * state that does not match the report (or cannot be read). A missing report is
 * a defect in the log, stated as such rather than implied by empty output.
 *
 * With no report there is no `runId` to compare, so the Gallery state is matched
 * against `logRunId` instead — without it a lost report cannot be told from a
 * Run that never reached its last step. A report written after #161 has no leak
 * check and no Site asset section, and they read as empty: there is no capture
 * left to leak from, so absence is "nothing leaked", never "not checked".
 *
 * Since #187 the verdict also reads the archive: every extra that
 * `retiredOnDisk` accounts for is clean, and only the unknown remainder is
 * explained. A log written before the retired bucket existed carries extras it
 * cannot account for, so it is never clean and keeps its old `explained`.
 */
export function assessRun(
  report: ParsedRunReport | null,
  state: GalleryState | null,
  probe: FileProbe,
  logRunId: string | null = null,
): RunVerdict {
  if (report === null) {
    return {
      verdict: 'defect',
      runId: null,
      reportPresent: false,
      stateMatchesReport: state === null ? null : logRunId !== null && state.runId === logRunId,
      missingOnDisk: [],
      defects: null,
      explained: [],
      unknownOnDisk: [],
    }
  }

  const stateMatchesReport = state === null ? null : state.runId === report.runId
  const siteAssetUrls = report.siteAssets?.urls ?? []
  const unknownOnDisk = unknownOnDiskOf(report.gallery.mirror)
  const explained = explainedDefects(report.defects, siteAssetUrls, unknownOnDisk)
  const missingOnDisk = report.gallery.newFiles.filter(filename => !probe(filename))
  const unexplained = unexplainedDefects(report.defects, siteAssetUrls)
  const defect = stateMatchesReport !== true || missingOnDisk.length > 0 || unexplained.length > 0

  return {
    verdict: defect ? 'defect' : explained.length > 0 ? 'explained' : 'clean',
    runId: report.runId,
    reportPresent: true,
    stateMatchesReport,
    missingOnDisk,
    defects: report.defects,
    explained,
    unknownOnDisk,
  }
}
