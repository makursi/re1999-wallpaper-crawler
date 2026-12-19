import * as path from 'node:path'

import type { Logger } from 'pino'

import type { ImageAsset } from '../assets/image-asset.js'
import type { DownloadOutcome } from '../report/report.js'
import { isPresentWallpaperFile } from '../wallpaper-url.js'
import {
  DownloadFailureError,
  failureShapeOf,
  resolveUrl,
  downloadFile,
  type DownloadOneInput,
  type DownloadBatchInput,
} from './attempt.js'
export * from './attempt.js'
/** Download one asset: `skipped` only when a complete file is already there. */
export async function downloadOne(
  asset: ImageAsset,
  { destDir, site, fetchImpl, writeFile, onRepair }: DownloadOneInput,
): Promise<DownloadOutcome> {
  const absUrl = resolveUrl(asset.url, site.baseOrigin)
  // The file name comes from the asset, which Discovery derived with
  // `wallpaperNameOf` — the name the Mirror's existence check compares. The
  // fallback covers a URL that carries no name at all, as Download's own
  // derivation used to.
  const filename = asset.filename || 'image'
  const dest = path.join(destDir, filename)

  // The existing-file skip asks the one presence rule, not whether a name is
  // taken: a 0-byte file is downloaded again instead of being stepped over.
  const held = await writeFile.size(dest)
  if (isPresentWallpaperFile({ name: filename, bytes: held })) {
    return { kind: 'skipped', url: absUrl, filename }
  }

  const start = Date.now()
  let retried = false
  try {
    const result = await downloadFile(absUrl, dest, { site, fetchImpl, writeFile })
    retried = result.retried
    const bytes = await writeFile.size(dest)
    if (bytes === null) throw new Error('Committed file unavailable')
    // An empty file was there and the fetched bytes filled it. A successful
    // attempt always carries an image's bytes — an empty or non-image body is
    // refused before publication (#181) — so the empty-body shape `emptyFiles`
    // used to see is now a `not-an-image` failure instead.
    if (held === 0 && bytes > 0) onRepair?.(filename)
    return {
      kind: 'ok',
      url: absUrl,
      filename,
      status: result.status,
      retried: result.retried,
      durationMs: Date.now() - start,
      bytes,
    }
  } catch (err) {
    // `downloadFile` throws `DownloadFailureError` for a failed attempt; anything
    // else here failed the commit's post-write read, which no retry can help.
    const failure =
      err instanceof DownloadFailureError ? err : new DownloadFailureError('commit', err, retried)
    const shape = failureShapeOf({ phase: failure.phase, cause: failure.cause })
    return {
      kind: 'failed',
      url: absUrl,
      filename,
      reason: String(failure.cause),
      class: shape.class,
      status: shape.status,
      // `retried` keeps its meaning — a second attempt was made — and a failed
      // outcome after the retry carries it whatever its class, so the report's
      // `persistentFailures` counts a 5xx, a timeout and a rejected request too.
      retried: failure.retried || undefined,
      durationMs: Date.now() - start,
    }
  }
}

/**
 * The repair's one console line: a Run-log record with no `type`, so it is in
 * the audit trail and outside the `run_report` contract. It is emitted once per
 * batch call — one per Run — and names every file the batch filled.
 */
function warnRepaired(logger: Logger, repaired: readonly string[]): void {
  if (repaired.length === 0) return
  const names = repaired.toSorted()
  logger.warn(
    { repaired: names },
    `repaired ${names.length} empty Wallpaper file(s): ${names.join(', ')}`,
  )
}

/** One outcome's console line: debug for the routine paths, warn for a failure. */
function logOutcome(logger: Logger, outcome: DownloadOutcome): void {
  switch (outcome.kind) {
    case 'ok':
      logger.debug(
        {
          url: outcome.url,
          status: outcome.status,
          retried: outcome.retried,
          bytes: outcome.bytes,
        },
        `[OK] ${outcome.filename}`,
      )
      break
    case 'skipped':
      logger.debug({ url: outcome.url }, `[SKIP] ${outcome.filename}`)
      break
    case 'failed':
      logger.warn(
        {
          url: outcome.url,
          class: outcome.class,
          status: outcome.status,
          retried: outcome.retried,
          reason: outcome.reason,
        },
        `[FAIL] ${outcome.filename}`,
      )
      break
  }
}

export async function downloadBatch({
  assets,
  batchSize,
  logger,
  destDir,
  site,
  fetchImpl,
  writeFile,
}: DownloadBatchInput): Promise<DownloadOutcome[]> {
  const outcomes: DownloadOutcome[] = []
  const repaired: string[] = []

  let next = 0
  async function worker(): Promise<void> {
    while (next < assets.length) {
      const index = next++
      const outcome = await downloadOne(assets[index], {
        destDir,
        site,
        fetchImpl,
        writeFile,
        onRepair: filename => repaired.push(filename),
      })
      outcomes[index] = outcome
      logOutcome(logger, outcome)
    }
  }
  await Promise.all(Array.from({ length: Math.min(batchSize, assets.length) }, worker))
  warnRepaired(logger, repaired)
  return outcomes
}
