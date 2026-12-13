// ── RunService: one Run, composed from its stages (#160) ────────────
//
// The use case a Run's entry calls. It creates the Run's identity and the
// configuration snapshot it records, opens the Run log with `run_meta`, links
// the stages in order and returns the Run's report:
//
//   1. Discovery — ask the site's own Gallery list and turn it into the Run's
//      `ImageAsset` set (the request is the Run's Discovery, ADR 0018).
//   2. Download — parallel batches into the Mirror, with the content-hash skip
//      and the 403 retry unchanged.
//   3. Report — the Gallery state refresh, the report itself and one warning
//      per defect it found.
//
// A stage is a value, `{ name, run(input, context) }` (`src/core/pipeline/`), and
// `executeRun` is the whole composition: there is no registry and no executor,
// so adding a validation pass is adding a stage and one link. What a Run does
// does not change here — only where the orchestration lives.
//
// The Run's terminal summary is not this module's: the entry prints it
// (`src/interfaces/cli/summary.ts`), and `mirrorSizeBytes` is the one fact the
// summary needs from the filesystem, exposed here because `interfaces/` imports
// `application/` only.

import * as fs from 'node:fs'
import * as path from 'node:path'

import type { Logger } from 'pino'

import type { ImageAsset } from '../../core/assets/image-asset.js'
import type { DiscoveryResult } from '../../core/discovery/discovery.js'
import { discoverFromList } from '../../core/discovery/discovery.js'
import { downloadBatch } from '../../core/download/download.js'
import type { GalleryStats } from '../../core/gallery/gallery-state.js'
import { mergeGalleryStats, unavailableGalleryStats } from '../../core/gallery/gallery-state.js'
import type { RunContext, Stage } from '../../core/pipeline/stage.js'
import type { DownloadOutcome, RunMeta, RunReport } from '../../core/report/report.js'
import { buildRunReport, classifyOutcomes } from '../../core/report/report.js'
import { fetchGalleryList } from '../../core/source/re1999/gallery-client.js'
import type { GalleryList } from '../../core/source/re1999/gallery-schema.js'
import { isWallpaperFile } from '../../core/wallpaper-url.js'
import type { LoadedConfig, RunBootstrap } from '../bootstrap.js'

// A caller reaches the report's type through the service it calls, so an entry
// imports the application layer and nothing below it.
export type { RunReport } from '../../core/report/report.js'

// ── the Run's identity and its configuration snapshot ───────────────

/**
 * The Run's identity and the configuration snapshot it records. Every value
 * comes from the configuration the composition root read once — nothing here
 * imports a configuration module, so the snapshot cannot disagree with the
 * configuration the Run actually used.
 */
function newRunMeta(config: LoadedConfig): {
  meta: RunMeta
  snapshot: Record<string, string | number | boolean | undefined>
} {
  const startedAt = new Date().toISOString()
  const runId = startedAt.replace(/[:.]/g, '-').slice(0, 19)
  return {
    meta: { runId, startedAt, config: {} },
    snapshot: {
      BASE_ORIGIN: config.baseOrigin,
      IMAGES_DIR: config.imagesDir,
      LOG_DIR: config.logDir,
      BATCH_SIZE: config.batchSize,
      USER_AGENT: config.userAgent,
      GALLERY_LIST_URL: config.galleryListUrl,
      GALLERY_STATE_FILE: config.galleryStateFile,
    },
  }
}

// Anything reaching a catch is unknown and only has a useful String() form.
function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// ── stage 1: Discovery ──────────────────────────────────────────────

/** What Discovery says: the site's list endpoint. */
interface DiscoveryInput {
  endpoint: string
}

/** What Discovery produced: the list it read, and the Run's Wallpaper assets. */
interface DiscoveryOutput {
  /** The list the site answered, or `null` when it could not be read. */
  list: GalleryList | null
  result: DiscoveryResult
}

/**
 * Ask the site's own gallery list. It is not a check on a capture any more — it
 * is the Run's Discovery (#76): without it there is nothing to download, and the
 * report says so (`gallerySourceUnavailable`, with the Mirror gap and the Site
 * asset check left "not checked") instead of guessing at a URL set.
 */
const discoveryStage: Stage<DiscoveryInput, DiscoveryOutput> = {
  name: 'discovery',
  async run({ endpoint }, context) {
    context.logger.info('1. Asking the gallery list...')
    const startedAt = Date.now()

    let list: GalleryList | null
    try {
      list = await fetchGalleryList({ endpoint })
      context.logger.info(`   Official list: ${list.total} entries`)
    } catch (err: unknown) {
      context.logger.warn({ err: errorMessage(err) }, 'gallery list unavailable')
      list = null
    }

    const result = discoverFromList(list, Date.now() - startedAt)
    context.logger.info(`   Wallpapers to download: ${result.assets.length}`)
    return { list, result }
  },
}

// ── stage 2: Download ───────────────────────────────────────────────

/** What Download takes: the Run's Wallpaper assets. */
interface DownloadInput {
  assets: ImageAsset[]
}

/** Download every asset in the list, in the configured batches. */
const downloadStage: Stage<DownloadInput, DownloadOutcome[]> = {
  name: 'download',
  async run({ assets }, context) {
    context.logger.info('2. Downloading images...')
    fs.mkdirSync(context.imagesDir, { recursive: true })
    return downloadBatch(
      assets,
      context.imagesDir,
      context.batchSize,
      context.site,
      context.logger,
      context.http,
    )
  },
}

// ── stage 3: Report ─────────────────────────────────────────────────

