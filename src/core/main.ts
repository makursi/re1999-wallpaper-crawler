import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'

import type { LoadedConfig, Logger, Storage } from '../application/bootstrap.js'
import { bootstrapRun, DataLayoutError } from '../application/bootstrap.js'
import type { DiscoveryResult } from './discovery/discovery.js'
import { discoverFromList } from './discovery/discovery.js'
import { downloadBatch } from './download/download.js'
import type { GalleryList } from './gallery/gallery-source.js'
import { fetchGalleryList } from './gallery/gallery-source.js'
import type { GalleryStats } from './gallery/gallery-state.js'
import { mergeGalleryStats, unavailableGalleryStats } from './gallery/gallery-state.js'
import type { DownloadOutcome, RunMeta, RunReport } from './report/report.js'
import { buildRunReport, classifyOutcomes } from './report/report.js'
import { isWallpaperFile } from './wallpaper-url.js'

// ── helpers ────────────────────────────────────────────────────────

/**
 * The Run's identity and the configuration snapshot it records. Every value
 * comes from the configuration the composition root read once — nothing here
 * imports a configuration module, so the snapshot cannot disagree with the
 * configuration the Run actually used.
 */
function newRunMeta(config: LoadedConfig): {
  meta: RunMeta
  config: Record<string, string | number | boolean | undefined>
} {
  const startedAt = new Date().toISOString()
  const runId = startedAt.replace(/[:.]/g, '-').slice(0, 19)
  return {
    meta: { runId, startedAt, config: {} },
    config: {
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

/**
 * Ask the site's own gallery list. It is not a check on a capture any more — it
 * is the Run's Discovery (#76): without it there is nothing to download, and the
 * report says so (`gallerySourceUnavailable`, `coverage: null`) instead of
 * guessing at a URL set.
 */
async function loadGalleryList(logger: Logger, config: LoadedConfig): Promise<GalleryList | null> {
  try {
    const list = await fetchGalleryList({ endpoint: config.galleryListUrl })
    logger.info(`   Official list: ${list.total} entries`)
    return list
  } catch (err: unknown) {
    logger.warn({ err: errorMessage(err) }, 'gallery list unavailable')
    return null
  }
}

function printSummary(logger: Logger, report: RunReport, imagesDir: string): void {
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

  if (fs.existsSync(imagesDir)) {
    const totalSize = fs
      .readdirSync(imagesDir)
      .filter(isWallpaperFile)
      .reduce((s, f) => s + fs.statSync(path.join(imagesDir, f)).size, 0)
    const mb = (totalSize / 1024 / 1024).toFixed(1)
    logger.info(`  Total size on disk  : ${mb} MB`)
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
  const coverage = report.discovery.coverage
  logger.info(
    `  Discovery coverage  : ${
      coverage === null ? 'unknown' : `${(coverage * 100).toFixed(1)}% of the gallery list`
    }`,
  )
  logger.info('========================================')
}

/**
 * Refresh the cross-run gallery state from the official list: what is new since
 * the previous Run, and how the mirror compares to the list. A failure to
 * persist must not cost the Run its report, so it only warns.
 */
function updateGalleryStats(
  logger: Logger,
  storage: Storage,
  config: LoadedConfig,
  meta: RunMeta,
  at: string,
  list: GalleryList | null,
): GalleryStats {
  const previous = storage.readGalleryState(config.galleryStateFile)
  if (list === null) return unavailableGalleryStats(previous)

  const diskFiles = fs.existsSync(config.imagesDir) ? fs.readdirSync(config.imagesDir) : []
  const { state, stats } = mergeGalleryStats(previous, { list, diskFiles }, meta.runId, at)
  try {
    storage.writeGalleryState(config.galleryStateFile, state)
  } catch (err: unknown) {
    logger.warn({ err: errorMessage(err) }, 'failed to persist gallery state')
  }
  return stats
}

function finishRun(
  logger: Logger,
  storage: Storage,
  config: LoadedConfig,
  meta: RunMeta,
  discovery: DiscoveryResult,
  outcomes: DownloadOutcome[],
  galleryList: GalleryList | null,
): RunReport {
  const finishedAt = new Date().toISOString()
  const metrics = classifyOutcomes(outcomes)
  const gallery = updateGalleryStats(logger, storage, config, meta, finishedAt, galleryList)
  const report = buildRunReport(meta, finishedAt, {
    discovery: discovery.stats,
    metrics,
    gallery,
    ...discovery.capture,
  })

  logger.info(report, 'run report')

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
        files: gallery.mirror?.missingFromDisk.files,
      },
      'the official gallery lists Wallpapers that are not on disk',
    )
  if (d.mirrorGap !== null && d.mirrorGap.extra > 0)
    logger.warn(
      { defect: 'mirrorGap', extra: d.mirrorGap.extra, files: gallery.mirror?.extraOnDisk.files },
      'files on disk that the official gallery does not list',
    )

  return report
}

// ── main ────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  // The composition root: the configuration is read once, the data directory is
  // refused if this program does not understand its layout, and everything below
  // is handed down. Both refusals arrive before this Run can write anything.
  const { config, logger, http, storage, migrated } = bootstrapRun()

  // A pre-#80 checkout's data was moved into the data directory by the layout
  // step; say so before the Run's own records, as this entry always has.
  for (const move of migrated) {
    process.stdout.write(`数据已搬迁：${move.source} → ${move.target}\n`)
  }

  const { meta, config: configSnapshot } = newRunMeta(config)
  logger.info(
    { type: 'run_meta', runId: meta.runId, startedAt: meta.startedAt, config: configSnapshot },
    'run started',
  )
  // The user layer's one line, after `run_meta` and before the Run's first
  // event: a user who edited `data/user.env` can see in the terminal and in the
  // Run log that it was accepted, and which keys it contributed (#78). It must
  // not precede `run_meta` — that record opens the log, and the Orphaned Run
  // reader takes the first line as the Run's identity.
  if (config.notice !== null) logger.info(config.notice)

  // 1. Discovery. One unauthenticated request carries the whole gallery, so
  // every Run starts from the same complete URL set the site lists (#76).
  logger.info('1. Asking the gallery list...')
  const discoveryStartedAt = Date.now()
  const galleryList = await loadGalleryList(logger, config)
  const discovery = discoverFromList(galleryList, Date.now() - discoveryStartedAt)
  logger.info(`   Wallpapers to download: ${discovery.urls.length}`)

  if (discovery.urls.length === 0) {
    logger.warn('No Wallpapers to download: the gallery list was not read.')
    printSummary(
      logger,
      finishRun(logger, storage, config, meta, discovery, [], galleryList),
      config.imagesDir,
    )
    return
  }

  // 2. Download every URL in the list.
  logger.info('2. Downloading images...')
  fs.mkdirSync(config.imagesDir, { recursive: true })

  const outcomes = await downloadBatch(
    discovery.urls,
    config.imagesDir,
    config.batchSize,
    { baseOrigin: config.baseOrigin, userAgent: config.userAgent },
    logger,
    http,
  )

  // 3. Summarize, report and print.
  printSummary(
    logger,
    finishRun(logger, storage, config, meta, discovery, outcomes, galleryList),
    config.imagesDir,
  )
}

main().catch(err => {
  // A layout this program does not understand is a user-facing explanation, not
  // a crash: print the refusal as it is, exactly as this entry printed it before
  // the composition root threw it.
  if (err instanceof DataLayoutError) {
    console.error(err.message)
    process.exit(1)
  }
  console.error('Fatal:', err)
  process.exit(1)
})
