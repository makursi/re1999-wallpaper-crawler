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
// hands the bytes to the mechanism, which the composition root binds.
//
// The bytes are checked before they are committed (#181): the head names one of
// the four Wallpaper formats and the tail proves the body was not cut short (the
// rules live in `image-check.ts`). A body that fails is refused with class
// `not-an-image` before the write is called, so the Mirror keeps exactly what it
// held and no file takes the Wallpaper's name — the next Run tries again.
//
// Every attempt has a deadline derived from the length the response declares
// (#179). The HTTP client's own timeouts are per-chunk idle timers: a response
// that trickles a small chunk inside every window never trips them, and because
// a batch waits for every download in it, that one response would hold the batch
// — and the Run — open before its report. One attempt spends one budget: the
// header phase, with no length known yet, is bounded by the 60 s floor, and once
// the response arrives the body timer gets what remains of
// `downloadBudgetMs(declaredLength)` counted from the attempt's start. The abort
// ends the attempt. A failed download carries its class: `timeout` when the
// deadline aborted it, `http` when the site answered with a failing status,
// `not-an-image` when the bytes failed the check, `network` when the request
// rejected, `write` when the commit's write failed.
//
// A transient failure gets exactly one more attempt (#180): a 403 (whose branch
// escalates the browser headers), a 5xx, a rejected request and the deadline's
// abort are retried once, immediately, so at most two attempts run per download.
// A 404, a 410, any other 4xx, a body that is not an image and a failed write
// are not retried: the next Run is their retry. A failed outcome after the retry
// carries `retried` whatever its class, which is what the report counts as a
// persistent failure. The worst case for one download is two budgets when the
// failure is a timeout, because each attempt has its own one-budget deadline.

import { Buffer } from 'node:buffer'
import * as fs from 'node:fs'
import * as path from 'node:path'

import type { Logger } from 'pino'

import type { ImageAsset } from '../assets/image-asset.js'
import type { DownloadFailureClass, DownloadOutcome } from '../report/report.js'
import { isPresentWallpaperFile } from '../wallpaper-url.js'
import { downloadBudgetMs, MIN_DOWNLOAD_BUDGET_MS } from './download-budget.js'
import { checkImageBytes } from './image-check.js'

// ── error carrying an HTTP status ──────────────────────────────────

export class HttpError extends Error {
  constructor(public status: number) {
    super(`HTTP ${status}`)
  }
}

/**
 * The body failed the image check: it is not one of the four Wallpaper formats,
 * or it was cut short. Its message carries the checker's reason into the report.
 */
class NotAnImageError extends Error {
  constructor(reason: string) {
    super(`not an image: ${reason}`)
  }
}

/**
 * The deadline aborted a download: the one failure an abort maps to. Its own
 * error class lets the failure shape classify it `timeout` without inspecting a
 * message, and it carries the attempt's budget (the whole one, not the remaining
 * slice).
 */
export class DownloadTimeoutError extends Error {
  constructor(public budgetMs: number) {
    super(`download timed out after ${budgetMs} ms`)
  }
}

// ── the HTTP client, injected ──────────────────────────────────────
//
// The real client is undici's `fetch`, constructed by the composition root in
// `src/infrastructure/http/`; a test passes a fake so the download contract
// (headers, the transient retry, the deadline's signal, the outcome shape) is proved
// without a socket. This module imports no HTTP library: it receives the client
// it calls. The shape is the smallest part of `fetch` this module uses.

/** The response fields a download reads. */
export interface DownloadResponse {
  status: number
  ok: boolean
  /** The headers the deadline reads `Content-Length` from. */
  headers: { get: (name: string) => string | null }
  arrayBuffer: () => Promise<ArrayBuffer>
}

