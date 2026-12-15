// ── Download: the Run's assets become files in the Mirror (#158) ───
//
// Download takes the `ImageAsset`s Discovery produced. Each carries the Gallery
// id, the URL to fetch and the file name the Mirror compares, so the entry's
// identity stays with it and the file name is not recovered from a URL again.
// The bytes go to `<destDir>/<filename>` through the injected atomic write, whose
// rename is the only thing that creates the final name: a Wallpaper file
// therefore appears only once its bytes are written. That is the premise the
// content-hash skip rests on (same name, same content), and presence has one
// meaning (#172): the skip asks `isPresentWallpaperFile`, so an empty file is
// fetched again instead of being stepped over, and the batch logs one untracked
// warning naming what it repaired.
//
// This module writes no file of its own accord. It reads the Mirror twice — the
// skip's size check, and the byte count the report carries after a write — and
// hands the bytes to the mechanism, which the composition root binds. A failed
// download carries its class: `http` when the site answered with a failing
// status, `network` when the request rejected or the write failed.

import { Buffer } from 'node:buffer'
import * as fs from 'node:fs'
import * as path from 'node:path'

import type { Logger } from 'pino'

import type { ImageAsset } from '../assets/image-asset.js'
import type { DownloadFailureClass, DownloadOutcome } from '../report/report.js'
import { isPresentWallpaperFile } from '../wallpaper-url.js'

// ── error carrying an HTTP status ──────────────────────────────────

export class HttpError extends Error {
  constructor(public status: number) {
    super(`HTTP ${status}`)
  }
}

// ── the HTTP client, injected ──────────────────────────────────────
//
// The real client is undici's `fetch`, constructed by the composition root in
// `src/infrastructure/http/`; a test passes a fake so the download contract
// (headers, the 403 retry, the outcome shape) is proved without a socket. This
// module imports no HTTP library: it receives the client it calls. The shape is
// the smallest part of `fetch` this module uses.

/** The response fields a download reads. */
export interface DownloadResponse {
  status: number
  ok: boolean
  arrayBuffer: () => Promise<ArrayBuffer>
}

/** The request a download makes: headers, and a followed redirect. */
export interface DownloadRequest {
  headers: Record<string, string>
  redirect: 'follow'
}

/** The HTTP client Download calls. `undici`'s `fetch` is one. */
export type DownloadFetch = (url: string, request: DownloadRequest) => Promise<DownloadResponse>

/**
 * The site a download speaks to, injected rather than read from the
 * configuration: an origin to resolve relative Wallpaper URLs against (and to
 * name as the `Referer`) and the `User-Agent` every request carries. Nothing in
 * this module reads the configuration, so importing it never parses one.
 */
export interface DownloadSite {
  /** The site origin: relative URLs resolve against it, and it is the `Referer`. */
  baseOrigin: string
  /** The `User-Agent` header every request sends. */
  userAgent: string
}

// ── the write, injected ────────────────────────────────────────────
//
// Download never writes a file itself: the bytes it fetched go to this function,
// and the composition root binds the storage mechanism
// `src/infrastructure/storage/atomic-write.ts`. The mechanism writes a hidden
// temporary sibling and renames it onto the final name: a write that fails
// commits nothing, so the final name keeps what it held — nothing, or the empty
// file the repair was about — and the temporary file may remain. A test passes
// a fake that throws, which is how the failure path is proved without provoking
// a real disk failure.

/** The atomic write Download hands its fetched bytes to. */
export type DownloadWrite = (file: string, payload: Uint8Array) => void

// ── what one download needs ────────────────────────────────────────
//
// A download's inputs are grouped rather than positional. The HTTP client and
// the write are mechanisms, and appending both to six positional parameters
// would make a mechanism a seventh; grouping also lets the batch, the single
// asset and the HTTP request share the same site and mechanisms.

/** The outside world one HTTP request touches: the site, its client and the write. */
export interface DownloadMechanisms {
  /** The site a download speaks to: the origin and the `User-Agent`. */
  site: DownloadSite
  /** The HTTP client the request calls: the composition root built the real one. */
  fetchImpl: DownloadFetch
  /** The atomic write the fetched bytes are handed to, beside the client. */
  writeFile: DownloadWrite
}

/** What one asset's download needs: the mechanisms and the Mirror it reads. */
export interface DownloadOneInput extends DownloadMechanisms {
  /** The Mirror: the directory the asset's file name lives in. */
  destDir: string
  /**
   * Called when an attempt filled an existing 0-byte file under the asset's
   * name. A batch collects the names for its one warning; a single-asset caller
   * may leave it out.
   */
  onRepair?: (filename: string) => void
}

