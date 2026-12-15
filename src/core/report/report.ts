// ── types ──────────────────────────────────────────────────────────

import type { GalleryStats } from '../gallery/gallery-state.js'

/**
 * The classes a failed download can report. Only `http` carries a status;
 * `network` covers a rejected request, `write` a commit whose write failed,
 * `timeout` the deadline's abort, and `not-an-image` a body the write-time check
 * refused.
 */
export const DOWNLOAD_FAILURE_CLASSES = [
  'http',
  'network',
  'timeout',
  'not-an-image',
  'write',
] as const

/** What kind of failure a download reported. */
export type DownloadFailureClass = (typeof DOWNLOAD_FAILURE_CLASSES)[number]

/** One failure entry the Run report carries: its class, and a status when it had one. */
export interface DownloadFailure {
  url: string
  status?: number
  class: DownloadFailureClass
  reason: string
  retried: boolean
}

/**
 * One group of the grouped failure view. A failure is grouped by the status it
 * had, when it had one, and by its class when it did not; a log written before
 * the class existed carries only the `status` branch, which still reads.
 */
export type DownloadFailureGroup =
  | { status: string; count: number }
  | { class: DownloadFailureClass; count: number }

export type DownloadOutcome =
  | {
      kind: 'ok'
      url: string
      filename: string
      status: number
      retried: boolean
      durationMs: number
      bytes: number
    }
  | { kind: 'skipped'; url: string; filename: string }
  | {
      kind: 'failed'
      url: string
      filename: string
      reason: string
      class: DownloadFailureClass
      status?: number
      retried?: boolean
      durationMs?: number
    }

export interface DownloadMetrics {
  total: number
  ok: number
  skipped: number
  failed: number
  successRate: number
  retryRescued: number
  retryTotal: number
  rescueRate: number
  emptyFiles: number
  emptyFilenames: string[]
  persistentFailures: number
  totalBytes: number
  avgDownloadMs: number
  statusHistogram: Record<string, number>
  failureGroups: DownloadFailureGroup[]
  failures: DownloadFailure[]
}

export interface DiscoveryStats {
  /**
   * Whether Discovery's one request completed. Since #76 Discovery is the
   * Gallery list, so this is `false` exactly when the list could not be read —
   * there is no settling loop whose rounds could leave it unconverged.
   */
  converged: boolean
  /** The URLs the one list response carried (deduplicated). */
  networkCount: number
  /** The Wallpaper set the Run downloads — the list's own entries. */
  combinedCount: number
  /** How long the list request took. */
  discoveryDurationMs: number
}

export interface RunMeta {
  runId: string
  startedAt: string
  config: Record<string, string | number | boolean | undefined>
}

export interface RunReport {
  type: 'run_report'
  runId: string
  startedAt: string
  finishedAt: string
  durationMs: number
  discovery: DiscoveryStats
  download: DownloadMetrics
  gallery: GalleryStats
  defects: {
    nonConverged: boolean
    emptyResult: boolean
    persistentFailures: number
    emptyFiles: string[]
    /**
     * `null` = not checked, because the list was unavailable. When the list was
     * read, the check is vacuously empty (`[]`): there is no dropped URL left
     * for a rule to have swallowed. The Run log reader ties this `null` to the
     * Mirror gap's, so it cannot be `null` while the Mirror was checked.
     */
    siteAssetFalsePositive: { count: number; urls: string[] } | null
    gallerySourceUnavailable: boolean
    mirrorGap: { missing: number; extra: number } | null
  }
  failures: DownloadFailure[]
}

// ── pure analysis helpers ──────────────────────────────────────────