/** The request a download makes: headers, a followed redirect and the deadline's signal. */
export interface DownloadRequest {
  headers: Record<string, string>
  redirect: 'follow'
  /** Aborting it ends the attempt: the header bound, then the body's remainder. */
  signal: AbortSignal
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
// (#76). The retry stays — the 403 branch escalates the browser headers, the
// CDN's header policy rather than auth — and since #180 it is a branch of the
// one retry rule rather than a mechanism of its own.

/** The headers an attempt sends: the site's two, plus the browser's on the 403 branch. */
function headersFor(site: DownloadSite, escalate: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': site.userAgent,
    Referer: site.baseOrigin,
  }
  if (escalate) {
    Object.assign(headers, {
      Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Sec-Fetch-Dest': 'image',
      'Sec-Fetch-Mode': 'no-cors',
      'Sec-Fetch-Site': 'cross-site',
    })
  }
  return headers
}

/** Which half of an attempt a failure happened in. */
type AttemptPhase = 'request' | 'commit'

/** A failed attempt before the Transient retry rule has decided anything. */
interface AttemptFailure {
  phase: AttemptPhase
  cause: unknown
}

/** One attempt's answer: the response's status, or the failure that ended it. */
type AttemptResult = { ok: true; status: number } | { ok: false; failure: AttemptFailure }

/** The one description of a failure: what it was, and whether a retry can help. */
interface FailureShape {
  class: DownloadFailureClass
  status?: number
  retryable: boolean
  escalateHeaders: boolean
}

/**
 * The one place an attempt's failure becomes a class, a status and a retry
 * decision. The retry rule and the failed outcome both read this, so a new
 * failure class is added here and nowhere else. A commit-phase failure is past
 * the connection: no second request can help, whether the write failed or the
 * image check refused the bytes.
 */
function failureShapeOf({ phase, cause }: AttemptFailure): FailureShape {
  if (phase === 'commit') {
    return cause instanceof NotAnImageError
      ? { class: 'not-an-image', retryable: false, escalateHeaders: false }
      : { class: 'write', retryable: false, escalateHeaders: false }
  }
  if (cause instanceof DownloadTimeoutError) {
    return { class: 'timeout', retryable: true, escalateHeaders: false }
  }
  if (cause instanceof HttpError) {
    return {
      class: 'http',
      status: cause.status,
      retryable: cause.status === 403 || cause.status >= 500,
      escalateHeaders: cause.status === 403,
    }
  }
  return { class: 'network', retryable: true, escalateHeaders: false }
}

/**
 * One attempt: one request and, if it answers, one commit. Each attempt has its
 * own controller and its own one-budget deadline, so the retry can never inherit
 * the first attempt's spent budget.
 */
