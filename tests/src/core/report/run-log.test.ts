import * as os from 'node:os'

import { describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'

import type { GalleryState, GalleryStats } from '../../../../src/core/gallery/gallery-state.js'
import type { DownloadFailure, RunReport } from '../../../../src/core/report/report.js'
import type {
  ParsedFailure,
  ParsedRunReport,
  RunDefects,
  FileProbe,
} from '../../../../src/core/report/run-log.js'
import {
  assessRun,
  logRunIdOf,
  parseRunReport,
  runReportRecordPresent,
} from '../../../../src/core/report/run-log.js'

const EOL = os.EOL

const RUN_ID = '2026-10-18T01-03-31'
const NEW_FILES = ['1024_abc.jpg', '1023_def.png']

function defects(over: Partial<RunDefects> = {}): RunDefects {
  return {
    nonConverged: false,
    emptyResult: false,
    persistentFailures: 0,
    emptyFiles: [],
    siteAssetFalsePositive: { count: 0, urls: [] },
    gallerySourceUnavailable: false,
    mirrorGap: { missing: 0, extra: 0 },
    ...over,
  }
}

/** The defect block a log written before #161 carries: the same classes plus the leak. */
function oldDefects(over: Partial<RunDefects> = {}): RunDefects {
  return { discoveryLeak: { count: 0, urls: [] }, ...defects(), ...over }
}

function metaLine(runId: string): string {
  return JSON.stringify({ type: 'run_meta', runId, msg: 'run started' })
}

function reportLine(record: ParsedRunReport): string {
  return JSON.stringify(record)
}

/**
 * A Run report record, as `src/application/services/run.service.ts` writes it —
 * the JSONL line without the pino envelope.
 */
function report(over: Partial<RunReport> = {}): RunReport {
  return {
    type: 'run_report',
    runId: RUN_ID,
    startedAt: '2026-10-18T01:03:31.856Z',
    finishedAt: '2026-10-18T01:07:09.045Z',
    durationMs: 217189,
    discovery: {
      converged: true,
      networkCount: 78,
      combinedCount: 79,
      discoveryDurationMs: 173592,
    },
    download: {
      total: 1,
      ok: 1,
      skipped: 0,
      failed: 0,
      successRate: 1,
      retryRescued: 0,
      retryTotal: 0,
      rescueRate: 0,
      emptyFiles: 0,
      emptyFilenames: [],
      persistentFailures: 0,
      totalBytes: 100,
      avgDownloadMs: 1,
      statusHistogram: { 200: 1 },
      failureGroups: [],
      failures: [],
    },
    gallery: {
      officialTotal: 1010,
      newSinceLastRun: NEW_FILES.length,
      newFiles: NEW_FILES,
      firstRun: false,
      everListed: 1010,
      mirror: {
        missingFromDisk: { count: 0, files: [] },
        extraOnDisk: { count: 0, files: [] },
        retiredOnDisk: { count: 0, files: [] },
        retiredMissingFromDisk: { count: 0, files: [] },
      },
    },
    defects: defects(),
    failures: [],
    ...over,
  }
}

/** The Mirror block a report carries, with every bucket a case does not override empty. */
function mirrorOf(
  over: Partial<NonNullable<GalleryStats['mirror']>> = {},
): NonNullable<GalleryStats['mirror']> {
  return {
    missingFromDisk: { count: 0, files: [] },
    extraOnDisk: { count: 0, files: [] },
    retiredOnDisk: { count: 0, files: [] },
    retiredMissingFromDisk: { count: 0, files: [] },
    ...over,
  }
}

/** A report whose Mirror block is the given one; the other blocks stay the clean default. */
function reportWithMirror(
  mirror: NonNullable<GalleryStats['mirror']>,
  over: Partial<Omit<RunReport, 'gallery'>> = {},
): RunReport {
  const base = report()
  return { ...base, ...over, gallery: { ...base.gallery, mirror } }
}

/**
 * A report as a log written before #186 carries it: no ever-listed count and no
 * retired buckets. The Mirror block keeps only the two keys that existed then.
 */
function legacyReport(over: Partial<ParsedRunReport> = {}): ParsedRunReport {
  const base = report()
  const mirror = base.gallery.mirror
  if (mirror === null) throw new Error('the report helper must carry a Mirror check')
  return {
    ...base,
    gallery: {
      officialTotal: base.gallery.officialTotal,
      newSinceLastRun: base.gallery.newSinceLastRun,
      newFiles: base.gallery.newFiles,
      firstRun: base.gallery.firstRun,
      mirror: {
        missingFromDisk: mirror.missingFromDisk,
        extraOnDisk: mirror.extraOnDisk,
      },
    },
    ...over,
  }
}

/**
 * A report as a log written before #161 carries it: the same Run, plus the keys
 * the writer has since retired. The leak is empty because #76 had already
 * stopped producing one; the counters and `coverage` are the browser era's.
 */
function oldReport(over: Partial<ParsedRunReport> = {}): ParsedRunReport {
  return {
    ...report(),
    discovery: {
      ...report().discovery,
      stableRounds: 6,
      totalIdleSec: 60,
      domCount: 75,
      thumbnailsClicked: 15,
      coverage: 0.0446,
    },
    siteAssets: { count: 1, urls: ['https://re.bluepoch.com/home/detail.html'] },
    defects: oldDefects(),
    ...over,
  }
}

function stateOf(over: Partial<GalleryState> = {}): GalleryState {
  return {
    version: 1,
    ids: [1012, 1013],
    names: ['1012.jpg', '1013.jpg'],
    asserted: [],
    updatedAt: '2026-10-18T01:07:09.045Z',
    runId: RUN_ID,
    ...over,
  }
}

/** A report for a Run whose Gallery list call failed: both checks are `null`. */
function unchecked(over: Partial<RunReport> = {}): RunReport {
  return report({
    gallery: {
      officialTotal: null,
      newSinceLastRun: null,
      newFiles: [],
      firstRun: false,
      everListed: null,
      mirror: null,
    },
    defects: defects({ mirrorGap: null, siteAssetFalsePositive: null }),
    ...over,
  })
}

function present(): true {
  return true
}

describe('parseRunReport', () => {
  it('finds the Run report among the log records, wherever it sits', () => {
    const log = [
      metaLine(RUN_ID),
      JSON.stringify({
        level: 30,
        type: 'discovery_script',
        path: 'C:/repo/.run-cache/run-discovery.generated.js',
        written: false,
        msg: 'discovery script copy reused',
      }),
      JSON.stringify({ level: 30, msg: '0. Preparing fresh browser session...' }),
      JSON.stringify({ level: 30, msg: '   Session cleared.' }),
      reportLine(report()),
      JSON.stringify({ level: 30, msg: 'done' }),
    ].join(EOL)

    const parsed = parseRunReport(log)
    expect(parsed).not.toBeNull()
    expect(parsed?.runId).toBe(RUN_ID)
    expect(parsed?.type).toBe('run_report')
    // The whole record, not a re-summary: the verdict cannot disagree with the log.
    expect(parsed?.defects).toEqual(defects())
    expect(parsed?.gallery.newFiles).toEqual(NEW_FILES)
  })

  it('keeps the retired keys a log written before #161 carries', () => {
    const parsed = parseRunReport([metaLine(RUN_ID), reportLine(oldReport())].join(EOL))

    expect(parsed).not.toBeNull()
    expect(parsed?.siteAssets).toEqual({
      count: 1,
      urls: ['https://re.bluepoch.com/home/detail.html'],
    })
    expect(parsed?.defects.discoveryLeak).toEqual({ count: 0, urls: [] })
    expect(parsed?.discovery.coverage).toBe(0.0446)
  })

  it('reads a report written after #161 without the retired keys', () => {
    const parsed = parseRunReport([metaLine(RUN_ID), reportLine(report())].join(EOL))

    expect(parsed).not.toBeNull()
    expect(parsed).not.toHaveProperty('siteAssets')
    expect(parsed?.defects).not.toHaveProperty('discoveryLeak')
    expect(parsed?.discovery).not.toHaveProperty('coverage')
  })

  it('reads the ever-listed count and the retired buckets a new report carries', () => {
    const record = report()
    const parsed = parseRunReport([metaLine(RUN_ID), reportLine(record)].join(EOL))

    expect(parsed).not.toBeNull()
    expect(parsed?.gallery.everListed).toBe(record.gallery.everListed)
    expect(parsed?.gallery.mirror?.retiredOnDisk).toEqual(record.gallery.mirror?.retiredOnDisk)
    expect(parsed?.gallery.mirror?.retiredMissingFromDisk).toEqual(
      record.gallery.mirror?.retiredMissingFromDisk,
    )
  })

  it('keeps reading a log written before the archive keys existed', () => {
    const base = report()
    const legacy = {
      ...base,
      gallery: {
        officialTotal: base.gallery.officialTotal,
        newSinceLastRun: base.gallery.newSinceLastRun,
        newFiles: base.gallery.newFiles,
        firstRun: base.gallery.firstRun,
        mirror: {
          missingFromDisk: { count: 0, files: [] },
          extraOnDisk: { count: 2, files: ['retired.jpg', 'stray.jpg'] },
        },
      },
      defects: defects({ mirrorGap: { missing: 0, extra: 2 } }),
    }
    const parsed = parseRunReport([metaLine(RUN_ID), JSON.stringify(legacy)].join(EOL))

    expect(parsed).not.toBeNull()
    expect(parsed?.gallery).not.toHaveProperty('everListed')
    expect(parsed?.gallery.mirror).not.toHaveProperty('retiredOnDisk')
    expect(parsed?.gallery.mirror).not.toHaveProperty('retiredMissingFromDisk')

    // The old log still yields the verdict it always produced.
    const verdict = assessRun(parsed, stateOf(), present)
    expect(verdict.verdict).toBe('explained')
    expect(verdict.explained).toEqual([{ kind: 'mirror-gap-extra', count: 2 }])
    // No retired bucket was recorded, so the old log cannot prove that either
    // extra is retired art; both are named as unknown.
    expect(verdict.unknownOnDisk).toEqual(['retired.jpg', 'stray.jpg'])
  })

  it('reads an ever-listed count on its own, even when it is null', () => {
    const base = report()
    if (base.gallery.mirror === null) throw new Error('the report helper must carry a Mirror check')
    const record = {
      ...base,
      gallery: {
        ...base.gallery,
        everListed: null,
        mirror: {
          missingFromDisk: base.gallery.mirror.missingFromDisk,
          extraOnDisk: base.gallery.mirror.extraOnDisk,
        },
      },
    }
    const parsed = parseRunReport([metaLine(RUN_ID), JSON.stringify(record)].join(EOL))

    expect(parsed).not.toBeNull()
    expect(parsed?.gallery.everListed).toBeNull()
    expect(parsed?.gallery.mirror).not.toHaveProperty('retiredOnDisk')
  })

  it('reads a retired bucket recorded on its own', () => {
    const base = report()
    if (base.gallery.mirror === null) throw new Error('the report helper must carry a Mirror check')
    const record = {
      ...base,
      gallery: {
        officialTotal: base.gallery.officialTotal,
        newSinceLastRun: base.gallery.newSinceLastRun,
        newFiles: base.gallery.newFiles,
        firstRun: base.gallery.firstRun,
        mirror: {
          missingFromDisk: base.gallery.mirror.missingFromDisk,
          extraOnDisk: base.gallery.mirror.extraOnDisk,
          retiredOnDisk: { count: 1, files: ['978_retired.jpg'] },
        },
      },
    }
    const parsed = parseRunReport([metaLine(RUN_ID), JSON.stringify(record)].join(EOL))

    expect(parsed).not.toBeNull()
    expect(parsed?.gallery.mirror?.retiredOnDisk).toEqual({
      count: 1,
      files: ['978_retired.jpg'],
    })
    expect(parsed?.gallery.mirror).not.toHaveProperty('retiredMissingFromDisk')
  })

  it('reads a failure that carries its class and a group grouped by that class', () => {
    const failure: DownloadFailure = {
      url: 'https://cdn/1012.jpg',
      class: 'network',
      reason: 'TypeError: fetch failed',
      retried: false,
    }
    const record = report({
      download: {
        ...report().download,
        failed: 1,
        failureGroups: [{ class: 'network', count: 1 }],
        failures: [failure],
      },
      failures: [failure],
    })

    const parsed = parseRunReport([metaLine(RUN_ID), reportLine(record)].join(EOL))

    expect(parsed).not.toBeNull()
    expect(parsed?.failures).toEqual([failure])
    expect(parsed?.download.failures).toEqual([failure])
    expect(parsed?.download.failureGroups).toEqual([{ class: 'network', count: 1 }])
  })

  it('reads the class a failed write carries', () => {
    const failure: DownloadFailure = {
      url: 'https://cdn/1012.jpg',
      class: 'write',
      reason: 'Error: ENOSPC: no space left on device',
      retried: false,
    }
    const record = report({
      download: {
        ...report().download,
        failed: 1,
        failureGroups: [{ class: 'write', count: 1 }],
        failures: [failure],
      },
      failures: [failure],
    })

    const parsed = parseRunReport([metaLine(RUN_ID), reportLine(record)].join(EOL))

    expect(parsed).not.toBeNull()
    expect(parsed?.failures).toEqual([failure])
    expect(parsed?.download.failureGroups).toEqual([{ class: 'write', count: 1 }])
  })

  it('keeps reading a log written before the failure class existed', () => {
    const failures: ParsedFailure[] = [
      {
        url: 'https://cdn/missing.jpg',
        status: 404,
        reason: 'HTTP 404',
        retried: false,
      },
      {
        url: 'https://cdn/reset.jpg',
        reason: 'TypeError: fetch failed',
        retried: true,
      },
    ]
    const base = report()
    const record = {
      ...base,
      download: {
        ...base.download,
        failed: failures.length,
        persistentFailures: 1,
        failureGroups: [{ status: '404', count: 1 }],
        failures,
      },
      defects: defects({ persistentFailures: 1 }),
      failures,
    }

    const parsed = parseRunReport([metaLine(RUN_ID), JSON.stringify(record)].join(EOL))

    expect(parsed).not.toBeNull()
    expect(parsed?.failures).toEqual(failures)
    expect(parsed?.failures[0]).not.toHaveProperty('class')
    expect(parsed?.failures[1]).not.toHaveProperty('class')
    expect(parsed?.download.failureGroups).toEqual([{ status: '404', count: 1 }])

    // The class is optional in the reader: a log without it still yields a
    // verdict, and its persistent failure is still a defect.
    const verdict = assessRun(parsed, stateOf(), present)
    expect(verdict.reportPresent).toBe(true)
    expect(verdict.verdict).toBe('defect')
  })

  it('refuses a log that stops before its Run report', () => {
    const log = [
      metaLine(RUN_ID),
      JSON.stringify({ level: 30, msg: '5. Downloading images...' }),
    ].join(EOL)

    expect(parseRunReport(log)).toBeNull()
  })

  it('refuses a truncated final line rather than throwing', () => {
    const log = [metaLine(RUN_ID), '{"level":30,"msg":"partial line that never fin'].join(EOL)

    expect(parseRunReport(log)).toBeNull()
  })

  it('refuses empty input and a run_report record it cannot trust', () => {
    expect(parseRunReport('')).toBeNull()
    expect(parseRunReport('not a log at all')).toBeNull()

    // A run_meta or an ordinary record is not a report.
    expect(parseRunReport([metaLine(RUN_ID), '{"level":30,"msg":"hi"}'].join(EOL))).toBeNull()

    // A record that claims to be a report but is missing its metrics is refused,
    // the way the Gallery list parser refuses an untrustworthy payload.
    const broken = { ...report(), download: undefined }
    expect(parseRunReport(JSON.stringify(broken))).toBeNull()
  })
})

describe('logRunIdOf', () => {
  it('reads the Run out of a Run log filename, with either prefix', () => {
    // The current writer's name.
    expect(logRunIdOf('run-2026-10-18T01-03-31.jsonl')).toBe('2026-10-18T01-03-31')
    // The name every log already on disk carries: read permanently, never
    // renamed (ADR 0007 keeps the log the audit trail).
    expect(logRunIdOf('save-wallpapers-2026-10-18T01-03-31.jsonl')).toBe('2026-10-18T01-03-31')
  })

  it('returns null for a name that is not a Run log', () => {
    expect(logRunIdOf('save-wallpapers.jsonl')).toBeNull()
    expect(logRunIdOf('run.jsonl')).toBeNull()
    expect(logRunIdOf('run-.jsonl')).toBeNull()
    expect(logRunIdOf('notes.jsonl')).toBeNull()
    expect(logRunIdOf('run-2026-10-18T01-03-31.jsonl.bak')).toBeNull()
    expect(logRunIdOf('save-wallpapers-2026-10-18T01-03-31.jsonl.bak')).toBeNull()
    // Only a whole-name match counts: the runId is not plucked out of anything
    // that merely contains a prefix.
    expect(logRunIdOf('my-run-2026-10-18T01-03-31.jsonl')).toBeNull()
  })
})

describe('runReportRecordPresent', () => {
  it('is true when the log carries a Run report this command can read', () => {
    expect(runReportRecordPresent([metaLine(RUN_ID), reportLine(report())].join(EOL))).toBe(true)
  })

  it('is true for a Run report written to an older contract', () => {
    // The shape `logs/` holds from before 2026-09-15: the pre-ADR-0006 gallery
    // block and only five defect classes. The schema refuses it — there is no
    // Mirror gap and no Site asset check to read — so the record's mere presence
    // is what stops the CLI reporting a report that is there as a missing one.
    const older = {
      ...report(),
      discovery: { ...report().discovery, coverage: undefined },
      gallery: {
        officialTotal: 999,
        previousOfficialTotal: 998,
        newSinceLastRun: 1,
        firstRun: false,
      },
      defects: {
        discoveryLeak: { count: 0, urls: [] },
        nonConverged: false,
        emptyResult: false,
        persistentFailures: 0,
        emptyFiles: [],
      },
    }
    const text = [metaLine(RUN_ID), JSON.stringify(older)].join(EOL)

    expect(parseRunReport(text)).toBeNull()
    expect(runReportRecordPresent(text)).toBe(true)
  })

  it('is false when no line claims to be a Run report', () => {
    const text = [metaLine(RUN_ID), '{"level":30,"msg":"hi"}'].join(EOL)

    expect(runReportRecordPresent(text)).toBe(false)
  })

  it('is false when the only candidate line is unreadable', () => {
    expect(runReportRecordPresent('{"type":"run_report","runId":')).toBe(false)
  })
})

describe('assessRun', () => {
  it('calls a clean Run clean', () => {
    const verdict = assessRun(report(), stateOf(), present)

    expect(verdict.verdict).toBe('clean')
    expect(verdict.runId).toBe(RUN_ID)
    expect(verdict.reportPresent).toBe(true)
    expect(verdict.stateMatchesReport).toBe(true)
    expect(verdict.missingOnDisk).toEqual([])
    expect(verdict.explained).toEqual([])
  })

  it('names a missing Run report a defect rather than a failed Run', () => {
    const verdict = assessRun(null, stateOf(), present, RUN_ID)

    expect(verdict.verdict).toBe('defect')
    expect(verdict.runId).toBeNull()
    expect(verdict.reportPresent).toBe(false)
    // The Gallery state still answers "did the Run finish?" — the fact that
    // separates a lost report from a Run that never got there.
    expect(verdict.stateMatchesReport).toBe(true)
    expect(verdict.defects).toBeNull()
    expect(verdict.explained).toEqual([])
  })

  it('still tells a lost report from a Run that never got there', () => {
    const lost = assessRun(null, stateOf(), present, RUN_ID)
    expect(lost.stateMatchesReport).toBe(true)

    const neverFinished = assessRun(null, stateOf({ runId: 'older-run' }), present, RUN_ID)
    expect(neverFinished.stateMatchesReport).toBe(false)

    const noState = assessRun(null, null, present, RUN_ID)
    expect(noState.stateMatchesReport).toBeNull()
  })

  it('cannot claim the Run finished when the log name is unreadable', () => {
    // No log Run to compare against, so the state is not evidence either way.
    expect(assessRun(null, stateOf(), present).stateMatchesReport).toBe(false)
  })

  it('checks the claimed new files through the probe', () => {
    const rejected = '1023_def.png'
    const probe: Mock<FileProbe> = vi.fn<FileProbe>(
      (filename: string): boolean => filename !== rejected,
    )

    const verdict = assessRun(report(), stateOf(), probe)

    // Asserted through what the verdict decides, not how it consults the probe.
    expect(verdict.missingOnDisk).toEqual([rejected])
    expect(verdict.verdict).toBe('defect')
  })

  it('distinguishes a mismatched Gallery state from an unreadable one', () => {
    const mismatched = assessRun(report(), stateOf({ runId: 'some-other-run' }), present)
    expect(mismatched.stateMatchesReport).toBe(false)
    expect(mismatched.verdict).toBe('defect')

    const unreadable = assessRun(report(), null, present)
    expect(unreadable.stateMatchesReport).toBeNull()
    expect(unreadable.verdict).toBe('defect')
  })

  it('explains an older log\u2019s discovery leak wholly accounted for by the Site asset list', () => {
    const leak = 'https://re.bluepoch.com/home/detail.html'
    const verdict = assessRun(
      // Through the reader, not around it: the retired keys must survive the
      // parse for the explained class to work on a log that is already on disk.
      parseRunReport(
        reportLine(
          oldReport({
            siteAssets: { count: 2, urls: [leak, 'https://hm.baidu.com/hm.gif?rnd=1'] },
            defects: oldDefects({ discoveryLeak: { count: 1, urls: [leak] } }),
          }),
        ),
      ),
      stateOf(),
      present,
    )

    expect(verdict.verdict).toBe('explained')
    // Structured, not a sentence: the check command's printer lays it out in English.
    expect(verdict.explained).toEqual([{ kind: 'discovery-leak', urls: [leak] }])
  })

  it('treats a leak URL absent from the Site asset list as a defect', () => {
    const verdict = assessRun(
      oldReport({
        defects: oldDefects({
          discoveryLeak: { count: 1, urls: ['https://cdn/PICTURE/20260907/1012.jpg'] },
        }),
      }),
      stateOf(),
      present,
    )

    expect(verdict.verdict).toBe('defect')
    expect(verdict.explained).toEqual([])
  })

  it('treats a leak whose URLs are only partly in the Site asset list as a defect', () => {
    const accounted = 'https://re.bluepoch.com/home/detail.html'
    const verdict = assessRun(
      oldReport({
        siteAssets: { count: 1, urls: [accounted] },
        defects: oldDefects({
          discoveryLeak: { count: 2, urls: [accounted, 'https://cdn/PICTURE/20260907/1012.jpg'] },
        }),
      }),
      stateOf(),
      present,
    )

    expect(verdict.verdict).toBe('defect')
    expect(verdict.explained).toEqual([])
  })

  it('explains extra files on the Mirror and defects on missing ones', () => {
    const extras = ['stray-a.jpg', 'stray-b.jpg', 'stray-c.jpg']
    const extra = assessRun(
      reportWithMirror(mirrorOf({ extraOnDisk: { count: 3, files: extras } }), {
        defects: defects({ mirrorGap: { missing: 0, extra: 3 } }),
      }),
      stateOf(),
      present,
    )
    expect(extra.verdict).toBe('explained')
    expect(extra.explained).toEqual([{ kind: 'mirror-gap-extra', count: 3 }])
    expect(extra.unknownOnDisk).toEqual(extras)

    const missing = assessRun(
      reportWithMirror(
        mirrorOf({ missingFromDisk: { count: 2, files: ['missing-a.jpg', 'missing-b.jpg'] } }),
        { defects: defects({ mirrorGap: { missing: 2, extra: 0 } }) },
      ),
      stateOf(),
      present,
    )
    expect(missing.verdict).toBe('defect')
    expect(missing.explained).toEqual([])
  })

  it('calls a Run clean when every extra on disk is a retired entry', () => {
    const retired = '978_retired.jpg'
    const verdict = assessRun(
      reportWithMirror(
        mirrorOf({
          extraOnDisk: { count: 1, files: [retired] },
          retiredOnDisk: { count: 1, files: [retired] },
        }),
        { defects: defects({ mirrorGap: { missing: 0, extra: 1 } }) },
      ),
      stateOf(),
      present,
    )

    expect(verdict.verdict).toBe('clean')
    expect(verdict.explained).toEqual([])
    expect(verdict.unknownOnDisk).toEqual([])
  })

  it('names only the unknown extra files when some extra files are retired', () => {
    const retired = '978_retired.jpg'
    const strays = ['stray-a.jpg', 'stray-b.jpg']
    const verdict = assessRun(
      reportWithMirror(
        mirrorOf({
          extraOnDisk: { count: 3, files: [retired, ...strays] },
          retiredOnDisk: { count: 1, files: [retired] },
        }),
        { defects: defects({ mirrorGap: { missing: 0, extra: 3 } }) },
      ),
      stateOf(),
      present,
    )

    expect(verdict.verdict).toBe('explained')
    // The explained count is the unknown bucket, not the total extra count.
    expect(verdict.explained).toEqual([{ kind: 'mirror-gap-extra', count: 2 }])
    expect(verdict.unknownOnDisk).toEqual(strays)
  })

  it('cannot call an old log with extras clean when no retired bucket was recorded', () => {
    const stray = 'stray.jpg'
    const legacy = legacyReport({
      gallery: {
        officialTotal: 1010,
        newSinceLastRun: 2,
        newFiles: NEW_FILES,
        firstRun: false,
        mirror: {
          missingFromDisk: { count: 0, files: [] },
          extraOnDisk: { count: 1, files: [stray] },
        },
      },
      defects: defects({ mirrorGap: { missing: 0, extra: 1 } }),
    })

    const verdict = assessRun(legacy, stateOf(), present)

    expect(verdict.verdict).toBe('explained')
    expect(verdict.explained).toEqual([{ kind: 'mirror-gap-extra', count: 1 }])
    expect(verdict.unknownOnDisk).toEqual([stray])
  })

  it('keeps an old clean log clean', () => {
    const verdict = assessRun(legacyReport(), stateOf(), present)

    expect(verdict.verdict).toBe('clean')
    expect(verdict.explained).toEqual([])
    expect(verdict.unknownOnDisk).toEqual([])
  })

  it('never lets a null mirror gap or a null Site asset check read as clean', () => {
    const verdict = assessRun(unchecked(), stateOf(), present)

    expect(verdict.defects?.mirrorGap).toBeNull()
    expect(verdict.defects?.siteAssetFalsePositive).toBeNull()
    // Not checked is not the same as checked-and-clean.
    expect(verdict.verdict).toBe('defect')
  })

  it('refuses a report whose Mirror gap and Site asset check disagree', () => {
    // One of the pair `null` and the other not is a record this repo never
    // writes; accepting it could let a half-checked Run read clean.
    expect(parseRunReport(reportLine(report({ defects: defects({ mirrorGap: null }) })))).toBeNull()
  })

  it.each<[string, RunDefects]>([
    ['nonConverged', defects({ nonConverged: true })],
    ['emptyResult', defects({ emptyResult: true })],
    ['persistentFailures', defects({ persistentFailures: 1 })],
    ['emptyFiles', defects({ emptyFiles: ['a.jpg'] })],
    [
      'siteAssetFalsePositive',
      defects({ siteAssetFalsePositive: { count: 1, urls: ['https://cdn/x.jpg'] } }),
    ],
    ['gallerySourceUnavailable', defects({ gallerySourceUnavailable: true })],
  ])('calls %s a defect on its own', (_name, reported) => {
    const verdict = assessRun(report({ defects: reported }), stateOf(), present)

    expect(verdict.verdict).toBe('defect')
    expect(verdict.explained).toEqual([])
  })

  it('reports the Run report\u2019s defect block verbatim', () => {
    const reported = oldDefects({
      discoveryLeak: { count: 1, urls: ['https://re.bluepoch.com/home/detail.html'] },
      persistentFailures: 2,
      mirrorGap: { missing: 1, extra: 3 },
    })
    const verdict = assessRun(
      oldReport({ defects: reported, siteAssets: { count: 0, urls: [] } }),
      stateOf(),
      present,
    )

    expect(verdict.defects).toBe(reported)
  })

  it('reads a Run with no Gallery numbers as a defect, not as zero', () => {
    const verdict = assessRun(unchecked(), stateOf(), present)

    expect(verdict.verdict).toBe('defect')
    expect(verdict.explained).toEqual([])
  })

  it('names the routine classes it detected without fewer defects reading as clean', () => {
    const leak = 'https://re.bluepoch.com/home/detail.html'
    const extras = ['retired.jpg', 'stray-a.jpg', 'stray-b.jpg']
    const verdict = assessRun(
      oldReport({
        siteAssets: { count: 1, urls: [leak] },
        gallery: {
          ...report().gallery,
          mirror: mirrorOf({ extraOnDisk: { count: 3, files: extras } }),
        },
        defects: oldDefects({
          discoveryLeak: { count: 1, urls: [leak] },
          mirrorGap: { missing: 0, extra: 3 },
          emptyResult: true,
        }),
      }),
      stateOf(),
      present,
    )

    expect(verdict.verdict).toBe('defect')
    expect(verdict.explained).toEqual([
      { kind: 'discovery-leak', urls: [leak] },
      { kind: 'mirror-gap-extra', count: 3 },
    ])
    expect(verdict.unknownOnDisk).toEqual(extras)
  })
})
