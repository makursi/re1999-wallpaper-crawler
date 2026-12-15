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
// — and the Run — open before its report. A header budget covers the wait for
// the response, then a body budget re-armed once `Content-Length` is known
// covers the body; the abort ends the attempt. A failed download carries its
// class: `timeout` when the deadline aborted it, `http` when the site answered
// with a failing status, `not-an-image` when the bytes failed the check,
// `network` when the request rejected or the write failed.
//
// A transient failure gets exactly one more attempt (#180): a 403 (escalating
// the browser headers), a 5xx, a rejected request and the deadline's abort are
// retried once, immediately, so at most two attempts run per download. A 404, a
// 410, any other 4xx, a body that is not an image and a failed write are not
// retried: the next Run is their retry. A failed outcome after the retry carries
// `retried` whatever its class, which is what the report counts as a persistent
// failure. The worst case for one download is two budgets when the failure is a
// timeout, because each attempt has its own deadline.

import { Buffer } from 'node:buffer'
import * as fs from 'node:fs'
import * as path from 'node:path'

import type { Logger } from 'pino'

import type { ImageAsset } from '../assets/image-asset.js'
import type { DownloadFailureClass, DownloadOutcome } from '../report/report.js'
import { isPresentWallpaperFile } from '../wallpaper-url.js'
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

// ── the download's deadline (#179) ─────────────────────────────────
//
// The budget is a pure function of the length the response declares, so its
// corners are tested without waiting and only the abort itself needs the clock.
// The numbers are constants, not configuration: they describe the program's own
// download policy, not the owner's setup, and a knob would move the decision
// into every environment file and out of the Run's config snapshot.

/**
 * The slowest rate a Wallpaper download is expected to make progress at, in
 * bytes per second. The budget is the time that rate needs for the declared
 * length, so a slow but legitimate download of a large Wallpaper completes while
 * a stalled one fails: 25 KB/s is a phone-class link on a bad night.
 */
export const MIN_DOWNLOAD_RATE_BYTES_PER_SEC = 25 * 1024

/**
 * The shortest budget, for a small file: a minute covers connection setup, TLS
 * and a slow first byte, so a slow start is not mistaken for a stalled download.
 */
export const MIN_DOWNLOAD_BUDGET_MS = 60_000

/**
 * The longest budget a declared length may ask for. Ten minutes caps what one
 * slow-dripping attempt can cost, without refusing a legitimate 8 MB Wallpaper —
 * the floor rate needs about 5.5 minutes for that.
 */
export const MAX_DOWNLOAD_BUDGET_MS = 600_000

/**
 * The budget when the response declares no length (a chunked response): there is
 * no size to derive one from, so a flat five minutes stands in. It is a cap, not
 * the rule; the size-derived budget is why a large file may take longer.
 */
export const NO_LENGTH_DOWNLOAD_BUDGET_MS = 300_000

/**
 * How long a download may take, from the length its response declares:
 * `clamp(declaredLength / MIN_RATE, FLOOR, CEILING)`, and the flat cap when the
 * response declares no length. A 2 MB Wallpaper gets about 80 s and an 8 MB one
 * about 5.5 min.
 */
export function downloadBudgetMs(declaredLength: number | null): number {
  if (declaredLength === null) return NO_LENGTH_DOWNLOAD_BUDGET_MS
  const neededMs = (declaredLength / MIN_DOWNLOAD_RATE_BYTES_PER_SEC) * 1000
  return Math.min(MAX_DOWNLOAD_BUDGET_MS, Math.max(MIN_DOWNLOAD_BUDGET_MS, Math.round(neededMs)))
}

/**
 * The deadline aborted a download: the one failure an abort maps to. Its own
 * error class lets `downloadOne` classify it `timeout` without inspecting a
 * message, and it carries the budget that ran out.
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
  /** Aborting it ends the attempt: first the header budget, then the body's. */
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
// (#76). The retry stays — the 403's header escalation is the CDN's header
// policy, not auth — and since #180 it is a branch of the one retry rule rather
// than a mechanism of its own.

/** The headers an attempt sends: the site's two, plus the browser's on a 403 retry. */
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

/**
 * One attempt's failure, tagged with the phase it failed in. The retry rule reads
 * the tag, not the error's shape: a failure of the request may be transient,
 * while once the bytes are in hand a refusal — a failed write, or the image check
 * #181 adds — is permanent for this Run.
 */
class DownloadAttemptError extends Error {
  constructor(
    readonly phase: 'request' | 'commit',
    readonly cause: unknown,
  ) {
    super(String(cause))
  }
}

/**
 * One attempt: one request and, if it answers, one commit. Each attempt has its
 * own controller and its own deadline, so the retry can never inherit the first
 * attempt's spent budget.
 */