/** What a batch needs: the Run's assets, its batch size and logger, and the mechanisms. */
export interface DownloadBatchInput extends Omit<DownloadOneInput, 'onRepair'> {
  /** The Run's Wallpaper assets, in the order Discovery produced them. */
  assets: ImageAsset[]
  /** How many downloads run concurrently. */
  batchSize: number
  /** The Run's logger: one line per outcome, and one naming the files a batch repaired. */
  logger: Logger
}

// ── URL utilities ──────────────────────────────────────────────────

export function resolveUrl(url: string, base: string): string {
  return new URL(url, base).href
}

/**
 * The bytes under `file`, or `null` when the Mirror holds no file with that
 * name. A file whose size cannot be read is treated as absent: the Run tries
 * the download rather than trusting a file it cannot see.
 */
function bytesOnDisk(file: string): number | null {
  try {
    return fs.statSync(file).size
  } catch {
    return null
  }
}

// ── download with fetch ────────────────────────────────────────────
//
// No session: the Gallery list and the CDN both answer anonymously (ADR 0006),
// so a download carries no Cookie header and has no browser to borrow one from
// (#76). The 403 retry stays — it is the CDN's header policy, not auth.

export async function downloadFile(
  url: string,
  dest: string,
  { site, fetchImpl, writeFile }: DownloadMechanisms,
): Promise<{ status: number; retried: boolean }> {
  async function doRequest(retry: boolean): Promise<{ status: number; retried: boolean }> {
    const headers: Record<string, string> = {
      'User-Agent': site.userAgent,
      Referer: site.baseOrigin,
    }

    if (retry) {
      Object.assign(headers, {
        Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'Sec-Fetch-Dest': 'image',
        'Sec-Fetch-Mode': 'no-cors',
        'Sec-Fetch-Site': 'cross-site',
      })
    }

    const response = await fetchImpl(url, { headers, redirect: 'follow' })

    if (response.status === 403 && !retry) {
      return doRequest(true)
    }

    if (!response.ok) {
      throw new HttpError(response.status)
    }

    // The final name is the mechanism's to create: a write that fails commits
    // nothing, so the final name keeps what it held — nothing, or the empty file
    // the repair was about — and a temporary file may remain. Nothing here may
    // touch the final name.
    writeFile(dest, Buffer.from(await response.arrayBuffer()))
    return { status: response.status, retried: retry }
  }

  return doRequest(false)
}

// ── batch download ─────────────────────────────────────────────────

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

  // The content-hash skip asks the one presence rule, not whether a name is
  // taken: a 0-byte file is downloaded again instead of being stepped over.
  const held = bytesOnDisk(dest)
  if (isPresentWallpaperFile({ name: filename, bytes: held })) {
    return { kind: 'skipped', url: absUrl, filename }
  }

  const start = Date.now()
  try {
    const { status, retried } = await downloadFile(absUrl, dest, { site, fetchImpl, writeFile })
    const bytes = fs.statSync(dest).size
    // An empty file was there and the fetched bytes filled it. A server that
    // answers with an empty body again leaves it empty: that is the existing
    // `emptyFiles` defect, not a repair.
    if (held === 0 && bytes > 0) onRepair?.(filename)
    return {
      kind: 'ok',
      url: absUrl,
      filename,
      status,
      retried,
      durationMs: Date.now() - start,
      bytes,
    }
  } catch (err) {
    const status = err instanceof HttpError ? err.status : undefined
    const failureClass: DownloadFailureClass = err instanceof HttpError ? 'http' : 'network'
    return {
      kind: 'failed',
      url: absUrl,
      filename,
      reason: String(err),
      class: failureClass,
      status,
      // a failed 403 means the retry was attempted and still failed
      retried: status === 403 ? true : undefined,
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
  for (let i = 0; i < assets.length; i += batchSize) {
    const batch = assets.slice(i, i + batchSize)
    const results = await Promise.all(
      batch.map(async asset => {
        const outcome = await downloadOne(asset, {
          destDir,
          site,
          fetchImpl,
          writeFile,
          onRepair: filename => repaired.push(filename),
        })
        logOutcome(logger, outcome)
        return outcome
      }),
    )
    outcomes.push(...results)
  }
  warnRepaired(logger, repaired)
  return outcomes
}
