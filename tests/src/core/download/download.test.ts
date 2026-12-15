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
// The deadline (#179) is proved the same way: its number is a pure function of
// the declared length and is tested directly, and its wiring is proved by
// aborting the signal the injected client received — under Vitest's fake timers
// for `setTimeout` and the clock, so no test waits five minutes for a stall.

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { pino } from 'pino'
import type { Logger } from 'pino'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ImageAsset } from '../../../../src/core/assets/image-asset.js'
import type {
  DownloadFetch,
  DownloadMechanisms,
  DownloadSite,
  DownloadWrite,
} from '../../../../src/core/download/download.js'
import {
  downloadBatch,
  downloadBudgetMs,
  downloadFile,
  downloadOne,
} from '../../../../src/core/download/download.js'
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
    return new Response('bytes', { status })
  }
  return { fetchImpl, calls }
}

/**
 * The mechanisms every download in these tests runs on: the injected site and
 * client, and the real atomic write on a temporary directory.
 */
function mechanisms(fetchImpl: DownloadFetch): DownloadMechanisms {
  return { site: SITE, fetchImpl, writeFile: writeFileAtomically }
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
      : Promise.resolve(new Response('bytes', { status: 200 }))
}

describe('downloadBudgetMs (#179)', () => {
  it('gives a small response the one-minute floor', () => {
    // 100 KB needs about 4 s at 25 KB/s: well inside the floor, because
    // connection setup and a slow first byte are not a stalled download.
    expect(downloadBudgetMs(100 * 1024)).toBe(60_000)
    expect(downloadBudgetMs(0)).toBe(60_000)
  })

  it('derives the budget from the declared length between the corners', () => {
    // The ticket's readings: a 2 MB Wallpaper gets about 80 s and an 8 MB one
    // about 5.5 min, so a slow link is not refused as a broken one.
    expect(downloadBudgetMs(2 * 1024 * 1024)).toBe(81_920)
    expect(downloadBudgetMs(8 * 1024 * 1024)).toBe(327_680)
  })

  it('gives a large response the ten-minute ceiling', () => {
    // 100 MB at 25 KB/s would need 68 min; the ceiling caps the worst case a
    // download can cost.
    expect(downloadBudgetMs(100 * 1024 * 1024)).toBe(600_000)
  })

  it('gives a response that declares no length the flat five-minute cap', () => {
    // A chunked response has no size to derive a budget from.
    expect(downloadBudgetMs(null)).toBe(300_000)
  })
})

