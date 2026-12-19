// ── VerdictService: the newest Run's verdict, read from real files ──
//
// The check command's use case answers one question — was the newest Run clean —
// from the newest Run log, the Gallery state and the Mirror's file probe. The
// pure verdict (`src/core/report/run-log.ts`) is tested beside its own module;
// this test pins the service's half: which log it reads, what it reads out of
// it, and that its answer is the three-state verdict the command exits on.
//
// The report lines come from the committed Run log fixture, so the service is
// exercised against the shape a Run actually writes rather than a hand-built
// object. The three readings the runbook insists on each get a case: a clean
// Run, an explained one, and the two ways a log can fail to produce a report.

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { Bootstrapped, LoadedConfig } from '../../../../src/application/bootstrap.js'
import { checkNewestRun } from '../../../../src/application/services/verdict.service.js'
import {
  readGalleryState,
  writeGalleryState,
} from '../../../../src/infrastructure/storage/gallery-state-file.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..')
const FIXTURES = path.join(REPO_ROOT, 'tests', 'src', 'core', 'report', 'fixtures')

/** The Run the committed fixture is about. */
const FIXTURE_RUN_ID = '2026-10-21T09-00-00'

/** One Run the fixture is not about: the log the pick must not read. */
const OLDER_RUN_ID = '2026-10-20T09-00-00'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

/** A temporary installation with its two roots named, but nothing created in them. */
function installation(prefix: string): { root: string; dataRoot: string; config: LoadedConfig } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  roots.push(root)
  const appRoot = path.join(root, 'app')
  const dataRoot = path.join(root, 'data')
  fs.mkdirSync(appRoot)
  return { root, dataRoot, config: configFor(appRoot, dataRoot) }
}

/** The configuration the check needs, built without reading `.env` or a data layout. */
function configFor(appRoot: string, dataRoot: string): LoadedConfig {
  return {
    appRoot,
    dataRoot,
    imagesDirSetting: 'images',
    logDirSetting: 'logs',
    imagesDir: path.join(dataRoot, 'images'),
    logDir: path.join(dataRoot, 'logs'),
    galleryStateFile: path.join(dataRoot, 'images', '.gallery-state.json'),
    baseOrigin: 'https://re.bluepoch.com',
    batchSize: 4,
    galleryListUrl: 'https://re.bluepoch.com/activity/official/websites/picture/query',
    userAgent: 'test-agent',
    logLevel: undefined,
    notice: null,
  }
}

/**
 * What the entry hands the service: the configuration, the storage and the
 * migration. The check never asks for the Mirror's size — that field of the same
 * storage object serves the run entry — so it is `null` here.
 */
function bootstrappedOf(config: LoadedConfig): Bootstrapped {
  return {
    config,
    storage: { readGalleryState, writeGalleryState, mirrorSizeBytes: async () => null },
    migrated: [],
  }
}

/** The report the committed fixture log carries, parsed as data. */
function fixtureReport(): Record<string, unknown> {
  const text = fs.readFileSync(path.join(FIXTURES, 'new-run-log.jsonl'), 'utf8')
  const line = text.split(/\r?\n/).find(record => record.includes('"run_report"'))
  if (line === undefined) throw new Error('the fixture log carries no run_report')
  const parsed: unknown = JSON.parse(line)
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('the fixture run_report is not an object')
  }
  return { ...parsed }
}

/** Whether a parsed value is a JSON object rather than a primitive or an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A JSON object field of a parsed record, refusing a fixture that does not carry it. */
function recordField(parent: Record<string, unknown>, field: string): Record<string, unknown> {
  const value = parent[field]
  if (!isRecord(value)) throw new Error(`the fixture run_report has no ${field} object`)
  return value
}

/** Write one Run log: its `run_meta` line, then the given report when there is one. */
function writeRunLog(
  config: LoadedConfig,
  runId: string,
  report: Record<string, unknown> | null,
): void {
  fs.mkdirSync(config.logDir, { recursive: true })
  const lines = [
    JSON.stringify({
      level: 30,
      time: 1792573200000,
      type: 'run_meta',
      runId,
      startedAt: '2026-10-21T09:00:00.000Z',
      config: {},
      msg: 'run started',
    }),
  ]
  if (report !== null) lines.push(JSON.stringify({ ...report, msg: 'run report' }))
  fs.writeFileSync(path.join(config.logDir, `run-${runId}.jsonl`), `${lines.join('\n')}\n`)
}

/** The Gallery state a finished Run leaves, naming that Run. */
async function writeState(config: LoadedConfig, runId: string): Promise<void> {
  fs.mkdirSync(config.imagesDir, { recursive: true })
  await writeGalleryState(config.galleryStateFile, {
    version: 1,
    ids: [1011, 1012],
    names: ['1011.jpg', '1012.jpg'],
    asserted: [],
    updatedAt: '2026-10-21T09:00:02.500Z',
    runId,
  })
}

