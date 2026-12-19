// ── Download's contract, without a browser or a session (#76) ──────
//
// Download used to reuse the Browser session's cookies. The Gallery list and the
// CDN both answer anonymously (ADR 0006), so the cookie path is gone and what
// remains is the contract these tests pin: UA + Referer, one transient retry
// (#180) and the outcome shape `classifyOutcomes` reads. The retry is one rule
// with a per-class header policy: a 403, a 5xx, a rejected request and a timeout
// each get one more attempt immediately — at most two attempts per download —
// and only the 403 escalates to the full browser headers. A 404, a 410, a body
// that is not an image and a failed write are not retried: the next Run is their
// retry. The input is an `ImageAsset` (#158): Download hands the bytes to the
// atomic write under the asset's own `filename`, so the Gallery id never decides
// a path and the Mirror skip never keys on it.
//
// Everything is injected — a fake fetch, the real atomic write and a temporary
// directory — so no test reaches the network or the repository's Mirror. The
// write is a plain injected function, so the failure path is a fake that throws
// rather than a provoked disk failure.
//
// The deadline (#179) is proved through the same seam: the budget's numbers are
// direct cases in `download-budget.test.ts`, and the wiring is proved here by
// aborting the signal the injected client received — under Vitest's fake timers
// for `setTimeout` and the clock, so no test waits out a real minute. One
// attempt spends one budget: the header wait is counted against it, and the body
// timer receives only what remains.
//
// The image check (#181) is proved through the same exported seams: a 200 whose
// bytes are not one of the four Wallpaper formats is refused with class
// `not-an-image` and the injected write is never called; the tolerance windows
// at their exact edges are also direct cases in `image-check.test.ts`.

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { pino } from 'pino'
import type { Logger } from 'pino'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ImageAsset } from '../../../../src/core/assets/image-asset.js'
import {
  downloadBudgetMs,
  MIN_DOWNLOAD_BUDGET_MS,
} from '../../../../src/core/download/download-budget.js'
import type {
  DownloadFetch,
  DownloadMechanisms,
  DownloadSite,
  DownloadWrite,
} from '../../../../src/core/download/download.js'
import { downloadBatch, downloadFile, downloadOne } from '../../../../src/core/download/download.js'
import { writeFileAtomically } from '../../../../src/infrastructure/storage/atomic-write.js'

const CDN = 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE'

// The two site inputs a Run passes. Nothing here reads the configuration, so
// this file imports the download layer without a usable `.env`.
const SITE: DownloadSite = {
  baseOrigin: 'https://re.bluepoch.com',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) test-agent',
}

/** What Discovery hands Download: the Gallery's id, the URL and the file name. */
const ASSET: ImageAsset = {
  id: 1001,
  url: `${CDN}/20260907/1012.jpg`,
  filename: '1012.jpg',
}

// ── the image check's fixtures (#181) ──────────────────────────────
//
// Every successful response in this file serves one of these, because a
// download is now committed only if its bytes are an image. They are built
// around the check's real rules rather than with an encoder: the head names the
// format, the body between the head and the end marker is arbitrary (the check
// does not decode), and the trailing bytes are the parameter that walks the end
// marker through the tolerance window.

/** A JPEG as far as the check reads: SOI, APP0, a body and the end-of-image marker. */
function jpeg(trailing = 0): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.from('jpeg-body'),
    Buffer.from([0xff, 0xd9]),
    Buffer.alloc(trailing, 0x20),
  ])
}

/** A PNG as far as the check reads: the signature, a body and the `IEND` chunk. */
function png(trailing = 0): Buffer {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('png-body'),
    Buffer.from('IEND'),
    Buffer.alloc(trailing, 0x20),
  ])
}

/** A GIF as far as the check reads: the header, a body and the `0x3B` trailer. */
function gif(trailing = 0): Buffer {
  return Buffer.concat([
    Buffer.from('GIF89a'),
    Buffer.from('gif-body'),
    Buffer.from([0x3b]),
    Buffer.alloc(trailing, 0x20),
  ])
}

/**
 * A WebP as far as the check reads: `RIFF`, its declared length, `WEBP` and a
 * body. The declared length counts everything after the eight-byte RIFF header,
 * so the default — `WEBP` plus the body — is the file's own length minus eight.
 */
function webp(payloadLength = 8, declaredLength = payloadLength + 4): Buffer {
  const header = Buffer.alloc(12)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(declaredLength, 4)
  header.write('WEBP', 8, 'ascii')
  return Buffer.concat([header, Buffer.alloc(payloadLength, 0x20)])
}

/** The smallest JPEG fixture: every healthy response in this file serves it. */
const JPEG_BODY = jpeg()

/** A 200 body that is not an image: the error page or interstitial a CDN can send. */
const HTML_BODY = Buffer.from('<!doctype html><html><body>the CDN sent an error page</body></html>')

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'download-'))
  roots.push(root)
  return root
}

