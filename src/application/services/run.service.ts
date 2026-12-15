// ── RunService: one Run, composed from its stages (#160) ────────────
//
// The use case a Run's entry calls. It creates the Run's identity and the
// configuration snapshot it records, opens the Run log with `run_meta`, links
// the stages in order and returns the Run's report:
//
//   1. Discovery — ask the site's own Gallery list and turn it into the Run's
//      `ImageAsset` set (the request is the Run's Discovery, ADR 0018).
//   2. Download — parallel batches into the Mirror, with the content-hash skip
//      (a complete file only) and the transient retry (one more attempt for a
//      403, a 5xx, a rejected request or a timeout).
//   3. Report — the Gallery state refresh, the report itself and one warning
//      per defect it found; the extra warning speaks only for unknown files,
//      because retired art is clean (#187).
//
// A stage is a value, `{ name, run(input, context) }` (`src/core/pipeline/`), and
// `executeRun` is the whole composition: there is no registry and no executor,
// so adding a validation pass is adding a stage and one link. What a Run does
// does not change here — only where the orchestration lives.
//
// The Run's terminal summary is not this module's: the entry prints it
// (`src/interfaces/cli/summary.ts`), and the Mirror's size — its one filesystem
// fact — is the storage mechanism's, asked for by the entry after the Run.

import * as fs from 'node:fs'
import * as path from 'node:path'

import type { Logger } from 'pino'

import type { ImageAsset } from '../../core/assets/image-asset.js'
import type { DiscoveryResult } from '../../core/discovery/discovery.js'
import { discoverFromList } from '../../core/discovery/discovery.js'
import { downloadBatch } from '../../core/download/download.js'
import type { GalleryStats } from '../../core/gallery/gallery-state.js'
import {
  mergeGalleryStats,
  unavailableGalleryStats,
  unknownOnDiskOf,
} from '../../core/gallery/gallery-state.js'
import type { RunContext, Stage } from '../../core/pipeline/stage.js'
import type { DownloadOutcome, RunMeta, RunReport } from '../../core/report/report.js'
import { buildRunReport, classifyOutcomes } from '../../core/report/report.js'
import type { GalleryFetch } from '../../core/source/re1999/gallery-client.js'
import { fetchGalleryList } from '../../core/source/re1999/gallery-client.js'
import type { GalleryList } from '../../core/source/re1999/gallery-schema.js'
import type { WallpaperFileSighting } from '../../core/wallpaper-url.js'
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

/** What Discovery takes: the site's list endpoint and the program's HTTP client. */
interface DiscoveryInput {
  endpoint: string
  /** The client the composition root built; this stage chooses no implementation. */
  fetchImpl: GalleryFetch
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
 * report says so (`gallerySourceUnavailable`, with the Mirror readings and the
 * Site asset check left "not checked") instead of guessing at a URL set.
 */
const discoveryStage: Stage<DiscoveryInput, DiscoveryOutput> = {
  name: 'discovery',
  async run({ endpoint, fetchImpl }, context) {
    context.logger.info('1. Asking the gallery list...')
    const startedAt = Date.now()

    let list: GalleryList | null
    try {
      list = await fetchGalleryList({ endpoint, fetchImpl })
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
    return downloadBatch({
      assets,
      destDir: context.imagesDir,
      batchSize: context.batchSize,
      site: context.site,
      logger: context.logger,
      fetchImpl: context.http,
      writeFile: context.writeFile,
    })
  },
}

// ── stage 3: Report ─────────────────────────────────────────────────

/** What the report needs: what Discovery produced, and the download outcomes. */
interface ReportInput {
  discovery: DiscoveryOutput
  outcomes: DownloadOutcome[]
}

/**
 * Refresh the cross-run gallery state from the official list: what is new since
 * the previous Run, and how the mirror compares to the list. A failure to
 * persist must not cost the Run its report, so it only warns.
 *
 * This is the use-case side of the gallery archive comparison: it reads the
 * directory and each entry's size and hands both to the rule, which owns what
 * "present" means. An entry whose size cannot be read reads absent instead of
 * failing the report.
 */
function refreshGalleryStats(
  context: RunContext,
  at: string,
  list: GalleryList | null,
): GalleryStats {
  const previous = context.galleryState.read()
  if (list === null) return unavailableGalleryStats(previous)

  const diskFiles = readMirrorFiles(context.imagesDir)
  const { state, stats } = mergeGalleryStats(previous, { list, diskFiles }, context.meta.runId, at)
  try {
    context.galleryState.write(state)
  } catch (err: unknown) {
    context.logger.warn({ err: errorMessage(err) }, 'failed to persist gallery state')
  }
  return stats
}

/**
 * Every entry in the Mirror with its size, or none when the Mirror is not there.
 * An entry that vanishes or cannot be read between the listing and the stat
 * reads absent (`bytes: null`) instead of aborting the report: the Run log must
 * keep its `run_report`.
 */
function readMirrorFiles(imagesDir: string): WallpaperFileSighting[] {
  if (!fs.existsSync(imagesDir)) return []
  return fs.readdirSync(imagesDir).map(name => {
    try {
      return { name, bytes: fs.statSync(path.join(imagesDir, name)).size }
    } catch {
      return { name, bytes: null }
    }
  })
}

/**
 * One warning per defect the report found, after the report is the Run's record.
 * The extra warning interprets the archive the way the verdict does: it names
 * only the unknown files, and a retired-only Mirror is clean, so it is silent.
 */
function raiseDefectWarnings(logger: Logger, report: RunReport): void {
  const d = report.defects
  const unknownOnDisk = unknownOnDiskOf(report.gallery.mirror)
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
  if (unknownOnDisk.length > 0)
    logger.warn(
      {
        defect: 'mirrorGap',
        extra: unknownOnDisk.length,
        files: unknownOnDisk,
      },
      'files on disk that no recorded Gallery list has named',
    )
}

/**
 * Build the Run's report. The `run_report` record is the Run's last Run event:
 * the defect warnings after it carry no `type`, so they are untracked console
 * lines, like the terminal summary the entry prints next.
 */
const reportStage: Stage<ReportInput, RunReport> = {
  name: 'report',
  async run({ discovery, outcomes }, context) {
    const finishedAt = new Date().toISOString()
    const metrics = classifyOutcomes(outcomes)
    const gallery = refreshGalleryStats(context, finishedAt, discovery.list)
    const report = buildRunReport(context.meta, finishedAt, {
      discovery: discovery.result.stats,
      metrics,
      gallery,
      ...discovery.result.capture,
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
  writeFile,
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
    writeFile,
    site: { baseOrigin: config.baseOrigin, userAgent: config.userAgent },
    imagesDir: config.imagesDir,
    batchSize: config.batchSize,
    galleryState: {
      read: () => storage.readGalleryState(config.galleryStateFile),
      write: state => storage.writeGalleryState(config.galleryStateFile, state),
    },
  }

  const discovery = await discoveryStage.run(
    { endpoint: config.galleryListUrl, fetchImpl: http },
    context,
  )
  // Nothing to download is the report's finding, not a reason to create a
  // Mirror: the empty Run still records its report and still refreshes the
  // Gallery state it can.
  if (discovery.result.assets.length === 0) {
    logger.warn('No Wallpapers to download: the gallery list was not read.')
    return reportStage.run({ discovery, outcomes: [] }, context)
  }

  const outcomes = await downloadStage.run({ assets: discovery.result.assets }, context)
  return reportStage.run({ discovery, outcomes }, context)
}
