// ── The Run report a list-driven Run writes, and the one it used to ──
//
// The ticket's acceptance is that the report's shape, the three-state verdict
// and the check command's exit codes do not change while Discovery stops being a
// browser crawl. `src/core/discovery/discovery.ts` re-points the report's capture
// fields at the list; this test drives the whole contract across the seam:
// Discovery → buildRunReport → the Run log line → parseRunReport → assessRun.
//
// #161 moved the contract from the writer to the reader. The writer stopped
// emitting the keys that could not carry a value — the four always-zero Discovery
// counters, `coverage`, `siteAssets` and `defects.discoveryLeak` — and the two
// committed logs under `fixtures/` pin the tolerance: `new-run-log.jsonl` is what
// this writer produces, `pre-change-run-log.jsonl` is what the writer before it
// produced, and both must yield a report and a verdict.
//
// The reader's schema carries an invariant — the Mirror gap and the Site asset
// check are both `null` or neither is — so a re-pointed field that broke it would
// make every new Run log unreadable, which is exactly the failure this pins.

import * as fs from 'node:fs'
import * as path from 'node:path'

import { describe, expect, it } from 'vitest'

import { discoverFromList } from '../../../../src/core/discovery/discovery.js'
import type { GalleryState, GalleryStats } from '../../../../src/core/gallery/gallery-state.js'
import type { RunMeta } from '../../../../src/core/report/report.js'
import { buildRunReport, classifyOutcomes } from '../../../../src/core/report/report.js'
import { assessRun, parseRunReport } from '../../../../src/core/report/run-log.js'
import type { GalleryList } from '../../../../src/core/source/re1999/gallery-schema.js'

const CDN = 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE'

const META: RunMeta = {
  runId: '2026-10-21T09-00-00',
  startedAt: '2026-10-21T09:00:00.000Z',
  config: { BASE_ORIGIN: 'https://re.bluepoch.com' },
}

const FINISHED_AT = '2026-10-21T09:00:02.000Z'

/** The Run both committed logs are about. */
const FIXTURE_RUN_ID = '2026-10-21T09-00-00'

const FIXTURES = path.join(import.meta.dirname, 'fixtures')

/**
 * The current report's key sets, and the keys #161 retired. Stated as arrays so
 * a key joining or leaving the report is a decision this test records, and so
 * "an old log keeps this, a new one does not" is readable in one place.
 */
const REPORT_KEYS = [
  'defects',
  'discovery',
  'download',
  'durationMs',
  'failures',
  'finishedAt',
  'gallery',
  'runId',
  'startedAt',
  'type',
]
const DISCOVERY_KEYS = ['combinedCount', 'converged', 'discoveryDurationMs', 'networkCount']
const DEFECT_KEYS = [
  'emptyFiles',
  'emptyResult',
  'gallerySourceUnavailable',
  'mirrorGap',
  'nonConverged',
  'persistentFailures',
  'siteAssetFalsePositive',
]
const RETIRED_REPORT_KEYS = ['siteAssets']
const RETIRED_DISCOVERY_KEYS = [
  'coverage',
  'domCount',
  'stableRounds',
  'thumbnailsClicked',
  'totalIdleSec',
]
const RETIRED_DEFECT_KEYS = ['discoveryLeak']

function listOf(urls: readonly string[]): GalleryList {
  return { total: urls.length, entries: urls.map((url, i) => ({ id: 1000 + i, url })) }
}

const NO_GAP: GalleryStats = {
  officialTotal: 2,
  newSinceLastRun: 0,
  newFiles: [],
  firstRun: false,
  everListed: 2,
  mirror: {
    missingFromDisk: { count: 0, files: [] },
    extraOnDisk: { count: 0, files: [] },
    retiredOnDisk: { count: 0, files: [] },
    retiredMissingFromDisk: { count: 0, files: [] },
  },
}

const UNAVAILABLE: GalleryStats = {
  officialTotal: null,
  newSinceLastRun: null,
  newFiles: [],
  firstRun: false,
  everListed: null,
  mirror: null,
}

function stateOf(runId: string): GalleryState {
  return {
    version: 1,
    ids: [1011, 1012],
    names: ['1011.jpg', '1012.jpg'],
    asserted: [],
    updatedAt: FINISHED_AT,
    runId,
  }
}

function fixtureLog(name: string): string {
  return fs.readFileSync(path.join(FIXTURES, name), 'utf8')
}

/** A report as the Run log carries it, read back the way the check command reads it. */
function roundTrip(report: ReturnType<typeof buildRunReport>) {
  return parseRunReport(JSON.stringify(report))
}