export function classifyOutcomes(outcomes: DownloadOutcome[]): DownloadMetrics {
  const metrics: DownloadMetrics = {
    total: outcomes.length,
    ok: 0,
    skipped: 0,
    failed: 0,
    successRate: 0,
    retryRescued: 0,
    retryTotal: 0,
    rescueRate: 0,
    emptyFiles: 0,
    emptyFilenames: [],
    persistentFailures: 0,
    totalBytes: 0,
    avgDownloadMs: 0,
    statusHistogram: {},
    failureGroups: [],
    failures: [],
  }

  const okDurations: number[] = []
  const hist: Record<string, number> = {}
  const failStatusHist: Record<string, number> = {}
  const failClassHist = new Map<DownloadFailureClass, number>()

  for (const o of outcomes) {
    if (o.kind === 'skipped') {
      metrics.skipped++
      continue
    }

    if (o.retried) metrics.retryTotal++

    if (o.kind === 'ok') {
      metrics.ok++
      metrics.totalBytes += o.bytes
      okDurations.push(o.durationMs)
      if (o.bytes === 0) {
        metrics.emptyFiles++
        metrics.emptyFilenames.push(o.filename)
      }
      if (o.retried) metrics.retryRescued++
      bump(hist, String(o.status))
    } else {
      metrics.failed++
      metrics.failures.push({
        url: o.url,
        status: o.status,
        class: o.class,
        reason: o.reason,
        retried: o.retried ?? false,
      })
      if (o.retried) metrics.persistentFailures++
      if (o.status != null) {
        bump(hist, String(o.status))
        bump(failStatusHist, String(o.status))
      } else {
        failClassHist.set(o.class, (failClassHist.get(o.class) ?? 0) + 1)
      }
    }
  }

  const attempted = metrics.ok + metrics.failed
  metrics.successRate = attempted > 0 ? metrics.ok / attempted : 0
  metrics.rescueRate = metrics.retryTotal > 0 ? metrics.retryRescued / metrics.retryTotal : 0
  metrics.avgDownloadMs =
    okDurations.length > 0 ? okDurations.reduce((s, d) => s + d, 0) / okDurations.length : 0

  metrics.statusHistogram = hist
  metrics.failureGroups = [
    ...Object.entries(failStatusHist).map(([status, count]): DownloadFailureGroup => ({
      status,
      count,
    })),
    ...[...failClassHist].map(([failureClass, count]): DownloadFailureGroup => ({
      class: failureClass,
      count,
    })),
  ].toSorted(
    (a, b) => b.count - a.count || failureGroupLabel(a).localeCompare(failureGroupLabel(b)),
  )

  return metrics
}

/** The label a failure group is sorted by: its status, else its class. */
function failureGroupLabel(group: DownloadFailureGroup): string {
  return 'status' in group ? group.status : group.class
}

function bump(hist: Record<string, number>, status: string): void {
  hist[status] = (hist[status] ?? 0) + 1
}

/**
 * What one Run's Discovery produced. These travel together — from the list,
 * through the split, into the report — so they are passed as one value.
 *
 * Since #76 the audit describes an empty capture: a Run asks the Gallery list
 * and downloads it, so nothing was captured and nothing was dropped. The leak
 * and the dropped list left the report in #161 (they could not carry a value);
 * the false-positive check stays because it still can: `null` is "not checked".
 */
export interface CaptureAudit {
  /** Site assets the official list calls Wallpapers; `null` when not checked. */
  siteAssetFalsePositive: string[] | null
}

export interface RunInputs extends CaptureAudit {
  discovery: DiscoveryStats
  metrics: DownloadMetrics
  gallery: GalleryStats
}

export function buildRunReport(
  meta: RunMeta,
  finishedAt: string,
  { discovery, metrics, gallery, siteAssetFalsePositive }: RunInputs,
): RunReport {
  return {
    type: 'run_report',
    runId: meta.runId,
    startedAt: meta.startedAt,
    finishedAt,
    durationMs: Math.max(0, Date.parse(finishedAt) - Date.parse(meta.startedAt)),
    discovery,
    download: metrics,
    gallery,
    defects: {
      nonConverged: !discovery.converged,
      emptyResult: metrics.total === 0,
      persistentFailures: metrics.persistentFailures,
      emptyFiles: metrics.emptyFilenames,
      siteAssetFalsePositive:
        siteAssetFalsePositive === null
          ? null
          : { count: siteAssetFalsePositive.length, urls: siteAssetFalsePositive },
      gallerySourceUnavailable: gallery.officialTotal === null,
      mirrorGap:
        gallery.mirror === null
          ? null
          : {
              missing: gallery.mirror.missingFromDisk.count,
              extra: gallery.mirror.extraOnDisk.count,
            },
    },
    failures: metrics.failures,
  }
}
