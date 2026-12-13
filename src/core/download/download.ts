// ── Download: the Run's assets become files in the Mirror (#158) ───
//
// Download takes the `ImageAsset`s Discovery produced. Each carries the Gallery
// id, the URL to fetch and the file name the Mirror compares, so the entry's
// identity stays with it and the file name is not recovered from a URL again.
// The bytes go to `<destDir>/<filename>`; an existing file is the content-hash
// skip (same name, same content).

import { Buffer } from 'node:buffer'
import * as fs from 'node:fs'
import * as path from 'node:path'

import type { Logger } from 'pino'

import type { ImageAsset } from '../assets/image-asset.js'
import type { DownloadOutcome } from '../report/report.js'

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

// ── URL utilities ──────────────────────────────────────────────────

export function resolveUrl(url: string, base: string): string {
  return new URL(url, base).href
}

// ── download with fetch ────────────────────────────────────────────
//
// No session: the Gallery list and the CDN both answer anonymously (ADR 0006),
// so a download carries no Cookie header and has no browser to borrow one from
// (#76). The 403 retry stays — it is the CDN's header policy, not auth.

export async function downloadFile(
  url: string,
  dest: string,
  site: DownloadSite,
  fetchImpl: DownloadFetch,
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

    const buffer = Buffer.from(await response.arrayBuffer())
    fs.writeFileSync(dest, buffer)
    return { status: response.status, retried: retry }
  }

  return doRequest(false)
}

// ── batch download ─────────────────────────────────────────────────

export async function downloadOne(
  asset: ImageAsset,
  destDir: string,
  site: DownloadSite,
  _logger: Logger,
  fetchImpl: DownloadFetch,
): Promise<DownloadOutcome> {
  const absUrl = resolveUrl(asset.url, site.baseOrigin)
  // The file name comes from the asset, which Discovery derived with
  // `wallpaperNameOf` — the name the Mirror's existence check compares. The
  // fallback covers a URL that carries no name at all, as Download's own
  // derivation used to.
  const filename = asset.filename || 'image'
  const dest = path.join(destDir, filename)

  if (fs.existsSync(dest)) {
    return { kind: 'skipped', url: absUrl, filename }
  }

  const start = Date.now()
  try {
    const { status, retried } = await downloadFile(absUrl, dest, site, fetchImpl)
    const bytes = fs.statSync(dest).size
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
    return {
      kind: 'failed',
      url: absUrl,
      filename,
      reason: String(err),
      status,
      // a failed 403 means the retry was attempted and still failed
      retried: status === 403 ? true : undefined,
      durationMs: Date.now() - start,
    }
  }
}

export async function downloadBatch(
  assets: ImageAsset[],
  destDir: string,
  batchSize: number,
  site: DownloadSite,
  logger: Logger,
  fetchImpl: DownloadFetch,
): Promise<DownloadOutcome[]> {
  const outcomes: DownloadOutcome[] = []
  for (let i = 0; i < assets.length; i += batchSize) {
    const batch = assets.slice(i, i + batchSize)
    const results = await Promise.all(
      batch.map(async asset => {
        const outcome = await downloadOne(asset, destDir, site, logger, fetchImpl)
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
                status: outcome.status,
                retried: outcome.retried,
                reason: outcome.reason,
              },
              `[FAIL] ${outcome.filename}`,
            )
            break
        }
        return outcome
      }),
    )
    outcomes.push(...results)
  }
  return outcomes
}