/** What the report needs: the list that answered, its Discovery and the outcomes. */
interface ReportInput {
  list: GalleryList | null
  discovery: DiscoveryResult
  outcomes: DownloadOutcome[]
}

/**
 * Refresh the cross-run gallery state from the official list: what is new since
 * the previous Run, and how the mirror compares to the list. A failure to
 * persist must not cost the Run its report, so it only warns.
 */
function refreshGalleryStats(
  context: RunContext,
  at: string,
  list: GalleryList | null,
): GalleryStats {
  const previous = context.galleryState.read()
  if (list === null) return unavailableGalleryStats(previous)

  const diskFiles = fs.existsSync(context.imagesDir) ? fs.readdirSync(context.imagesDir) : []
  const { state, stats } = mergeGalleryStats(previous, { list, diskFiles }, context.meta.runId, at)
  try {
    context.galleryState.write(state)
  } catch (err: unknown) {
    context.logger.warn({ err: errorMessage(err) }, 'failed to persist gallery state')
  }
  return stats
}

/** One warning per defect the report found, after the report is the Run's record. */
function raiseDefectWarnings(logger: Logger, report: RunReport): void {
  const d = report.defects
  if (d.nonConverged) logger.warn({ defect: 'nonConverged' }, 'the gallery list did not answer')
  if (d.emptyResult)
    logger.warn({ defect: 'emptyResult' }, 'no Wallpapers to download — was the list read?')
  if (d.persistentFailures > 0)
    logger.warn(
      { defect: 'persistentFailures', count: d.persistentFailures },
      'downloads failed even after retry',
    )
  if (d.emptyFiles.length > 0)
    logger.warn(
      { defect: 'emptyFiles', files: d.emptyFiles },
      'downloaded files were empty (0 bytes)',
    )
  if (d.gallerySourceUnavailable)
    logger.warn(
      { defect: 'gallerySourceUnavailable' },
      'gallery list unavailable — total and mirror check unknown',
    )
  if (d.mirrorGap !== null && d.mirrorGap.missing > 0)
    logger.warn(
      {
        defect: 'mirrorGap',
        missing: d.mirrorGap.missing,
        files: report.gallery.mirror?.missingFromDisk.files,
      },
      'the official gallery lists Wallpapers that are not on disk',
    )
  if (d.mirrorGap !== null && d.mirrorGap.extra > 0)
    logger.warn(
      {
        defect: 'mirrorGap',
        extra: d.mirrorGap.extra,
        files: report.gallery.mirror?.extraOnDisk.files,
      },
      'files on disk that the official gallery does not list',
    )
}

/**
 * Build the Run's report. The `run_report` record is the Run's last Run event:
 * the defect warnings after it carry no `type`, so they are untracked console
 * lines, like the terminal summary the entry prints next.
 */
const reportStage: Stage<ReportInput, RunReport> = {
  name: 'report',
  async run({ list, discovery, outcomes }, context) {
    const finishedAt = new Date().toISOString()
    const metrics = classifyOutcomes(outcomes)
    const gallery = refreshGalleryStats(context, finishedAt, list)
    const report = buildRunReport(context.meta, finishedAt, {
      discovery: discovery.stats,
      metrics,
      gallery,
      ...discovery.capture,
    })

    context.logger.info(report, 'run report')
    raiseDefectWarnings(context.logger, report)
    return report
  },
}

// ── the Run service ─────────────────────────────────────────────────

/**
 * Run one Run and return its report: the composition the entry calls.
 *
 * The Run's first two records are not a stage's: `run_meta` opens the log with
 * the Run's identity and the configuration it used, and the user layer's
 * notice follows it. Neither can arrive after a stage has asked the site
 * anything, and a user who edited `data/user.env` can see in the terminal and
 * in the Run log that it was accepted (#78).
 */
export async function executeRun({
  config,
  logger,
  http,
  storage,
}: RunBootstrap): Promise<RunReport> {
  const { meta, snapshot } = newRunMeta(config)
  logger.info(
    { type: 'run_meta', runId: meta.runId, startedAt: meta.startedAt, config: snapshot },
    'run started',
  )
  if (config.notice !== null) logger.info(config.notice)

  const context: RunContext = {
    meta,
    logger,
    http,
    site: { baseOrigin: config.baseOrigin, userAgent: config.userAgent },
    imagesDir: config.imagesDir,
    batchSize: config.batchSize,
    galleryState: {
      read: () => storage.readGalleryState(config.galleryStateFile),
      write: state => storage.writeGalleryState(config.galleryStateFile, state),
    },
  }

  const { list, result } = await discoveryStage.run({ endpoint: config.galleryListUrl }, context)
  // Nothing to download is the report's finding, not a reason to create a
  // Mirror: the empty Run still records its report and still refreshes the
  // Gallery state it can.
  if (result.assets.length === 0) {
    logger.warn('No Wallpapers to download: the gallery list was not read.')
    return reportStage.run({ list, discovery: result, outcomes: [] }, context)
  }

  const outcomes = await downloadStage.run({ assets: result.assets }, context)
  return reportStage.run({ list, discovery: result, outcomes }, context)
}

/**
 * The Mirror's total size in bytes, counted with the Mirror's own name rule, or
 * `null` when there is no Mirror. It is the terminal summary's one filesystem
 * fact, and it lives here because `src/interfaces/cli/` may import
 * `application/` only: the summary formats the number, this module reads it.
 */
export function mirrorSizeBytes(imagesDir: string): number | null {
  if (!fs.existsSync(imagesDir)) return null
  return fs
    .readdirSync(imagesDir)
    .filter(isWallpaperFile)
    .reduce((bytes, name) => bytes + fs.statSync(path.join(imagesDir, name)).size, 0)
}