async function attemptDownload(
  url: string,
  dest: string,
  { site, fetchImpl, writeFile }: DownloadMechanisms,
  escalateHeaders: boolean,
): Promise<{ status: number }> {
  // One controller per attempt serves both phases: the header budget while
  // waiting for the response, then the body budget re-armed once the response's
  // length is known. `armDeadline` replaces the timer rather than adding one, and
  // the attempt clears it in its `finally`, so no timer outlives an attempt — not
  // even the one the retry replaces.
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let armedBudgetMs = 0
  // A request-phase failure may be transient; a commit-phase failure never is,
  // because the bytes are already in hand.
  let phase: 'request' | 'commit' = 'request'

  const clearDeadline = (): void => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
  }
  const armDeadline = (budgetMs: number): void => {
    clearDeadline()
    armedBudgetMs = budgetMs
    timer = setTimeout(() => controller.abort(new DownloadTimeoutError(budgetMs)), budgetMs)
  }

  try {
    // The header phase has no length to derive a budget from yet, so it uses the
    // no-length cap.
    armDeadline(NO_LENGTH_DOWNLOAD_BUDGET_MS)
    const response = await fetchImpl(url, {
      headers: headersFor(site, escalateHeaders),
      redirect: 'follow',
      signal: controller.signal,
    })

    if (!response.ok) throw new HttpError(response.status)

    // The length is known now: replace the header budget with the body's. This is
    // the phase a slow drip cannot survive and the one the client's per-chunk
    // idle timer never catches.
    armDeadline(downloadBudgetMs(declaredLengthOf(response)))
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
    return { status: response.status }
  } catch (error) {
    // An abort during the request is the deadline running out. The client may
    // reject with an `AbortError` of its own, so the signal decides, not the
    // error's shape.
    if (phase === 'request' && controller.signal.aborted) {
      throw new DownloadAttemptError(phase, new DownloadTimeoutError(armedBudgetMs))
    }
    throw new DownloadAttemptError(phase, error)
  } finally {
    clearDeadline()
  }
}

/** What the one retry rule decides for a failed attempt: whether, and with which headers. */
interface RetryDecision {
  retry: boolean
  /** The 403 is the only class whose retry escalates the headers. */
  escalateHeaders: boolean
}

const NO_RETRY: RetryDecision = { retry: false, escalateHeaders: false }

/**
 * The retry rule (#180): one more attempt after a transient failure, and only
 * after those. The four classes are the ones a second connection can plausibly
 * fix: a 403 (whose retry escalates the browser headers), any 5xx, a rejected
 * request and the deadline's abort. Everything else — any other 4xx, a body that
 * is not an image, a failed write — fails once, because the next Run is its retry.
 */
function retryDecisionFor(failure: DownloadAttemptError): RetryDecision {
  // Once the bytes are in hand the attempt is past the connection: a failure
  // there is not the kind a second request would fix.
  if (failure.phase === 'commit') return NO_RETRY

  const error = failure.cause
  if (error instanceof DownloadTimeoutError) return { retry: true, escalateHeaders: false }
  if (error instanceof HttpError) {
    if (error.status === 403) return { retry: true, escalateHeaders: true }
    // Any 5xx is transient: the site answered, but not with an answer.
    if (error.status >= 500) return { retry: true, escalateHeaders: false }
    return NO_RETRY
  }
  // Not a status and not the deadline: the request itself rejected, which is the
  // class the retry is for.
  return { retry: true, escalateHeaders: false }
}

/**
 * A download that failed, and whether the one retry was tried. `downloadFile`
 * owns the rule, so its caller reads `retried` rather than reconstructing it from
 * a status (#180).
 */
class DownloadError extends Error {
  constructor(
    readonly cause: unknown,
    readonly retried: boolean,
  ) {
    super(String(cause), { cause })
  }
}

/** An attempt always throws this; the wrapper is a safety net for anything else. */
function attemptErrorOf(error: unknown): DownloadAttemptError {
  return error instanceof DownloadAttemptError ? error : new DownloadAttemptError('request', error)
}

export async function downloadFile(
  url: string,
  dest: string,
  mechanisms: DownloadMechanisms,
): Promise<{ status: number; retried: boolean }> {
  try {
    const { status } = await attemptDownload(url, dest, mechanisms, false)
    return { status, retried: false }
  } catch (firstError) {
    const failure = attemptErrorOf(firstError)
    const decision = retryDecisionFor(failure)
    // Not transient, or there is nothing left to try: the failed outcome carries
    // the class and no `retried`.
    if (!decision.retry) throw new DownloadError(failure.cause, false)

    // One more attempt, immediately: the value of the retry is "this time the
    // connection held", not "the server recovered after a wait", and a Run of a
    // thousand files cannot afford to sleep. A failure of this attempt is final.
    try {
      const { status } = await attemptDownload(url, dest, mechanisms, decision.escalateHeaders)
      return { status, retried: true }
    } catch (secondError) {
      throw new DownloadError(attemptErrorOf(secondError).cause, true)
    }
  }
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
  try {
    const { status, retried } = await downloadFile(absUrl, dest, { site, fetchImpl, writeFile })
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
      status,
      retried,
      durationMs: Date.now() - start,
      bytes,
    }
  } catch (err) {
    const failure = err instanceof DownloadError ? err : new DownloadError(err, false)
    const cause = failure.cause
    const status = cause instanceof HttpError ? cause.status : undefined
    return {
      kind: 'failed',
      url: absUrl,
      filename,
      reason: String(cause),
      class: failureClassOf(cause),
      status,
      // `retried` keeps its meaning — a second attempt was made — and a failed
      // outcome after the retry carries it whatever its class, so the report's
      // `persistentFailures` counts a 5xx, a timeout and a rejected request too.
      retried: failure.retried || undefined,
      durationMs: Date.now() - start,
    }
  }
}

/**
 * The class a failed download reports. The deadline's abort and the image
 * check's refusal are their own classes — not network errors — because they say
 * "the CDN stalled" and "the CDN sent something that is not a Wallpaper" rather
 * than "the connection failed".
 */
function failureClassOf(error: unknown): DownloadFailureClass {
  if (error instanceof DownloadTimeoutError) return 'timeout'
  if (error instanceof NotAnImageError) return 'not-an-image'
  if (error instanceof HttpError) return 'http'
  return 'network'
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