describe('a list-driven Run report', () => {
  it('keeps its shape and reads back clean while every Wallpaper is on disk', () => {
    const discovery = discoverFromList(listOf([`${CDN}/1012.jpg`, `${CDN}/1011.jpg`]), 160)
    const report = buildRunReport(META, FINISHED_AT, {
      discovery: discovery.stats,
      metrics: classifyOutcomes([
        { kind: 'skipped', url: discovery.assets[0].url, filename: '1012.jpg' },
        { kind: 'skipped', url: discovery.assets[1].url, filename: '1011.jpg' },
      ]),
      gallery: NO_GAP,
      ...discovery.capture,
    })

    // The writer emits only keys that can carry a value: no retired key is
    // written, and a new report key makes this expectation fail.
    expect(Object.keys(report).toSorted()).toEqual(REPORT_KEYS.toSorted())
    expect(Object.keys(report.discovery).toSorted()).toEqual(DISCOVERY_KEYS.toSorted())
    expect(Object.keys(report.defects).toSorted()).toEqual(DEFECT_KEYS.toSorted())

    const parsed = roundTrip(report)
    expect(parsed).not.toBeNull()
    // A log written by this writer reads back with the same key sets: the
    // reader neither invents a retired key nor drops a current one.
    expect(Object.keys(parsed ?? {}).toSorted()).toEqual(REPORT_KEYS.toSorted())
    expect(Object.keys(parsed?.discovery ?? {}).toSorted()).toEqual(DISCOVERY_KEYS.toSorted())
    expect(Object.keys(parsed?.defects ?? {}).toSorted()).toEqual(DEFECT_KEYS.toSorted())

    // The re-pointed fields: the counters are the list's, and converged is "the
    // list answered".
    expect(parsed?.discovery.combinedCount).toBe(2)
    expect(parsed?.discovery.networkCount).toBe(2)
    expect(parsed?.discovery.converged).toBe(true)

    const verdict = assessRun(
      parsed,
      {
        version: 1,
        ids: [1000, 1001],
        names: [],
        asserted: [],
        updatedAt: FINISHED_AT,
        runId: META.runId,
      },
      () => true,
    )
    expect(verdict.verdict).toBe('clean')
  })

  it('reads an unavailable list as a defect rather than as a clean empty Run', () => {
    const discovery = discoverFromList(null, 25)
    const report = buildRunReport(META, FINISHED_AT, {
      discovery: discovery.stats,
      metrics: classifyOutcomes([]),
      gallery: UNAVAILABLE,
      ...discovery.capture,
    })

    const parsed = roundTrip(report)
    expect(parsed).not.toBeNull()
    // The reader's invariant survives: the list was unavailable, so the Mirror
    // gap and the Site asset check are both "not checked".
    expect(parsed?.defects.mirrorGap).toBeNull()
    expect(parsed?.defects.siteAssetFalsePositive).toBeNull()

    const verdict = assessRun(
      parsed,
      {
        version: 1,
        ids: [],
        names: [],
        asserted: [],
        updatedAt: FINISHED_AT,
        runId: META.runId,
      },
      () => true,
    )
    expect(verdict.verdict).toBe('defect')
    expect(verdict.defects?.gallerySourceUnavailable).toBe(true)
  })
})

describe('a failure class across the report seam (#178)', () => {
  it('round-trips a status-less failure group through the reader', () => {
    const discovery = discoverFromList(listOf([`${CDN}/1012.jpg`]), 160)
    const report = buildRunReport(META, FINISHED_AT, {
      discovery: discovery.stats,
      metrics: classifyOutcomes([
        {
          kind: 'failed',
          url: discovery.assets[0].url,
          filename: '1012.jpg',
          class: 'network',
          reason: 'TypeError: fetch failed',
          retried: false,
        },
      ]),
      gallery: NO_GAP,
      ...discovery.capture,
    })

    const parsed = roundTrip(report)
    expect(parsed).not.toBeNull()
    expect(parsed?.failures).toEqual(report.failures)
    expect(parsed?.download.failureGroups).toEqual([{ class: 'network', count: 1 }])
  })
})