describe('VerdictService', () => {
  it('reads the newest Run log and answers clean when its state and files agree', async () => {
    const { config } = installation('verdict-clean-')
    // The older log is a Run that never reached its last step: reading it would
    // answer defect, so the clean answer proves the pick took the newer log.
    writeRunLog(config, OLDER_RUN_ID, null)
    writeRunLog(config, FIXTURE_RUN_ID, fixtureReport())
    await writeState(config, FIXTURE_RUN_ID)
    // The report claims 1012.jpg as new, so the probe must find it non-empty.
    fs.writeFileSync(path.join(config.imagesDir, '1012.jpg'), 'wallpaper')

    const check = await checkNewestRun(bootstrappedOf(config))

    expect(check.reading).toMatchObject({ kind: 'text' })
    if (check.reading.kind !== 'text') throw new Error('the newest Run log was not read')
    expect(path.basename(check.reading.file)).toBe(`run-${FIXTURE_RUN_ID}.jsonl`)
    expect(check.recordPresent).toBe(true)
    expect(check.report?.runId).toBe(FIXTURE_RUN_ID)
    expect(check.stateRunId).toBe(FIXTURE_RUN_ID)
    expect(check.verdict).toMatchObject({
      verdict: 'clean',
      runId: FIXTURE_RUN_ID,
      reportPresent: true,
      stateMatchesReport: true,
      missingOnDisk: [],
      explained: [],
    })
  })

  it('calls a routine Mirror gap explained, not a defect', async () => {
    const { config } = installation('verdict-explained-')
    const report = fixtureReport()
    recordField(recordField(report, 'gallery'), 'mirror').extraOnDisk = {
      count: 2,
      files: ['retired-a.jpg', 'retired-b.jpg'],
    }
    recordField(report, 'defects').mirrorGap = { missing: 0, extra: 2 }
    writeRunLog(config, FIXTURE_RUN_ID, report)
    await writeState(config, FIXTURE_RUN_ID)
    fs.writeFileSync(path.join(config.imagesDir, '1012.jpg'), 'wallpaper')

    const check = await checkNewestRun(bootstrappedOf(config))

    expect(check.verdict.verdict).toBe('explained')
    expect(check.verdict.explained).toEqual([{ kind: 'mirror-gap-extra', count: 2 }])
    // The fixture records no retired bucket, so both extra files are unknown.
    expect(check.verdict.unknownOnDisk).toEqual(['retired-a.jpg', 'retired-b.jpg'])
  })

  it('answers clean when every extra on disk is a retired entry', async () => {
    const { config } = installation('verdict-retired-clean-')
    const report = fixtureReport()
    const mirror = recordField(recordField(report, 'gallery'), 'mirror')
    mirror.extraOnDisk = { count: 1, files: ['978_retired.jpg'] }
    mirror.retiredOnDisk = { count: 1, files: ['978_retired.jpg'] }
    // The writer records both retired buckets; the reader accepts each on its own.
    mirror.retiredMissingFromDisk = { count: 0, files: [] }
    recordField(report, 'defects').mirrorGap = { missing: 0, extra: 1 }
    writeRunLog(config, FIXTURE_RUN_ID, report)
    await writeState(config, FIXTURE_RUN_ID)
    fs.writeFileSync(path.join(config.imagesDir, '1012.jpg'), 'wallpaper')
    fs.writeFileSync(path.join(config.imagesDir, '978_retired.jpg'), 'wallpaper')

    const check = await checkNewestRun(bootstrappedOf(config))

    expect(check.verdict.verdict).toBe('clean')
    expect(check.verdict.explained).toEqual([])
    expect(check.verdict.unknownOnDisk).toEqual([])
  })

  it('answers defect with no report when the log directory holds no Run', async () => {
    const { config } = installation('verdict-none-')

    const check = await checkNewestRun(bootstrappedOf(config))

    expect(check.reading).toEqual({ kind: 'none' })
    expect(check.report).toBeNull()
    expect(check.recordPresent).toBe(false)
    expect(check.stateRunId).toBeNull()
    expect(check.verdict).toMatchObject({
      verdict: 'defect',
      runId: null,
      reportPresent: false,
      stateMatchesReport: null,
    })
  })

  it('tells a lost report from a Run that never finished, using the log’s own name', async () => {
    const { config } = installation('verdict-lost-report-')
    // The log stops before its last step; the Gallery state names this Run, so
    // the Run finished and only the report is lost — a defect in the log, and
    // the state match is the fact that says which failure this is.
    writeRunLog(config, FIXTURE_RUN_ID, null)
    await writeState(config, FIXTURE_RUN_ID)

    const check = await checkNewestRun(bootstrappedOf(config))

    expect(check.reading).toMatchObject({ kind: 'text' })
    expect(check.report).toBeNull()
    expect(check.recordPresent).toBe(false)
    expect(check.verdict).toMatchObject({
      verdict: 'defect',
      reportPresent: false,
      stateMatchesReport: true,
      runId: null,
    })
  })
})