interface Call {
  url: string
  headers: Record<string, string>
}

/** A fake fetch that records what it was asked for and answers from a script. */
function scripted(...statuses: number[]): { fetchImpl: DownloadFetch; calls: Call[] } {
  const calls: Call[] = []
  let round = 0
  const fetchImpl: DownloadFetch = async (url, init) => {
    calls.push({ url, headers: init.headers })
    const status = statuses[Math.min(round++, statuses.length - 1)]
    return new Response(JPEG_BODY, { status })
  }
  return { fetchImpl, calls }
}

/** A fake fetch that answers every request with `body` at a 200. */
function serving(body: Uint8Array): DownloadFetch {
  return async () => new Response(body, { status: 200 })
}

/**
 * The mechanisms every download in these tests runs on: the injected site and
 * client, and the real atomic write on a temporary directory.
 */
function mechanisms(fetchImpl: DownloadFetch): DownloadMechanisms {
  return { site: SITE, fetchImpl, writeFile: testStore(writeFileAtomically) }
}

/**
 * A real pino logger whose JSONL records are captured instead of printed, so a
 * test can assert on the warning a repair writes without a Run log on disk.
 */
function capturingLogger(): { logger: Logger; records: Record<string, unknown>[] } {
  const records: Record<string, unknown>[] = []
  const logger = pino(
    { level: 'warn' },
    {
      write(line: string) {
        records.push(JSON.parse(line))
      },
    },
  )
  return { logger, records }
}

/**
 * Run `body` under a fake clock: `setTimeout`/`clearTimeout` so the deadline is
 * advanced instead of waited on, and `Date` so `durationMs` reads the advance
 * rather than a real-millisecond zero. Everything else — the response, the
 * logger, the filesystem — stays real.
 */
async function underFakeClock(body: () => Promise<void>): Promise<void> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    await body()
  } finally {
    vi.useRealTimers()
  }
}

/**
 * A fetch whose response never arrives for a URL ending in `stalledEnding`, and
 * which answers with bytes for every other URL: one stalled download inside an
 * otherwise healthy batch.
 */
function oneStalled(stalledEnding: string): DownloadFetch {
  return (url, request) =>
    url.endsWith(stalledEnding)
      ? new Promise((_resolve, reject) => {
          request.signal.addEventListener('abort', () => reject(request.signal.reason))
        })
      : Promise.resolve(new Response(JPEG_BODY, { status: 200 }))
}

