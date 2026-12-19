import type { Logger } from 'pino'

import type { ImageAsset } from '../assets/image-asset.js'
import type { DownloadFailureClass } from '../report/report.js'
import { downloadBudgetMs, MIN_DOWNLOAD_BUDGET_MS } from './download-budget.js'
import { ImageWindow } from './image-check.js'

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
  body: AsyncIterable<Uint8Array> | null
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

// Storage accepts chunks under a temporary name. Only commit publishes the file.
export interface DownloadWrite {
  size: (file: string) => Promise<number | null>
  open: (file: string) => Promise<{
    append: (chunk: Uint8Array) => Promise<void>
    commit: () => Promise<void>
    discard: () => Promise<void>
  }>
}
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
export function failureShapeOf({ phase, cause }: AttemptFailure): FailureShape {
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

    if (!response.ok) {
      clearDeadline()
      controller.abort()
      throw new HttpError(response.status)
    }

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

    phase = 'commit'
    const file = await writeFile.open(dest)
    try {
      const image = new ImageWindow()
      phase = 'request'
      if (response.body) {
        for await (const chunk of response.body) {
          controller.signal.throwIfAborted()
          image.add(chunk)
          phase = 'commit'
          await file.append(chunk)
          phase = 'request'
        }
      }
      controller.signal.throwIfAborted()
      clearDeadline()
      phase = 'commit'
      const result = image.check()
      if (!result.ok) throw new NotAnImageError(result.reason)
      await file.commit()
    } finally {
      await file.discard()
    }
    return { ok: true, status: response.status }
  } catch (error) {
    // An abort during the request is the deadline running out. The client may
    // reject with an `AbortError` of its own, so the signal decides, not the
    // error's shape.
    if (phase === 'request' && controller.signal.aborted && !(error instanceof HttpError)) {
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
export class DownloadFailureError extends Error {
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