describe('the archive ledger across the report seam (#186)', () => {
  it('round-trips ever-listed and retired counts while mirrorGap keeps its meaning', () => {
    const discovery = discoverFromList(listOf([`${CDN}/1012.jpg`]), 160)
    const gallery: GalleryStats = {
      officialTotal: 1,
      newSinceLastRun: 0,
      newFiles: [],
      firstRun: false,
      everListed: 3,
      mirror: {
        missingFromDisk: { count: 0, files: [] },
        extraOnDisk: { count: 2, files: ['retired.jpg', 'stray.jpg'] },
        retiredOnDisk: { count: 1, files: ['retired.jpg'] },
        retiredMissingFromDisk: { count: 1, files: ['gone.jpg'] },
      },
    }
    const report = buildRunReport(META, FINISHED_AT, {
      discovery: discovery.stats,
      metrics: classifyOutcomes([
        { kind: 'skipped', url: discovery.assets[0].url, filename: '1012.jpg' },
      ]),
      gallery,
      ...discovery.capture,
    })

    expect(report.gallery.everListed).toBe(3)
    expect(report.gallery.mirror?.retiredOnDisk).toEqual({
      count: 1,
      files: ['retired.jpg'],
    })
    expect(report.defects.mirrorGap).toEqual({ missing: 0, extra: 2 })

    const parsed = roundTrip(report)
    expect(parsed).not.toBeNull()
    expect(parsed?.gallery.everListed).toBe(3)
    expect(parsed?.gallery.mirror?.retiredOnDisk).toEqual({
      count: 1,
      files: ['retired.jpg'],
    })
    expect(parsed?.gallery.mirror?.retiredMissingFromDisk).toEqual({
      count: 1,
      files: ['gone.jpg'],
    })
    expect(parsed?.defects.mirrorGap).toEqual({ missing: 0, extra: 2 })

    // #187 separates the extra files: retired art is clean, the unknown one is
    // what keeps this Run explained.
    const verdict = assessRun(
      parsed,
      {
        version: 1,
        ids: [1000],
        names: [],
        asserted: [],
        updatedAt: FINISHED_AT,
        runId: META.runId,
      },
      () => true,
    )
    expect(verdict.verdict).toBe('explained')
    expect(verdict.explained).toEqual([{ kind: 'mirror-gap-extra', count: 1 }])
    expect(verdict.unknownOnDisk).toEqual(['stray.jpg'])
  })

  it('reads a Run whose only extras are retired entries as clean', () => {
    const discovery = discoverFromList(listOf([`${CDN}/1012.jpg`]), 160)
    const gallery: GalleryStats = {
      officialTotal: 1,
      newSinceLastRun: 0,
      newFiles: [],
      firstRun: false,
      everListed: 2,
      mirror: {
        missingFromDisk: { count: 0, files: [] },
        extraOnDisk: { count: 1, files: ['978_retired.jpg'] },
        retiredOnDisk: { count: 1, files: ['978_retired.jpg'] },
        retiredMissingFromDisk: { count: 0, files: [] },
      },
    }
    const report = buildRunReport(META, FINISHED_AT, {
      discovery: discovery.stats,
      metrics: classifyOutcomes([
        { kind: 'skipped', url: discovery.assets[0].url, filename: '1012.jpg' },
      ]),
      gallery,
      ...discovery.capture,
    })

    const parsed = roundTrip(report)
    expect(parsed).not.toBeNull()

    const verdict = assessRun(
      parsed,
      {
        version: 1,
        ids: [1000],
        names: [],
        asserted: [],
        updatedAt: FINISHED_AT,
        runId: META.runId,
      },
      () => true,
    )
    expect(verdict.verdict).toBe('clean')
    expect(verdict.explained).toEqual([])
    expect(verdict.unknownOnDisk).toEqual([])
  })
})

describe('the two report shapes (#161)', () => {
  it('reads a log written before the retirement and keeps the keys it carried', () => {
    const log = fixtureLog('pre-change-run-log.jsonl')
    const parsed = parseRunReport(log)

    expect(parsed).not.toBeNull()
    // The old log's keys stay on the report: the reader is not a lossy filter.
    expect(Object.keys(parsed ?? {}).toSorted()).toEqual(
      [...REPORT_KEYS, ...RETIRED_REPORT_KEYS].toSorted(),
    )
    expect(Object.keys(parsed?.discovery ?? {}).toSorted()).toEqual(
      [...DISCOVERY_KEYS, ...RETIRED_DISCOVERY_KEYS].toSorted(),
    )
    expect(Object.keys(parsed?.defects ?? {}).toSorted()).toEqual(
      [...DEFECT_KEYS, ...RETIRED_DEFECT_KEYS].toSorted(),
    )
    // ... and exactly as the old writer wrote them: an old leak is an empty
    // check, never a "not checked" that the verdict would turn into a defect,
    // and a non-empty one would still be judged.
    expect(parsed?.siteAssets).toEqual({ count: 0, urls: [] })
    expect(parsed?.defects.discoveryLeak).toEqual({ count: 0, urls: [] })
    expect(parsed?.discovery.coverage).toBe(1)

    const verdict = assessRun(parsed, stateOf(FIXTURE_RUN_ID), () => true)
    expect(verdict.verdict).toBe('clean')
  })

  it('reads the report this writer produces without the retired keys', () => {
    const log = fixtureLog('new-run-log.jsonl')
    const parsed = parseRunReport(log)

    expect(parsed).not.toBeNull()
    // A new report carries no retired key — and its absence is not a defect:
    // "no capture" means no leak and no dropped Site asset, not "not checked".
    expect(Object.keys(parsed ?? {}).toSorted()).toEqual(REPORT_KEYS.toSorted())
    expect(parsed).not.toHaveProperty('siteAssets')
    expect(Object.keys(parsed?.discovery ?? {}).toSorted()).toEqual(DISCOVERY_KEYS.toSorted())
    expect(Object.keys(parsed?.defects ?? {}).toSorted()).toEqual(DEFECT_KEYS.toSorted())

    const verdict = assessRun(parsed, stateOf(FIXTURE_RUN_ID), () => true)
    expect(verdict.verdict).toBe('clean')
  })
})