describe('downloadFile', () => {
  it('sends the UA and Referer and no Cookie header, and writes the bytes', async () => {
    const dest = path.join(scratch(), 'a.jpg')
    const { fetchImpl, calls } = scripted(200)

    const result = await downloadFile(`${CDN}/20260907/1012.jpg`, dest, mechanisms(fetchImpl))

    expect(result).toEqual({ status: 200, retried: false })
    expect(fs.readFileSync(dest)).toEqual(JPEG_BODY)
    expect(calls[0].url).toBe(`${CDN}/20260907/1012.jpg`)
    // Both headers are the injected inputs, verbatim: the layer reads no
    // ambient configuration to fill them in.
    expect(calls[0].headers['User-Agent']).toBe(SITE.userAgent)
    expect(calls[0].headers.Referer).toBe(SITE.baseOrigin)
    // #76: the session is gone, so a download carries nothing a browser would.
    expect(calls[0].headers).not.toHaveProperty('Cookie')
  })

  it('retries a 403 once with the full browser headers and no Cookie', async () => {
    const dest = path.join(scratch(), 'a.jpg')
    const { fetchImpl, calls } = scripted(403, 200)

    const result = await downloadFile(`${CDN}/20260907/1012.jpg`, dest, mechanisms(fetchImpl))

    expect(result).toEqual({ status: 200, retried: true })
    expect(calls).toHaveLength(2)
    // The retry escalates the browser-ish headers the CDN rejects minimal
    // requests for; it does not re-add a session that no longer exists.
    expect(calls[1].headers).toMatchObject({
      'Sec-Fetch-Dest': 'image',
      'Sec-Fetch-Mode': 'no-cors',
      'Sec-Fetch-Site': 'cross-site',
    })
    expect(calls[1].headers.Accept).toContain('image/avif')
    expect(calls[1].headers).not.toHaveProperty('Cookie')
    expect(fs.readFileSync(dest)).toEqual(JPEG_BODY)
  })

  it('retries a 5xx once and resends the first attempt’s headers', async () => {
    await underFakeClock(async () => {
      const dest = path.join(scratch(), 'a.jpg')
      const { fetchImpl, calls } = scripted(503, 200)

      const result = await downloadFile(`${CDN}/20260907/1012.jpg`, dest, mechanisms(fetchImpl))

      expect(result).toEqual({ status: 200, retried: true })
      expect(calls).toHaveLength(2)
      // Only the 403 branch escalates the headers; every other transient class
      // resends the headers the first attempt sent.
      expect(calls[1].headers).toEqual(calls[0].headers)
      expect(fs.readFileSync(dest)).toEqual(JPEG_BODY)
      // No delay between the attempts: the download finished without the fake
      // clock being advanced, and left no timer behind.
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  it.each([500, 501, 502, 503, 504, 599])(
    'treats a %i as transient and gives it one more attempt',
    async status => {
      const dest = path.join(scratch(), 'a.jpg')
      const { fetchImpl, calls } = scripted(status, 200)

      const result = await downloadFile(`${CDN}/20260907/1012.jpg`, dest, mechanisms(fetchImpl))

      expect(result).toEqual({ status: 200, retried: true })
      expect(calls).toHaveLength(2)
    },
  )

  it.each([404, 410])(
    'does not retry a permanent status %i, and leaves no file behind',
    async status => {
      const dest = path.join(scratch(), 'a.jpg')
      const { fetchImpl, calls } = scripted(status)

      await expect(
        downloadFile(`${CDN}/20260907/1012.jpg`, dest, mechanisms(fetchImpl)),
      ).rejects.toThrow(`HTTP ${status}`)
      expect(calls).toHaveLength(1)
      expect(fs.existsSync(dest)).toBe(false)
    },
  )
})

describe('the download deadline (#179)', () => {
  it('sends an AbortSignal with the request', async () => {
    const dest = path.join(scratch(), 'a.jpg')
    const signals: AbortSignal[] = []
    const fetchImpl: DownloadFetch = async (_url, request) => {
      signals.push(request.signal)
      return new Response(JPEG_BODY, { status: 200 })
    }

    const result = await downloadFile(`${CDN}/20260907/1012.jpg`, dest, mechanisms(fetchImpl))

    expect(result).toEqual({ status: 200, retried: false })
    expect(signals).toHaveLength(1)
    expect(signals[0]).toBeInstanceOf(AbortSignal)
    // The bytes arrived inside the budget, so the signal was never aborted.
    expect(signals[0].aborted).toBe(false)
  })

  it('leaves no timer armed once a download finishes', async () => {
    await underFakeClock(async () => {
      const dest = path.join(scratch(), 'a.jpg')

      await downloadFile(
        `${CDN}/20260907/1012.jpg`,
        dest,
        mechanisms(async () => new Response(JPEG_BODY, { status: 200 })),
      )

      // The header timer was replaced by the body timer, which was cleared when
      // the write finished: nothing is left to fire after the download.
      expect(vi.getTimerCount()).toBe(0)
      expect(fs.readFileSync(dest)).toEqual(JPEG_BODY)
    })
  })

  it('fails a request that never answers with class timeout and leaves no file', async () => {
    await underFakeClock(async () => {
      const dir = scratch()
      const signals: AbortSignal[] = []
      // The response never arrives: there is no declared length yet, so the
      // header phase is bounded by the one-minute floor. The timeout is
      // transient, so the attempt is retried once with its own budget.
      const fetchImpl: DownloadFetch = (_url, request) =>
        new Promise((_resolve, reject) => {
          signals.push(request.signal)
          request.signal.addEventListener('abort', () => reject(request.signal.reason))
        })

      const download = downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })
      await vi.advanceTimersByTimeAsync(MIN_DOWNLOAD_BUDGET_MS)
      // The first attempt aborted at the floor and the retry is already in
      // flight on its own fresh one-minute budget.
      expect(signals).toHaveLength(2)
      expect(signals[0].aborted).toBe(true)
      expect(signals[1].aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(MIN_DOWNLOAD_BUDGET_MS)
      const outcome = await download

      expect(outcome).toMatchObject({
        kind: 'failed',
        filename: '1012.jpg',
        class: 'timeout',
        // Two attempts, each with its own one-minute floor: the stalled header
        // costs two budgets, not two flat caps.
        durationMs: 2 * MIN_DOWNLOAD_BUDGET_MS,
        retried: true,
      })
      expect(outcome).toHaveProperty('status', undefined)
      expect(signals).toHaveLength(2)
      expect(signals.every(signal => signal.aborted)).toBe(true)
      // A timeout is not a failed write: no file takes the Wallpaper's name.
      expect(fs.readdirSync(dir)).toEqual([])
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  it('re-arms the body timer to what remains of the attempt’s budget', async () => {
    await underFakeClock(async () => {
      const dir = scratch()
      const declared = 2 * 1024 * 1024
      // 2 MB at the 25 KB/s floor is 81_920 ms — the ticket's "about 80 s".
      const attemptBudget = downloadBudgetMs(declared)
      expect(attemptBudget).toBe(81_920)
      const signals: AbortSignal[] = []
      // The header arrives at once and the body never does — the exact shape
      // the client's per-chunk idle timers never catch.
      const fetchImpl: DownloadFetch = async (_url, request) => {
        signals.push(request.signal)
        return {
          status: 200,
          ok: true,
          headers: {
            get: (name: string) =>
              name.toLowerCase() === 'content-length' ? String(declared) : null,
          },
          body: stalledBody(request.signal),
        }
      }

      const download = downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })
      // Let the response arrive: the one-minute header timer gave way to the
      // rest of the attempt's 81_920 ms budget, derived from `Content-Length`.
      await vi.advanceTimersByTimeAsync(0)
      expect(signals[0].aborted).toBe(false)
      // The budget runs out (the timeout is transient), and the one retry
      // spends its own budget from its own start.
      await vi.advanceTimersByTimeAsync(attemptBudget)
      await vi.advanceTimersByTimeAsync(attemptBudget)
      const outcome = await download

      expect(signals).toHaveLength(2)
      expect(signals.every(signal => signal.aborted)).toBe(true)
      expect(outcome).toMatchObject({
        kind: 'failed',
        filename: '1012.jpg',
        class: 'timeout',
        durationMs: 2 * attemptBudget,
        retried: true,
      })
      expect(fs.readdirSync(dir)).toEqual([])
    })
  })

  it('counts the header wait against the same attempt budget', async () => {
    await underFakeClock(async () => {
      const dir = scratch()
      const declared = 2 * 1024 * 1024
      const attemptBudget = downloadBudgetMs(declared)
      const headerWait = 30_000
      const bodyRemaining = attemptBudget - headerWait
      const signals: AbortSignal[] = []
      // The header takes 30 s of the attempt's budget, then the body stalls.
      // The body timer must get only the remaining 51.92 s, not a fresh budget.
      const fetchImpl: DownloadFetch = (_url, request) => {
        signals.push(request.signal)
        return new Promise(resolve => {
          setTimeout(
            () =>
              resolve({
                status: 200,
                ok: true,
                headers: {
                  get: (name: string) =>
                    name.toLowerCase() === 'content-length' ? String(declared) : null,
                },
                body: stalledBody(request.signal),
              }),
            headerWait,
          )
        })
      }

      const download = downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })
      await vi.advanceTimersByTimeAsync(headerWait)
      expect(signals).toHaveLength(1)
      expect(signals[0].aborted).toBe(false)
      // The first attempt aborts at exactly its one budget, not 30 s later.
      await vi.advanceTimersByTimeAsync(bodyRemaining)
      expect(signals[0].aborted).toBe(true)
      // The retry starts its own attempt from zero and pays the same split.
      await vi.advanceTimersByTimeAsync(headerWait)
      await vi.advanceTimersByTimeAsync(bodyRemaining)
      const outcome = await download

      expect(signals).toHaveLength(2)
      expect(signals.every(signal => signal.aborted)).toBe(true)
      expect(outcome).toMatchObject({
        kind: 'failed',
        filename: '1012.jpg',
        class: 'timeout',
        durationMs: 2 * attemptBudget,
        retried: true,
      })
      expect(fs.readdirSync(dir)).toEqual([])
    })
  })
})

describe('the transient retry (#180)', () => {
  it('retries a timeout once and the second attempt can rescue it', async () => {
    await underFakeClock(async () => {
      const dir = scratch()
      const signals: AbortSignal[] = []
      let calls = 0
      const fetchImpl: DownloadFetch = (_url, request) => {
        calls++
        signals.push(request.signal)
        if (calls === 1) {
          return new Promise((_resolve, reject) => {
            request.signal.addEventListener('abort', () => reject(request.signal.reason))
          })
        }
        return Promise.resolve(new Response(JPEG_BODY, { status: 200 }))
      }

      const download = downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })
      await vi.advanceTimersByTimeAsync(MIN_DOWNLOAD_BUDGET_MS)
      const outcome = await download

      expect(calls).toBe(2)
      expect(outcome).toMatchObject({
        kind: 'ok',
        filename: '1012.jpg',
        status: 200,
        retried: true,
        durationMs: MIN_DOWNLOAD_BUDGET_MS,
      })
      // The first attempt's deadline aborted its own request; the retry ran on
      // a fresh controller whose deadline never ran out.
      expect(signals[0].aborted).toBe(true)
      expect(signals[1].aborted).toBe(false)
      expect(fs.readFileSync(path.join(dir, '1012.jpg'))).toEqual(JPEG_BODY)
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  it('stops after the one retry: a 403 on the second attempt is not tried again', async () => {
    const dest = path.join(scratch(), 'a.jpg')
    const { fetchImpl, calls } = scripted(403, 403)

    await expect(
      downloadFile(`${CDN}/20260907/1012.jpg`, dest, mechanisms(fetchImpl)),
    ).rejects.toThrow('HTTP 403')
    expect(calls).toHaveLength(2)
    // The retry was the one with the escalated headers; a third attempt never
    // happened.
    expect(calls[1].headers).toMatchObject({ 'Sec-Fetch-Site': 'cross-site' })
  })
})

describe('downloadOne', () => {
  it('skips a file already on disk without asking the network', async () => {
    const dir = scratch()
    fs.writeFileSync(path.join(dir, '1012.jpg'), 'already here', 'utf8')
    let calls = 0
    const repaired: string[] = []
    const fetchImpl: DownloadFetch = async () => {
      calls++
      return new Response(JPEG_BODY, { status: 200 })
    }

    const outcome = await downloadOne(ASSET, {
      destDir: dir,
      ...mechanisms(fetchImpl),
      onRepair: name => repaired.push(name),
    })

    expect(outcome).toEqual({
      kind: 'skipped',
      url: ASSET.url,
      filename: '1012.jpg',
    })
    expect(calls).toBe(0)
    // A skip repairs nothing, so the batch's one warning would not name it.
    expect(repaired).toEqual([])
  })

  it('downloads a 0-byte file instead of skipping it', async () => {
    const dir = scratch()
    // The shape an empty response or a killed write leaves: the name is there,
    // the bytes are not, so the Wallpaper is not present.
    fs.writeFileSync(path.join(dir, '1012.jpg'), '')
    const { fetchImpl, calls } = scripted(200)
    const repaired: string[] = []

    const outcome = await downloadOne(ASSET, {
      destDir: dir,
      ...mechanisms(fetchImpl),
      onRepair: name => repaired.push(name),
    })

    expect(calls).toHaveLength(1)
    expect(outcome).toMatchObject({ kind: 'ok', filename: '1012.jpg', bytes: JPEG_BODY.length })
    expect(fs.readFileSync(path.join(dir, '1012.jpg'))).toEqual(JPEG_BODY)
    // Filling the empty file is the repair the batch collects for its warning.
    expect(repaired).toEqual(['1012.jpg'])
  })

  it('keys the Mirror on wallpaperNameOf, not on the Gallery id', async () => {
    const dir = scratch()
    // The Gallery numbers the entry 42; the site serves it as 1012.jpg. The
    // Mirror compares file names, so the id never becomes a path.
    const asset: ImageAsset = { id: 42, url: `${CDN}/20260907/1012.jpg`, filename: '1012.jpg' }
    const { fetchImpl, calls } = scripted(200)
    const repaired: string[] = []

    const first = await downloadOne(asset, {
      destDir: dir,
      ...mechanisms(fetchImpl),
      onRepair: name => repaired.push(name),
    })

    expect(first).toMatchObject({ kind: 'ok', filename: '1012.jpg' })
    // A first download fills no earlier file, so it is not a repair.
    expect(repaired).toEqual([])
    // The mechanism's rename is the only creator of the final name, so the
    // directory holds that one name and no temporary sibling.
    expect(fs.readdirSync(dir)).toEqual(['1012.jpg'])

    // The next Run sees the same name on disk and skips it without a request.
    const next = await downloadOne(asset, { destDir: dir, ...mechanisms(fetchImpl) })

    expect(next).toEqual({ kind: 'skipped', url: asset.url, filename: '1012.jpg' })
    expect(calls).toHaveLength(1)
  })

  it('reports a 403 that survived the Transient retry as retried', async () => {
    const dir = scratch()
    const { fetchImpl, calls } = scripted(403, 403)

    const outcome = await downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })

    expect(calls).toHaveLength(2)
    expect(outcome).toMatchObject({
      kind: 'failed',
      filename: '1012.jpg',
      class: 'http',
      status: 403,
      retried: true,
    })
    // `classifyOutcomes` reads `retried` to count persistent failures.
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('reports a 5xx that failed both attempts as http with retried', async () => {
    const dir = scratch()
    const { fetchImpl, calls } = scripted(503, 502)

    const outcome = await downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })

    expect(calls).toHaveLength(2)
    expect(outcome).toMatchObject({
      kind: 'failed',
      filename: '1012.jpg',
      class: 'http',
      status: 502,
      retried: true,
    })
    // The persisted class, not just the 403 one, feeds the report's
    // `persistentFailures`.
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('keeps retried on a second attempt that ends in a permanent class', async () => {
    const dir = scratch()
    // The first attempt was transient, so one more was tried; that attempt met
    // a 404. `retried` records the attempt, not the class of its failure.
    const { fetchImpl, calls } = scripted(503, 404)

    const outcome = await downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })

    expect(calls).toHaveLength(2)
    expect(outcome).toMatchObject({
      kind: 'failed',
      class: 'http',
      status: 404,
      retried: true,
    })
  })

  it('classifies an HTTP status failure as http', async () => {
    const dir = scratch()
    const { fetchImpl } = scripted(404)

    const outcome = await downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })

    expect(outcome).toMatchObject({
      kind: 'failed',
      filename: '1012.jpg',
      class: 'http',
      status: 404,
    })
  })

  it('retries a rejected request once and reports the rescue', async () => {
    await underFakeClock(async () => {
      const dir = scratch()
      let calls = 0
      const fetchImpl: DownloadFetch = async () => {
        if (calls++ === 0) throw new TypeError('fetch failed')
        return new Response(JPEG_BODY, { status: 200 })
      }

      const outcome = await downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })

      expect(calls).toBe(2)
      expect(outcome).toMatchObject({
        kind: 'ok',
        filename: '1012.jpg',
        status: 200,
        retried: true,
        // The retry is immediate: no delay was waited out on the fake clock.
        durationMs: 0,
      })
      expect(fs.readFileSync(path.join(dir, '1012.jpg'))).toEqual(JPEG_BODY)
    })
  })

  it('reports a rejected request that failed both attempts as network with retried', async () => {
    const dir = scratch()
    let calls = 0
    const fetchImpl: DownloadFetch = async () => {
      calls++
      throw new TypeError('fetch failed')
    }

    const outcome = await downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })

    expect(calls).toBe(2)
    expect(outcome).toMatchObject({
      kind: 'failed',
      filename: '1012.jpg',
      class: 'network',
      retried: true,
    })
    expect(outcome).toHaveProperty('status', undefined)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('classifies a failed write as write and leaves no file under the final name', async () => {
    const dir = scratch()
    const { fetchImpl, calls } = scripted(200)
    const writes: { file: string; payload: Buffer }[] = []
    const writeFile: TestWrite = (file, payload) => {
      writes.push({ file, payload: Buffer.from(payload) })
      throw new Error('ENOSPC: no space left on device')
    }

    const outcome = await downloadOne(ASSET, {
      destDir: dir,
      site: SITE,
      fetchImpl,
      writeFile: testStore(writeFile),
    })

    // The bytes and the final name reached the injected mechanism; the failure
    // is the mechanism's, not a second write of our own.
    expect(writes).toHaveLength(1)
    expect(writes[0].file).toBe(path.join(dir, '1012.jpg'))
    expect(writes[0].payload.equals(JPEG_BODY)).toBe(true)
    // The bytes were in hand and the commit failed: a second request could not
    // help, so the failure is final after one attempt.
    expect(calls).toHaveLength(1)
    expect(outcome).toMatchObject({
      kind: 'failed',
      filename: '1012.jpg',
      class: 'write',
      reason: expect.stringContaining('ENOSPC'),
    })
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('resolves a relative URL against the site origin', async () => {
    const dir = scratch()
    const { fetchImpl, calls } = scripted(200)

    const outcome = await downloadOne(
      { id: 1002, url: '/pictures/1012.jpg', filename: '1012.jpg' },
      { destDir: dir, ...mechanisms(fetchImpl) },
    )

    expect(calls[0].url).toBe(`${SITE.baseOrigin}/pictures/1012.jpg`)
    expect(outcome).toMatchObject({ kind: 'ok', url: `${SITE.baseOrigin}/pictures/1012.jpg` })
  })
})

describe('the image check (#181)', () => {
  it('refuses a 200 whose body is HTML with class not-an-image and leaves the name free', async () => {
    const dir = scratch()
    let round = 0
    const fetchImpl: DownloadFetch = async () => {
      round++
      return new Response(round === 1 ? HTML_BODY : JPEG_BODY, { status: 200 })
    }

    // The spy still writes, so the old code's behaviour is observed rather than
    // hidden behind a fake that cannot succeed: today the HTML is committed, and
    // the test's point is that after the check the atomic write is never called.
    const writes: string[] = []
    const writeFile: TestWrite = (file, payload) => {
      writes.push(file)
      writeFileAtomically(file, payload)
    }

    const first = await downloadOne(ASSET, {
      destDir: dir,
      site: SITE,
      fetchImpl,
      writeFile: testStore(writeFile),
    })

    expect(first).toMatchObject({
      kind: 'failed',
      filename: '1012.jpg',
      class: 'not-an-image',
    })
    // Not an HTTP failure: the class carries the reason, so it groups without a
    // status.
    expect(first).toHaveProperty('status', undefined)
    expect(writes).toEqual([])
    expect(fs.readdirSync(dir)).toEqual([])

    // No file took the Wallpaper's name, so the next Run tries again instead of
    // skipping it.
    const second = await downloadOne(ASSET, { destDir: dir, ...mechanisms(serving(JPEG_BODY)) })
    expect(second).toMatchObject({ kind: 'ok', filename: '1012.jpg' })
    expect(fs.readFileSync(path.join(dir, '1012.jpg'))).toEqual(JPEG_BODY)
  })

  it('rejects a non-image body before calling the injected write', async () => {
    const dir = scratch()
    const dest = path.join(dir, '1012.jpg')
    const writes: string[] = []

    await expect(
      downloadFile(`${CDN}/20260907/1012.jpg`, dest, {
        site: SITE,
        fetchImpl: serving(HTML_BODY),
        writeFile: testStore(file => writes.push(file)),
      }),
    ).rejects.toThrow(/not an image/)

    // The refusal is a rejected download: the atomic write is never called, so
    // no final name and no temporary sibling appear.
    expect(writes).toEqual([])
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('refuses a JPEG cut short before its end-of-image marker', async () => {
    const dir = scratch()
    // The first bytes are a perfectly valid JPEG; the transfer stopped before
    // the FF D9 marker, which is exactly what a truncated response leaves.
    const complete = jpeg()
    const truncated = complete.subarray(0, complete.length - 2)

    const outcome = await downloadOne(ASSET, {
      destDir: dir,
      ...mechanisms(serving(truncated)),
    })

    expect(outcome).toMatchObject({
      kind: 'failed',
      filename: '1012.jpg',
      class: 'not-an-image',
    })
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('accepts a JPEG with bytes after its end-of-image marker', async () => {
    const dir = scratch()
    const body = jpeg(10)

    const outcome = await downloadOne(ASSET, { destDir: dir, ...mechanisms(serving(body)) })

    expect(outcome).toMatchObject({ kind: 'ok', filename: '1012.jpg', bytes: body.length })
    expect(fs.readFileSync(path.join(dir, '1012.jpg'))).toEqual(body)
  })

  it('accepts a PNG under a .jpg name: the extension is not compared with the format', async () => {
    const dir = scratch()
    const body = png()

    const outcome = await downloadOne(ASSET, { destDir: dir, ...mechanisms(serving(body)) })

    expect(outcome).toMatchObject({ kind: 'ok', filename: '1012.jpg', bytes: body.length })
    expect(fs.readFileSync(path.join(dir, '1012.jpg'))).toEqual(body)
  })

  it.each([
    {
      name: 'accepts a JPEG whose end-of-image marker is 510 bytes from the end',
      bytes: jpeg(510),
      accepted: true,
    },
    {
      name: 'refuses a JPEG whose end-of-image marker is 511 bytes from the end',
      bytes: jpeg(511),
      accepted: false,
    },
    {
      name: 'accepts a PNG whose IEND chunk is 60 bytes from the end',
      bytes: png(60),
      accepted: true,
    },
    {
      name: 'refuses a PNG whose IEND chunk is 61 bytes from the end',
      bytes: png(61),
      accepted: false,
    },
    {
      name: 'accepts a GIF whose trailer is 63 bytes from the end',
      bytes: gif(63),
      accepted: true,
    },
    {
      name: 'refuses a GIF whose trailer is 64 bytes from the end',
      bytes: gif(64),
      accepted: false,
    },
    {
      name: 'accepts a WebP whose RIFF length equals its actual length minus eight',
      bytes: webp(8),
      accepted: true,
    },
    {
      name: 'refuses a WebP whose RIFF length is one byte short',
      bytes: webp(8, 11),
      accepted: false,
    },
    {
      name: 'refuses a WebP whose RIFF length is one byte long',
      bytes: webp(8, 13),
      accepted: false,
    },
  ])('$name', async ({ bytes, accepted }) => {
    const dir = scratch()

    const outcome = await downloadOne(ASSET, { destDir: dir, ...mechanisms(serving(bytes)) })

    expect(outcome).toMatchObject(
      accepted
        ? { kind: 'ok', filename: '1012.jpg' }
        : { kind: 'failed', filename: '1012.jpg', class: 'not-an-image' },
    )
    // One assertion for both sides of the boundary: the accepted body is the
    // only name in the directory and holds the fixture; the refused one leaves
    // the directory empty.
    expect(fs.readdirSync(dir)).toEqual(accepted ? ['1012.jpg'] : [])
    const onDisk = accepted ? fs.readFileSync(path.join(dir, '1012.jpg')) : null
    expect(onDisk).toEqual(accepted ? bytes : null)
  })

  it('leaves an existing 0-byte file untouched when the body is empty', async () => {
    const dir = scratch()
    const dest = path.join(dir, '1012.jpg')
    // The shape the repair exists for: the final name is there, the bytes are
    // not. An empty 200 body is now a refusal, not a repair.
    fs.writeFileSync(dest, '')
    const repaired: string[] = []
    const writes: string[] = []
    const writeFile: TestWrite = (file, payload) => {
      writes.push(file)
      writeFileAtomically(file, payload)
    }

    const outcome = await downloadOne(ASSET, {
      destDir: dir,
      site: SITE,
      fetchImpl: serving(Buffer.alloc(0)),
      writeFile: testStore(writeFile),
      onRepair: name => repaired.push(name),
    })

    expect(outcome).toMatchObject({ kind: 'failed', filename: '1012.jpg', class: 'not-an-image' })
    // The Mirror keeps exactly what it held: the empty file is still empty, the
    // atomic write is never called, the repair is not reported, and nothing else
    // appeared under the name.
    expect(writes).toEqual([])
    expect(fs.readFileSync(dest)).toEqual(Buffer.alloc(0))
    expect(repaired).toEqual([])
    expect(fs.readdirSync(dir)).toEqual(['1012.jpg'])
  })

  it('keeps the retry flag when a retried 403 answers with a non-image', async () => {
    const dir = scratch()
    let round = 0
    const fetchImpl: DownloadFetch = async () => {
      round++
      return new Response(round === 1 ? 'denied' : HTML_BODY, { status: round === 1 ? 403 : 200 })
    }

    const outcome = await downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })

    expect(outcome).toMatchObject({
      kind: 'failed',
      filename: '1012.jpg',
      class: 'not-an-image',
      retried: true,
    })
  })
})

describe('downloadBatch', () => {
  const logger = pino({ level: 'silent' })

  it('logs exactly one warning naming the empty files it repaired', async () => {
    const dir = scratch()
    fs.writeFileSync(path.join(dir, '1012.jpg'), '')
    fs.writeFileSync(path.join(dir, '1011.jpg'), 'complete')
    const { fetchImpl } = scripted(200, 200)
    const { logger: capture, records } = capturingLogger()

    const outcomes = await downloadBatch({
      assets: [ASSET, { id: 1002, url: `${CDN}/20260907/1011.jpg`, filename: '1011.jpg' }],
      destDir: dir,
      batchSize: 2,
      site: SITE,
      logger: capture,
      fetchImpl,
      writeFile: testStore(writeFileAtomically),
    })

    // The empty file was fetched (ok); the complete one was skipped and is not
    // named as repaired.
    expect(outcomes.map(outcome => outcome.kind)).toEqual(['ok', 'skipped'])
    expect(records).toHaveLength(1)
    expect(records[0].repaired).toEqual(['1012.jpg'])
    expect(records[0].msg).toContain('1012.jpg')
  })

  it('keeps going after a failure and classifies each outcome', async () => {
    const dir = scratch()
    const { fetchImpl } = scripted(200, 404)

    const outcomes = await downloadBatch({
      assets: [ASSET, { id: 1002, url: `${CDN}/20260907/1011.jpg`, filename: '1011.jpg' }],
      destDir: dir,
      batchSize: 1,
      site: SITE,
      logger,
      fetchImpl,
      writeFile: testStore(writeFileAtomically),
    })

    expect(outcomes.map(outcome => outcome.kind)).toEqual(['ok', 'failed'])
    expect(fs.readdirSync(dir)).toEqual(['1012.jpg'])
  })

  it('finishes a batch in which one download never answers', async () => {
    await underFakeClock(async () => {
      const dir = scratch()
      const stalled = { id: 1002, url: `${CDN}/20260907/1012.jpg`, filename: '1012.jpg' }
      const healthy = { id: 1003, url: `${CDN}/20260907/1011.jpg`, filename: '1011.jpg' }

      const outcomes = downloadBatch({
        assets: [stalled, healthy],
        destDir: dir,
        batchSize: 2,
        site: SITE,
        logger,
        fetchImpl: oneStalled('1012.jpg'),
        writeFile: testStore(writeFileAtomically),
      })
      await vi.advanceTimersByTimeAsync(MIN_DOWNLOAD_BUDGET_MS)
      await vi.advanceTimersByTimeAsync(MIN_DOWNLOAD_BUDGET_MS)
      const results = await outcomes

      // The batch no longer waits on the stalled response for ever: it reaches
      // its outcomes, so the Run reaches its report.
      expect(results.map(outcome => outcome.kind)).toEqual(['failed', 'ok'])
      expect(results[0]).toMatchObject({
        kind: 'failed',
        filename: '1012.jpg',
        class: 'timeout',
        retried: true,
      })
      // The healthy download is in the Mirror; the stalled one left no name.
      expect(fs.readdirSync(dir)).toEqual(['1011.jpg'])
    })
  })
})

async function* stalledBody(signal: AbortSignal): AsyncGenerator<Uint8Array> {
  yield await new Promise<Uint8Array>((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason)),
  )
}
type TestWrite = (file: string, bytes: Uint8Array) => void
function testStore(write: TestWrite): DownloadWrite {
  return {
    async size(file) {
      return fs.statSync(file, { throwIfNoEntry: false })?.size ?? null
    },
    async open(file) {
      const chunks: Uint8Array[] = []
      return {
        async append(chunk) {
          chunks.push(chunk)
        },
        async commit() {
          write(file, Buffer.concat(chunks))
        },
        async discard() {},
      }
    },
  }
}

it('starts the third file while the first is blocked and returns listing order', async () => {
  let release!: () => void
  const wait = new Promise<void>(resolve => {
    release = resolve
  })
  const assets = [1, 2, 3].map(id => ({ id, url: CDN + '/' + id + '.jpg', filename: id + '.jpg' }))
  const outcomes = await downloadBatch({
    assets,
    destDir: scratch(),
    batchSize: 2,
    logger: pino({ level: 'silent' }),
    ...mechanisms(async url => {
      if (url.endsWith('1.jpg')) await wait
      if (url.endsWith('3.jpg')) release()
      return new Response(JPEG_BODY)
    }),
  })
  expect(outcomes.map(item => item.filename)).toEqual(['1.jpg', '2.jpg', '3.jpg'])
})