describe('downloadFile', () => {
  it('sends the UA and Referer and no Cookie header, and writes the bytes', async () => {
    const dest = path.join(scratch(), 'a.jpg')
    const { fetchImpl, calls } = scripted(200)

    const result = await downloadFile(`${CDN}/20260907/1012.jpg`, dest, mechanisms(fetchImpl))

    expect(result).toEqual({ status: 200, retried: false })
    expect(fs.readFileSync(dest, 'utf8')).toBe('bytes')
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
    expect(fs.readFileSync(dest, 'utf8')).toBe('bytes')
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
      expect(fs.readFileSync(dest, 'utf8')).toBe('bytes')
      // No delay between the attempts: the download finished without the fake
      // clock being advanced, and left no timer behind.
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  it.each([500, 502, 503, 504])(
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
      return new Response('bytes', { status: 200 })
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
        mechanisms(async () => new Response('bytes', { status: 200 })),
      )

      // The header budget was replaced by the body budget, which was cleared
      // when the write finished: nothing is left to fire after the download.
      expect(vi.getTimerCount()).toBe(0)
      expect(fs.readFileSync(dest, 'utf8')).toBe('bytes')
    })
  })

  it('fails a request that never answers with class timeout and leaves no file', async () => {
    await underFakeClock(async () => {
      const dir = scratch()
      const signals: AbortSignal[] = []
      // The response never arrives: there is no declared length yet, so the
      // header phase's flat five-minute cap is the deadline. The timeout is
      // transient, so the attempt is retried once with its own budget.
      const fetchImpl: DownloadFetch = (_url, request) =>
        new Promise((_resolve, reject) => {
          signals.push(request.signal)
          request.signal.addEventListener('abort', () => reject(request.signal.reason))
        })

      const download = downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      const outcome = await download

      expect(outcome).toMatchObject({
        kind: 'failed',
        filename: '1012.jpg',
        class: 'timeout',
        // Two attempts, each with its own budget: the worst case for one
        // download is two budgets when the failure is a timeout.
        durationMs: 10 * 60_000,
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

  it('re-arms the body budget from the length the response declares', async () => {
    await underFakeClock(async () => {
      const dir = scratch()
      const declared = 2 * 1024 * 1024
      // 2 MB at the 25 KB/s floor is 81_920 ms — the ticket's "about 80 s".
      const bodyBudget = 81_920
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
          arrayBuffer: () =>
            new Promise((_resolve, reject) => {
              request.signal.addEventListener('abort', () => reject(request.signal.reason))
            }),
        }
      }

      const download = downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })
      // Let the response arrive: the flat header budget gave way to the body's,
      // derived from `Content-Length`.
      await vi.advanceTimersByTimeAsync(0)
      expect(signals[0].aborted).toBe(false)
      // The body budget runs out (the timeout is transient), and the one retry
      // re-arms the same body budget for its own attempt.
      await vi.advanceTimersByTimeAsync(bodyBudget)
      await vi.advanceTimersByTimeAsync(bodyBudget)
      const outcome = await download

      expect(signals).toHaveLength(2)
      expect(signals.every(signal => signal.aborted)).toBe(true)
      expect(outcome).toMatchObject({
        kind: 'failed',
        filename: '1012.jpg',
        class: 'timeout',
        durationMs: 2 * bodyBudget,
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
        return Promise.resolve(new Response('bytes', { status: 200 }))
      }

      const download = downloadOne(ASSET, { destDir: dir, ...mechanisms(fetchImpl) })
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      const outcome = await download

      expect(calls).toBe(2)
      expect(outcome).toMatchObject({
        kind: 'ok',
        filename: '1012.jpg',
        status: 200,
        retried: true,
        durationMs: 5 * 60_000,
      })
      // The first attempt's deadline aborted its own request; the retry ran on
      // a fresh controller whose deadline never ran out.
      expect(signals[0].aborted).toBe(true)
      expect(signals[1].aborted).toBe(false)
      expect(fs.readFileSync(path.join(dir, '1012.jpg'), 'utf8')).toBe('bytes')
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
      return new Response('bytes', { status: 200 })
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
    expect(outcome).toMatchObject({ kind: 'ok', filename: '1012.jpg', bytes: 5 })
    expect(fs.readFileSync(path.join(dir, '1012.jpg'), 'utf8')).toBe('bytes')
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

  it('reports a failure that survived the 403 retry as retried', async () => {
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
        return new Response('bytes', { status: 200 })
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
      expect(fs.readFileSync(path.join(dir, '1012.jpg'), 'utf8')).toBe('bytes')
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

  it('classifies a failed write as network and leaves no file under the final name', async () => {
    const dir = scratch()
    const { fetchImpl } = scripted(200)
    const writes: { file: string; payload: string }[] = []
    const writeFile: DownloadWrite = (file, payload) => {
      writes.push({ file, payload: new TextDecoder().decode(payload) })
      throw new Error('ENOSPC: no space left on device')
    }

    const outcome = await downloadOne(ASSET, { destDir: dir, site: SITE, fetchImpl, writeFile })

    // The bytes and the final name reached the injected mechanism; the failure
    // is the mechanism's, not a second write of our own.
    expect(writes).toEqual([{ file: path.join(dir, '1012.jpg'), payload: 'bytes' }])
    expect(outcome).toMatchObject({
      kind: 'failed',
      filename: '1012.jpg',
      class: 'network',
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
      writeFile: writeFileAtomically,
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
      writeFile: writeFileAtomically,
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
        writeFile: writeFileAtomically,
      })
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      await vi.advanceTimersByTimeAsync(5 * 60_000)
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