async function attemptDownload(
  url: string,
  dest: string,
  { site, fetchImpl, writeFile }: DownloadMechanisms,
  escalateHeaders: boolean,
): Promise<AttemptResult> {
  // One controller per attempt serves both phases. The timer starts as the
  // header bound; once the response's length is known it is re-armed to what
  // remains of the attempt's one budget, measured from the attempt's start.
  // `armDeadline` replaces the timer rather than adding one, and the attempt
  // clears it in its `finally`, so no timer outlives an attempt — not even the
  // one the retry replaces.
  const startedAt = Date.now()
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let deadlineBudgetMs = MIN_DOWNLOAD_BUDGET_MS
  // A request-phase failure may be transient; a commit-phase failure never is,
  // because the bytes are already in hand.
  let phase: AttemptPhase = 'request'

  const clearDeadline = (): void => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
  }
  const armDeadline = (delayMs: number, budgetMs: number): void => {
    clearDeadline()
    deadlineBudgetMs = budgetMs
    timer = setTimeout(() => controller.abort(new DownloadTimeoutError(budgetMs)), delayMs)
  }

  try {
    // The header phase has no length to derive a budget from yet, so it is
    // bounded by the floor — and that wait is spent from the attempt's budget.
    armDeadline(MIN_DOWNLOAD_BUDGET_MS, MIN_DOWNLOAD_BUDGET_MS)
    const response = await fetchImpl(url, {
      headers: headersFor(site, escalateHeaders),
      redirect: 'follow',
      signal: controller.signal,
    })

    if (!response.ok) throw new HttpError(response.status)

    // The length is known now: the attempt has one budget, and the header wait
    // has already consumed part of it. Re-arm the timer to what remains rather
    // than giving the body a fresh budget, so one attempt never exceeds it.
    const attemptBudgetMs = downloadBudgetMs(declaredLengthOf(response))
    const remainingMs = attemptBudgetMs - (Date.now() - startedAt)
    if (remainingMs <= 0) {
      controller.abort(new DownloadTimeoutError(attemptBudgetMs))
      return { ok: false, failure: { phase, cause: new DownloadTimeoutError(attemptBudgetMs) } }
    }
    armDeadline(remainingMs, attemptBudgetMs)
    const payload = Buffer.from(await response.arrayBuffer())

    // The bytes are in hand: from here on a failure is the commit's, never the
    // connection's. A second request could not help — the next Run is this
    // failure's retry — so the phase tag keeps the rule from resending it (#180).
    phase = 'commit'

    // The body is committed only if it is an image (#181): the head names the
    // format and the tail proves it was not cut short. The refusal is a commit
    // failure like a failed write, so the retry rule does not resend it; it
    // throws before the injected write, so the Mirror keeps what it held.
    const image = checkImageBytes(payload)
    if (!image.ok) throw new NotAnImageError(image.reason)

    // The final name is the mechanism's to create: a write that fails commits
    // nothing, so the final name keeps what it held — nothing, or the empty file
    // the repair was about — and a temporary file may remain. Nothing here may
    // touch the final name.
    writeFile(dest, payload)
    return { ok: true, status: response.status }
  } catch (error) {
    // An abort during the request is the deadline running out. The client may
    // reject with an `AbortError` of its own, so the signal decides, not the
    // error's shape.
    if (phase === 'request' && controller.signal.aborted) {
      return { ok: false, failure: { phase, cause: new DownloadTimeoutError(deadlineBudgetMs) } }
    }
    return { ok: false, failure: { phase, cause: error } }
  } finally {
    clearDeadline()
  }
}

/**
 * A download that failed, and whether the Transient retry was tried. One error
 * carries the phase, the cause and the retry flag; the retry rule and the failed
 * outcome read the same `failureShapeOf` for the class and status, so there is
 * one wrapper around the failure and one taxonomy.
 */
class DownloadFailureError extends Error {
  constructor(
    readonly phase: AttemptPhase,
    readonly cause: unknown,
    readonly retried: boolean,
  ) {
    super(String(cause), { cause })
  }
}

export async function downloadFile(
  url: string,
  dest: string,
  mechanisms: DownloadMechanisms,
): Promise<{ status: number; retried: boolean }> {
  const first = await attemptDownload(url, dest, mechanisms, false)
  if (first.ok) return { status: first.status, retried: false }

  const shape = failureShapeOf(first.failure)
  // Not transient: the failed outcome carries the class and no `retried`.
  if (!shape.retryable) {
    throw new DownloadFailureError(first.failure.phase, first.failure.cause, false)
  }

  // One more attempt, immediately: the value of the retry is "this time the
  // connection held", not "the server recovered after a wait", and a Run of a
  // thousand files cannot afford to sleep. A failure of this attempt is final.
  const second = await attemptDownload(url, dest, mechanisms, shape.escalateHeaders)
  if (second.ok) return { status: second.status, retried: true }
  throw new DownloadFailureError(second.failure.phase, second.failure.cause, true)
}

/**
 * The response's declared length, or `null` when it declares none (a chunked
 * response) or something that is not a length. An unparseable or negative
 * `Content-Length` reads as "no length" rather than as a broken download, so it
 * gets the flat cap instead of a guessed budget.
 */
function declaredLengthOf(response: DownloadResponse): number | null {
  const declared = response.headers.get('content-length')
  if (declared === null) return null
  const length = Number(declared)
  return Number.isFinite(length) && length >= 0 ? length : null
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
  let retried = false
  try {
    const result = await downloadFile(absUrl, dest, { site, fetchImpl, writeFile })
    retried = result.retried
    const bytes = fs.statSync(dest).size
    // An empty file was there and the fetched bytes filled it. A successful
    // attempt always carries an image's bytes — an empty or non-image body is
    // refused before the write (#181) — so the empty-body shape `emptyFiles`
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
