// ── The wallpaper command, driven end to end against a stub origin (#143, #160, #181, #182) ──
//
// The command is the whole program — `pnpm wallpaper run` asks the Gallery list,
// downloads its Wallpapers, writes the Run log and ends it with the report;
// `pnpm wallpaper check` prints the newest Run's verdict — and nothing else in
// the suite starts it. This test starts `scripts/wallpaper.ts` as a real child
// process, through the `tsx` already in `node_modules`, with both injected roots
// pointed at a temporary directory and `BASE_ORIGIN` pointed at a stub HTTP
// server this test owns. No `.env` exists, no socket outside the loopback stub
// is reachable, and the pipeline's own modules are not mocked: the only thing
// faked is the site.
//
// What it pins is the seam the restructure must not lose: the command's exit
// code — 0 for a Run off the stub, 1 for a configuration or a data layout the
// program refuses — a Run log that carries the `run_report` and closes its Run
// events with it, and every Wallpaper the list named on disk in the Mirror. It
// also pins the two things the one command adds: `check` still answers from the
// Run log the Run wrote, and a bare `pnpm wallpaper` is refused instead of
// starting a Run. And it pins the one-Run-per-data-directory claim (#182): a
// second Run on the same root is refused while the first is held at the Gallery
// list, the first Run's log is the only file a refused start leaves, a killed
// holder releases the claim, two data roots do not conflict, and `check` takes
// no claim. It also pins the write-time image check (#181) where the owner meets
// it: the stub answers a Wallpaper request with a 200 that is not an image, the
// Run still reaches its report and exits 0, the report names the class, and no
// file took the Wallpaper's name.

import { Buffer } from 'node:buffer'
import type { ChildProcess } from 'node:child_process'
import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'

import { afterEach, describe, expect, it } from 'vitest'

import { newestRunLogPath } from '../../../../src/application/run-log-file.js'
import type { ParsedRunReport } from '../../../../src/core/report/run-log.js'
import { parseRunReport } from '../../../../src/core/report/run-log.js'
import { wallpaperNameOf } from '../../../../src/core/wallpaper-url.js'
import { GALLERY_LIST_PATH } from '../../../../src/infrastructure/config/config-read.js'
import { DATA_LAYOUT_VERSION } from '../../../../src/infrastructure/storage/data-layout.js'
import { readGalleryState } from '../../../../src/infrastructure/storage/gallery-state-file.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..')
/** The one command: `pnpm wallpaper <run|check>` runs this script with the subcommand. */
const WALLPAPER_COMMAND = path.join(REPO_ROOT, 'scripts', 'wallpaper.ts')
/** A committed Run log the check command can read back, with its Run's report. */
const FIXTURE_LOG = path.join(
  REPO_ROOT,
  'tests',
  'src',
  'core',
  'report',
  'fixtures',
  'new-run-log.jsonl',
)
/** The fixture's Run: its file name and the Gallery state that names it. */
const FIXTURE_RUN_ID = '2026-10-21T09-00-00'

/**
 * The configuration keys a child must not inherit from the machine running the
 * suite: every one of them would outrank the values this test injects.
 */
const CONFIG_KEYS = [
  'BASE_ORIGIN',
  'IMAGES_DIR',
  'LOG_DIR',
  'BATCH_SIZE',
  'USER_AGENT',
  'LOG_LEVEL',
]

/**
 * Two Wallpapers, with the bytes the Mirror must hold after the Run. Both are
 * real one-pixel images because a download is committed only if the write-time
 * check accepts it (#181): a text body would turn every positive case below
 * into the refusal case.
 */
const JPEG_ONE_PIXEL = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==',
  'base64',
)
const PNG_ONE_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
const WALLPAPERS = [
  { id: 1001, path: '/20261213/1001_crimson.jpg', bytes: JPEG_ONE_PIXEL },
  { id: 1002, path: '/20261213/1002_seraph.png', bytes: PNG_ONE_PIXEL },
] as const

/** A hung command is killed below the test's own limit, so its output is reported. */
const RUN_TIMEOUT_MS = 60_000

/** The roots, stub servers, commands and held responses every case cleans up. */
const roots: string[] = []
const servers: http.Server[] = []
/** Commands that have not closed; a failed test must not leave one running. */
const children = new Set<ChildProcess>()
/** Release functions for held stub responses, so a failed test unblocks its stub. */
const holds: (() => void)[] = []

afterEach(async () => {
  // Kill first: a live child holds its Run log open, and on Windows the root
  // cannot be removed under it.
  await Promise.all(
    [...children].map(
      child =>
        new Promise<void>(resolve => {
          if (child.exitCode !== null || child.signalCode !== null) {
            resolve()
            return
          }
          child.once('close', () => resolve())
          child.kill()
        }),
    ),
  )
  // A held request whose client died cannot be answered; unblock the stub
  // anyway so its close callback is not waiting on the gate.
  for (const release of holds.splice(0)) release()
  for (const server of servers.splice(0)) {
    await new Promise<void>(resolve => {
      server.close(() => resolve())
      // A killed child can leave a keep-alive socket; the close callback must
      // not wait on it.
      server.closeAllConnections()
    })
  }
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

/** Everything the stub was asked for, as `METHOD path`, in arrival order. */
interface Stub {
  origin: string
  requests: string[]
  /**
   * The first Gallery list response, held for a test that needs a Run in flight;
   * `null` when the stub answers immediately. `arrived` resolves once that
   * request reached the server, and `resolve` lets the response go.
   */
  heldList: HeldList | null
}

/** A promise a test resolves itself: the gate a held stub response waits on. */
interface Deferred {
  promise: Promise<void>
  resolve: () => void
}

/** A held first list response: the gate, and when its request has arrived. */
interface HeldList extends Deferred {
  arrived: Promise<void>
}

/** The placeholder `deferred()` starts with; the promise executor replaces it. */
function noop(): void {}

function deferred(): Deferred {
  let resolve = noop
  const promise = new Promise<void>(resolvePromise => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

interface StubOptions {
  /** Hold the first Gallery list response until the test releases it. */
  holdFirstList?: boolean
  /**
   * Answer this Wallpaper path with a 200 whose body is not an image — the
   * error page or interstitial a CDN can serve with a success status.
   */
  notAnImageAt?: string
}

/**
 * The site, faked. It answers the Gallery list with the exact payload shape
 * `src/core/source/re1999/gallery-schema.ts` validates (a wrong shape is refused, not
 * tolerated), and answers each Wallpaper URL with the bytes the Mirror must
 * later hold. It binds an ephemeral port on loopback only.
 */
function startStub(options: StubOptions = {}): Promise<Stub> {
  const requests: string[] = []
  const hold = options.holdFirstList === true ? deferred() : null
  const arrived = hold === null ? null : deferred()
  if (hold !== null) holds.push(hold.resolve)
  let holdUsed = false
  const server = http.createServer((request, response) => {
    requests.push(`${request.method ?? ''} ${request.url ?? ''}`)

    if (request.method === 'POST' && request.url === GALLERY_LIST_PATH) {
      // One request carries the whole gallery, in the site's own shape.
      request.resume()
      const answer = (): void => {
        try {
          const origin = `http://${request.headers.host ?? '127.0.0.1'}`
          const pageData = WALLPAPERS.map(wallpaper => ({
            id: wallpaper.id,
            // The real payload carries it; the schema deliberately ignores it.
            title: null,
            pictureUrl: `${origin}${wallpaper.path}`,
          }))
          response.writeHead(200, { 'content-type': 'application/json' })
          response.end(JSON.stringify({ code: 200, data: { total: pageData.length, pageData } }))
        } catch {
          // A killed client can make its response fail to write; the stub has
          // answered everything it can.
        }
      }
      if (hold !== null && arrived !== null && !holdUsed) {
        holdUsed = true
        arrived.resolve()
        void hold.promise.then(answer)
        return
      }
      answer()
      return
    }

    const wallpaper = WALLPAPERS.find(entry => entry.path === request.url)
    if (request.method === 'GET' && wallpaper !== undefined) {
      const notAnImage = options.notAnImageAt === request.url
      const body = notAnImage
        ? Buffer.from('<!doctype html><html><body>the CDN served an error page</body></html>')
        : Buffer.from(wallpaper.bytes)
      response.writeHead(200, {
        'content-type': notAnImage
          ? 'text/html'
          : wallpaper.path.endsWith('.png')
            ? 'image/png'
            : 'image/jpeg',
        'content-length': body.byteLength,
      })
      response.end(body)
      return
    }

    response.writeHead(404, { 'content-type': 'text/plain' })
    response.end('not found')
  })

  servers.push(server)
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('the stub server has no TCP address'))
        return
      }
      resolve({
        origin: `http://127.0.0.1:${address.port}`,
        requests,
        heldList:
          hold === null || arrived === null
            ? null
            : { promise: hold.promise, resolve: hold.resolve, arrived: arrived.promise },
      })
    })
  })
}

/** The held first-list gate, or a failure saying the stub was not asked to hold. */
function heldListOf(stub: Stub): HeldList {
  const held = stub.heldList
  if (held === null) throw new Error('the stub was started without a held first list request')
  return held
}

/** The child's environment: this machine's, minus everything that would win. */
function childEnvironment(overrides: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.startsWith('RE1999_')) delete env[key]
  }
  for (const key of CONFIG_KEYS) delete env[key]
  return { ...env, ...overrides }
}

interface CommandOutcome {
  /** The command's exit code; `null` when a signal ended it before it exited. */
  code: number | null
  /** Everything the child printed, for a failure's explanation. */
  output: string
}

/** A real command process, and the promise that settles when it closes. */
interface RunningCommand {
  child: ChildProcess
  outcome: Promise<CommandOutcome>
}

/**
 * Start the real command and keep the handle, so a test that needs the command
 * in flight can release or kill it while it is still running. The child writes
 * its stdout and stderr into `outputFile` rather than a pipe: the test keeps the
 * output for a failure message without making the spawn depend on piped stdio.
 */
function startCommand(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  outputFile: string,
): RunningCommand {
  const fd = fs.openSync(outputFile, 'w')
  let child: ChildProcess
  try {
    child = spawn(process.execPath, ['--import', 'tsx', WALLPAPER_COMMAND, ...args], {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', fd, fd],
      windowsHide: true,
    })
  } finally {
    fs.closeSync(fd)
  }
  children.add(child)

  const outcome = new Promise<CommandOutcome>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill()
      reject(
        new Error(
          `the wallpaper command did not exit within ${RUN_TIMEOUT_MS} ms\n${fs.readFileSync(outputFile, 'utf8')}`,
        ),
      )
    }, RUN_TIMEOUT_MS)
    child.once('error', error => {
      clearTimeout(timer)
      children.delete(child)
      reject(error)
    })
    child.once('close', code => {
      clearTimeout(timer)
      children.delete(child)
      resolve({ code, output: fs.readFileSync(outputFile, 'utf8') })
    })
  })
  return { child, outcome }
}

/** Start the real command and wait for it to close. */
async function runCommand(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  outputFile: string,
): Promise<CommandOutcome> {
  return startCommand(args, env, outputFile).outcome
}

/** A temporary installation: an empty application root and a data root of its own. */
interface Installation {
  appRoot: string
  dataRoot: string
  install: string
}

function installation(prefix: string): Installation {
  const install = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  roots.push(install)
  // An empty application root, so there is no `.env` to read.
  const appRoot = path.join(install, 'app')
  const dataRoot = path.join(install, 'data')
  fs.mkdirSync(appRoot)
  return { appRoot, dataRoot, install }
}

/** The environment for a Run of one installation against one stub origin. */
function runEnvironment(
  install: { appRoot: string; dataRoot: string },
  origin: string,
): NodeJS.ProcessEnv {
  return childEnvironment({
    RE1999_APP_ROOT: install.appRoot,
    RE1999_DATA_ROOT: install.dataRoot,
    BASE_ORIGIN: origin,
    LOG_LEVEL: 'info',
  })
}

/**
 * Run the command once against the stub and read the report its Run log carries:
 * the steps every archive case shares. Each case still seeds its own Mirror and
 * state before calling this and asserts the report it gets back.
 */
async function runAndReadReport(
  target: Installation,
  stub: Stub,
): Promise<{ report: ParsedRunReport; logFile: string }> {
  const outcome = await runCommand(
    ['run'],
    runEnvironment(target, stub.origin),
    path.join(target.install, 'child-output.log'),
  )
  if (outcome.code !== 0) {
    throw new Error(`the wallpaper command exited ${outcome.code}, not 0\n${outcome.output}`)
  }
  const logFile = await newestRunLogPath(path.join(target.dataRoot, 'logs'))
  if (logFile === null) throw new Error(`the Run wrote no log\n${outcome.output}`)
  const report = parseRunReport(fs.readFileSync(logFile, 'utf8'))
  if (report === null) {
    throw new Error(`the Run log carries no readable run_report\n${outcome.output}`)
  }
  return { report, logFile }
}

/**
 * Ask the check subcommand for the Run's verdict, require exit 0, and return
 * what it printed. The archive cases assert the verdict and ledger lines from it.
 */
async function checkRun(target: Installation, stub: Stub): Promise<string> {
  const check = await runCommand(
    ['check'],
    runEnvironment(target, stub.origin),
    path.join(target.install, 'check-output.log'),
  )
  if (check.code !== 0) {
    throw new Error(`the check subcommand exited ${check.code}, not 0\n${check.output}`)
  }
  return check.output
}

/** Whether a parsed value is a JSON object rather than a primitive or an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The JSONL Run log, one JSON object per line. */
function readJsonLines(file: string): Record<string, unknown>[] {
  return fs
    .readFileSync(file, 'utf8')
    .trimEnd()
    .split('\n')
    .map(line => {
      const parsed: unknown = JSON.parse(line)
      if (!isRecord(parsed)) throw new Error(`a Run log line is not a JSON object: ${line}`)
      return parsed
    })
}

describe('the wallpaper command as a real process', () => {
  it('downloads the listed Wallpapers and records run_report as its last Run event', async () => {
    const { appRoot, dataRoot, install } = installation('run-entry-')

    const stub = await startStub()
    const outcome = await runCommand(
      ['run'],
      childEnvironment({
        RE1999_APP_ROOT: appRoot,
        RE1999_DATA_ROOT: dataRoot,
        // The composition root reads the configuration once, so the child's
        // environment is where the origin comes from: this worktree has no
        // `.env`.
        BASE_ORIGIN: stub.origin,
        // Info is the level the report is logged at; the schema default (debug)
        // would also do, but a developer's own level must not decide the test.
        LOG_LEVEL: 'info',
      }),
      path.join(install, 'child-output.log'),
    )

    // 1. The process's own verdict; a non-zero exit carries the child's own
    //    output into the failure, so the test never just says "expected 1".
    if (outcome.code !== 0) {
      throw new Error(`the wallpaper command exited ${outcome.code}, not 0\n${outcome.output}`)
    }

    // 2. The Run log carries the report, readable by the production reader, and
    //    it says the Run read the list and saved every entry it named.
    const logFile = await newestRunLogPath(path.join(dataRoot, 'logs'))
    if (logFile === null) throw new Error(`the Run wrote no log\n${outcome.output}`)
    const logText = fs.readFileSync(logFile, 'utf8')
    const report = parseRunReport(logText)
    if (report === null) throw new Error(`the Run log carries no readable run_report\n${logText}`)
    expect(report.download).toMatchObject({
      total: WALLPAPERS.length,
      ok: WALLPAPERS.length,
      failed: 0,
    })
    expect(report.gallery).toMatchObject({ officialTotal: WALLPAPERS.length })
    expect(report.defects).toMatchObject({
      emptyResult: false,
      gallerySourceUnavailable: false,
      mirrorGap: { missing: 0, extra: 0 },
    })

    // The report is the Run's closing Run event: RunService writes it from its
    // report stage's last step, and only the terminal summary — untracked console
    // lines, not Run events — follows it into the same JSONL stream. The reader
    // says the report is not assumed to be the last line, so ordering is pinned
    // where it is meaningful: no Run event follows the report.
    const runEvents = readJsonLines(logFile).filter(record => typeof record.type === 'string')
    expect(runEvents.at(-1)).toMatchObject({ type: 'run_report' })

    // 3. The Wallpapers the list named are in the Mirror, with the stub's bytes.
    const imagesDir = path.join(dataRoot, 'images')
    for (const wallpaper of WALLPAPERS) {
      const name = wallpaperNameOf(wallpaper.path)
      expect(fs.existsSync(path.join(imagesDir, name)), `${name} must be in the Mirror`).toBe(true)
      expect(fs.readFileSync(path.join(imagesDir, name))).toEqual(wallpaper.bytes)
    }

    // The stub really served the list and every Wallpaper: the files above are
    // the ones this test's server answered, not anything the Run invented.
    expect(stub.requests).toContain(`POST ${GALLERY_LIST_PATH}`)
    for (const wallpaper of WALLPAPERS) {
      expect(stub.requests).toContain(`GET ${wallpaper.path}`)
    }

    // 4. The same command's `check` subcommand answers "clean" from that log.
    //    The Run's state names its run, every claimed new file is on disk (there
    //    are none on a first Run), and the stub run left no defect.
    const check = await runCommand(
      ['check'],
      childEnvironment({
        RE1999_APP_ROOT: appRoot,
        RE1999_DATA_ROOT: dataRoot,
        BASE_ORIGIN: stub.origin,
        LOG_LEVEL: 'info',
      }),
      path.join(install, 'check-output.log'),
    )
    if (check.code !== 0) {
      throw new Error(`the check subcommand exited ${check.code}, not 0\n${check.output}`)
    }
    expect(check.output).toContain('Verdict : clean')
    expect(check.output).toContain(`Run id : ${report.runId}`)

    const deep = () =>
      runCommand(
        ['check', '--deep'],
        childEnvironment({
          RE1999_APP_ROOT: appRoot,
          RE1999_DATA_ROOT: dataRoot,
          BASE_ORIGIN: stub.origin,
        }),
        path.join(install, 'deep.log'),
      )
    const clean = await deep()
    expect(clean.code).toBe(0)
    expect(clean.output).toContain('"verified":' + WALLPAPERS.length)
    fs.writeFileSync(path.join(imagesDir, wallpaperNameOf(WALLPAPERS[0].path)), 'damaged')
    const broken = await deep()
    expect(broken.code).toBe(1)
    expect(broken.output).toContain(wallpaperNameOf(WALLPAPERS[0].path))
  }, 120_000)

  it('repairs an empty Wallpaper file instead of skipping it, and says so once', async () => {
    const { appRoot, dataRoot, install } = installation('run-entry-repair-')
    // The owner's Mirror from an earlier Run: one Wallpaper's final name exists
    // but holds no bytes — the shape a killed write or an empty response leaves.
    const imagesDir = path.join(dataRoot, 'images')
    const repairedName = wallpaperNameOf(WALLPAPERS[0].path)
    fs.mkdirSync(imagesDir, { recursive: true })
    fs.writeFileSync(path.join(imagesDir, repairedName), '')

    const stub = await startStub()
    const outcome = await runCommand(
      ['run'],
      childEnvironment({
        RE1999_APP_ROOT: appRoot,
        RE1999_DATA_ROOT: dataRoot,
        BASE_ORIGIN: stub.origin,
        LOG_LEVEL: 'info',
      }),
      path.join(install, 'child-output.log'),
    )

    if (outcome.code !== 0) {
      throw new Error(`the wallpaper command exited ${outcome.code}, not 0\n${outcome.output}`)
    }

    const logFile = await newestRunLogPath(path.join(dataRoot, 'logs'))
    if (logFile === null) throw new Error(`the Run wrote no log\n${outcome.output}`)
    const report = parseRunReport(fs.readFileSync(logFile, 'utf8'))
    if (report === null) {
      throw new Error(`the Run log carries no readable run_report\n${outcome.output}`)
    }

    // The empty file was downloaded rather than stepped over: it is an `ok`
    // outcome where the skip used to report `skipped`, and the repaired Mirror
    // is clean by the time the report is written.
    expect(report.download).toMatchObject({ total: 2, ok: 2, skipped: 0, failed: 0 })
    expect(report.defects).toMatchObject({ mirrorGap: { missing: 0, extra: 0 } })
    expect(report.defects.emptyFiles).toEqual([])

    // The repair is visible: exactly one untracked warning (no `type`) names
    // the file it replaced.
    const repairedWarnings = readJsonLines(logFile).filter(record => record.repaired !== undefined)
    expect(repairedWarnings).toHaveLength(1)
    expect(repairedWarnings[0].msg).toContain(repairedName)
    // No `type`: the warning is in the audit trail, outside the report contract.
    expect(repairedWarnings[0]).not.toHaveProperty('type')

    // The Mirror now holds the stub's bytes under that name, and the atomic
    // write left no temporary sibling.
    expect(fs.readFileSync(path.join(imagesDir, repairedName))).toEqual(WALLPAPERS[0].bytes)
    expect(fs.readdirSync(imagesDir).filter(name => name.endsWith('.part'))).toEqual([])
    expect(stub.requests).toContain(`GET ${WALLPAPERS[0].path}`)
  }, 120_000)

  it('refuses a Wallpaper whose 200 body is not an image, and still writes its report', async () => {
    const { appRoot, dataRoot, install } = installation('run-entry-not-image-')
    const refused = WALLPAPERS[0]
    const saved = WALLPAPERS[1]
    // The CDN answers one Wallpaper's URL with a 200 error page: a success
    // status is not a promise that the body is a Wallpaper.
    const stub = await startStub({ notAnImageAt: refused.path })
    const outcome = await runCommand(
      ['run'],
      childEnvironment({
        RE1999_APP_ROOT: appRoot,
        RE1999_DATA_ROOT: dataRoot,
        BASE_ORIGIN: stub.origin,
        LOG_LEVEL: 'info',
      }),
      path.join(install, 'child-output.log'),
    )

    // The refusal is a download outcome, not a Run failure: the report is
    // written and the command exits 0, exactly as a 404 would.
    if (outcome.code !== 0) {
      throw new Error(`the wallpaper command exited ${outcome.code}, not 0\n${outcome.output}`)
    }

    const logFile = await newestRunLogPath(path.join(dataRoot, 'logs'))
    if (logFile === null) throw new Error(`the Run wrote no log\n${outcome.output}`)
    const report = parseRunReport(fs.readFileSync(logFile, 'utf8'))
    if (report === null) {
      throw new Error(`the Run log carries no readable run_report\n${outcome.output}`)
    }

    // The report names the class, and the grouped view groups it by class
    // because the failure has no failing status to group by.
    expect(report.download).toMatchObject({ total: 2, ok: 1, failed: 1, skipped: 0 })
    expect(report.download.failures).toHaveLength(1)
    expect(report.download.failures[0]).toMatchObject({
      class: 'not-an-image',
      url: expect.stringContaining(refused.path),
    })
    expect(report.download.failures[0]).not.toHaveProperty('status')
    expect(report.download.failures[0].reason).toMatch(/not an image/)
    expect(report.download.failureGroups).toEqual([{ class: 'not-an-image', count: 1 }])
    // The refusal is visible where the Mirror is read, not hidden: the entry is
    // missing from disk, while the other Wallpaper was committed.
    expect(report.defects.mirrorGap).toEqual({ missing: 1, extra: 0 })

    // No file took the refused Wallpaper's name — not even a temporary sibling —
    // and the next Run can try it again.
    const imagesDir = path.join(dataRoot, 'images')
    const refusedName = wallpaperNameOf(refused.path)
    expect(fs.existsSync(path.join(imagesDir, refusedName))).toBe(false)
    expect(fs.readdirSync(imagesDir).filter(name => name.endsWith('.part'))).toEqual([])
    expect(fs.readFileSync(path.join(imagesDir, wallpaperNameOf(saved.path)))).toEqual(saved.bytes)
    expect(stub.requests).toContain(`GET ${refused.path}`)
    expect(stub.requests).toContain(`GET ${saved.path}`)

    // The missing listed Wallpaper is a real defect: the check names it in the
    // Mirror reading and exits 1, even though the Run itself completed.
    const check = await runCommand(
      ['check'],
      childEnvironment({
        RE1999_APP_ROOT: appRoot,
        RE1999_DATA_ROOT: dataRoot,
        BASE_ORIGIN: stub.origin,
        LOG_LEVEL: 'info',
      }),
      path.join(install, 'check-output.log'),
    )
    if (check.code !== 1) {
      throw new Error(`the check subcommand exited ${check.code}, not 1\n${check.output}`)
    }
    expect(check.output).toContain('Verdict : defect')
    expect(check.output).toContain(
      'Mirror : missing 1, extra 0, retired 0, unknown 0, retired missing 0',
    )
  }, 120_000)

  it('refuses a newer data layout with a Chinese refusal and a non-zero exit', async () => {
    const { appRoot, dataRoot, install } = installation('run-entry-refusal-')
    // A layout one version ahead of this program: the data belongs to a newer
    // program, so the Run must refuse rather than guess at it.
    const marker = path.join(dataRoot, 'layout.json')
    const markerText = `${JSON.stringify({ version: DATA_LAYOUT_VERSION + 1 })}\n`
    fs.mkdirSync(dataRoot, { recursive: true })
    fs.writeFileSync(marker, markerText, 'utf8')

    const stub = await startStub()
    const outcome = await runCommand(
      ['run'],
      childEnvironment({
        RE1999_APP_ROOT: appRoot,
        RE1999_DATA_ROOT: dataRoot,
        // The configuration is parsed before the layout is checked, so the
        // child still needs a usable origin — but the refusal must arrive
        // before any request reaches the stub.
        BASE_ORIGIN: stub.origin,
        LOG_LEVEL: 'info',
      }),
      path.join(install, 'child-output.log'),
    )

    // 1. The process refuses. The deleted boot smoke used to prove that a
    //    layout this program cannot read stops it; a Run that cannot read its
    //    data must not exit 0.
    if (outcome.code !== 1) {
      throw new Error(`the wallpaper command exited ${outcome.code}, not 1\n${outcome.output}`)
    }

    // 2. The refusal is the program's Chinese explanation, naming the marker
    //    and both versions — not an unrelated crash that also exits 1.
    expect(outcome.output).toContain('数据目录的布局版本是')
    expect(outcome.output).toContain(`高于本程序支持的版本 ${DATA_LAYOUT_VERSION}`)
    expect(outcome.output).toContain(marker)

    // 3. The refusal was a read: the marker is byte-identical, and no log or
    //    Mirror was written, because nothing reached the stub.
    expect(fs.readFileSync(marker, 'utf8')).toBe(markerText)
    expect(fs.existsSync(path.join(dataRoot, 'logs'))).toBe(false)
    expect(fs.existsSync(path.join(dataRoot, 'images'))).toBe(false)
    expect(stub.requests).toEqual([])
  }, 120_000)

  it('refuses an unusable configuration before writing anything', async () => {
    const { appRoot, dataRoot, install } = installation('run-entry-config-refusal-')

    const stub = await startStub()
    const outcome = await runCommand(
      ['run'],
      childEnvironment({
        RE1999_APP_ROOT: appRoot,
        RE1999_DATA_ROOT: dataRoot,
        // No BASE_ORIGIN, and no `.env` in the empty app root: the schema
        // cannot build a configuration.
        LOG_LEVEL: 'info',
      }),
      path.join(install, 'child-output.log'),
    )

    // 1. The Run refuses with the schema's own error, before a single write.
    if (outcome.code !== 1) {
      throw new Error(`the wallpaper command exited ${outcome.code}, not 1\n${outcome.output}`)
    }
    expect(outcome.output).toContain('ZodError')
    expect(outcome.output).toContain('BASE_ORIGIN')

    // 2. Nothing was created: no version marker, no log directory, no Mirror,
    //    and the site was never asked anything.
    expect(fs.existsSync(path.join(dataRoot, 'layout.json'))).toBe(false)
    expect(fs.existsSync(path.join(dataRoot, 'logs'))).toBe(false)
    expect(fs.existsSync(path.join(dataRoot, 'images'))).toBe(false)
    expect(stub.requests).toEqual([])
  }, 120_000)

  it('refuses a bare invocation instead of starting a Run', async () => {
    const { appRoot, dataRoot, install } = installation('wallpaper-usage-')

    const stub = await startStub()
    const outcome = await runCommand(
      [],
      childEnvironment({
        RE1999_APP_ROOT: appRoot,
        RE1999_DATA_ROOT: dataRoot,
        BASE_ORIGIN: stub.origin,
        LOG_LEVEL: 'info',
      }),
      path.join(install, 'child-output.log'),
    )

    // 1. A missing subcommand is a usage error: exit 1, and the command says
    //    both words it accepts.
    if (outcome.code !== 1) {
      throw new Error(`the wallpaper command exited ${outcome.code}, not 1\n${outcome.output}`)
    }
    expect(outcome.output).toContain('Usage: pnpm wallpaper <run|check>')
    expect(outcome.output).toContain('run')
    expect(outcome.output).toContain('check')

    // 2. Nothing ran: no data directory was created and the site was never
    //    asked anything, because the refusal is the dispatcher's own.
    expect(fs.existsSync(dataRoot)).toBe(false)
    expect(stub.requests).toEqual([])
  }, 120_000)

  it('answers the check subcommand from the newest Run log it finds', async () => {
    const { appRoot, dataRoot, install } = installation('wallpaper-check-')
    const imagesDir = path.join(dataRoot, 'images')
    const logsDir = path.join(dataRoot, 'logs')
    fs.mkdirSync(imagesDir, { recursive: true })
    fs.mkdirSync(logsDir, { recursive: true })
    // A Run the command did not just perform: the committed fixture log, the
    // Gallery state that names its Run and the claimed new file on disk.
    fs.copyFileSync(FIXTURE_LOG, path.join(logsDir, `run-${FIXTURE_RUN_ID}.jsonl`))
    fs.writeFileSync(path.join(imagesDir, '1012.jpg'), 'wallpaper')
    fs.writeFileSync(
      path.join(imagesDir, '.gallery-state.json'),
      `${JSON.stringify({
        version: 1,
        ids: [1011, 1012],
        updatedAt: '2026-10-21T09:00:02.500Z',
        runId: FIXTURE_RUN_ID,
      })}\n`,
    )

    const outcome = await runCommand(
      ['check'],
      childEnvironment({
        RE1999_APP_ROOT: appRoot,
        RE1999_DATA_ROOT: dataRoot,
        // The check reads no site, but the schema still wants an origin.
        BASE_ORIGIN: 'http://127.0.0.1:1',
        LOG_LEVEL: 'info',
      }),
      path.join(install, 'child-output.log'),
    )

    if (outcome.code !== 0) {
      throw new Error(`the check subcommand exited ${outcome.code}, not 0\n${outcome.output}`)
    }
    expect(outcome.output).toContain(`Run id : ${FIXTURE_RUN_ID}`)
    expect(outcome.output).toContain('Verdict : clean')
    expect(outcome.output).toContain('Run report : present')
    // The fixture is an old log: no ever-listed count and no retired buckets.
    // The readings say "not recorded" rather than inventing a zero, and the
    // unknown count is the whole extra bucket.
    expect(outcome.output).toContain('everListed not recorded')
    expect(outcome.output).toContain(
      'Mirror : missing 0, extra 0, retired not recorded, unknown 0, retired missing not recorded',
    )
  }, 120_000)
})

describe('the Mirror as an archive (#186)', () => {
  it('tells a retired file from an unknown file in the report', async () => {
    const { appRoot, dataRoot, install } = installation('run-entry-archive-')
    const imagesDir = path.join(dataRoot, 'images')
    fs.mkdirSync(imagesDir, { recursive: true })
    const retiredName = '978_retired.jpg'
    const unknownName = 'stray.jpg'
    fs.writeFileSync(path.join(imagesDir, retiredName), JPEG_ONE_PIXEL)
    fs.writeFileSync(path.join(imagesDir, unknownName), PNG_ONE_PIXEL)
    const previousIds = [978, ...WALLPAPERS.map(wallpaper => wallpaper.id)].toSorted(
      (a, b) => a - b,
    )
    fs.writeFileSync(
      path.join(imagesDir, '.gallery-state.json'),
      `${JSON.stringify({
        version: 1,
        ids: previousIds,
        names: [retiredName],
        asserted: [],
        updatedAt: '2026-12-14T00:10:00.000Z',
        runId: '2026-12-14T00-00-00',
      })}\n`,
    )

    // The stub list names the two Wallpapers and neither seeded file: the
    // retired name is known only from the state's name history, and the
    // stranger has never been listed at all.
    const stub = await startStub()
    const { report, logFile } = await runAndReadReport({ appRoot, dataRoot, install }, stub)

    expect(report.gallery.everListed).toBe(3)
    expect(report.gallery.mirror).toEqual({
      missingFromDisk: { count: 0, files: [] },
      extraOnDisk: {
        count: 2,
        files: [retiredName, unknownName].toSorted(),
      },
      retiredOnDisk: { count: 1, files: [retiredName] },
      retiredMissingFromDisk: { count: 0, files: [] },
    })
    // `extraOnDisk` and `mirrorGap.extra` still count both files together;
    // `retiredOnDisk` names the one that is official art, leaving the other
    // as the unknown remainder.
    expect(report.defects.mirrorGap).toEqual({ missing: 0, extra: 2 })
    expect(
      report.gallery.mirror?.extraOnDisk.files.filter(
        name => !report.gallery.mirror?.retiredOnDisk?.files.includes(name),
      ),
    ).toEqual([unknownName])
    // The Run's own defect warning interprets the report the same way: it names
    // only the unknown file, never the retired art beside it.
    const warnings = readJsonLines(logFile).filter(record => record.defect === 'mirrorGap')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatchObject({ extra: 1, files: [unknownName] })

    // The state carried both old and new names forward, and nothing was moved
    // or deleted from the Mirror by the classification.
    const state = await readGalleryState(path.join(imagesDir, '.gallery-state.json'))
    expect(state?.names).toEqual(
      [...WALLPAPERS.map(wallpaper => wallpaperNameOf(wallpaper.path)), retiredName].toSorted(),
    )
    expect(state?.ids).toEqual(previousIds)
    expect(fs.readFileSync(path.join(imagesDir, retiredName))).toEqual(JPEG_ONE_PIXEL)
    expect(fs.readFileSync(path.join(imagesDir, unknownName))).toEqual(PNG_ONE_PIXEL)

    // The check names the file it cannot account for: `extra` alone would let a
    // retired entry and a stranger read the same way (#187).
    const checkOutput = await checkRun({ appRoot, dataRoot, install }, stub)
    expect(checkOutput).toContain('Verdict : explained')
    expect(checkOutput).toContain(
      'Mirror : missing 0, extra 2, retired 1, unknown 1, retired missing 0',
    )
    expect(checkOutput).toContain(`mirrorGap: unknown 1: ${unknownName}`)
  }, 120_000)
})

describe('the verdict reads retired art as clean (#187)', () => {
  it('answers clean and exits 0 when every extra on disk is a retired entry', async () => {
    const { appRoot, dataRoot, install } = installation('run-entry-retired-clean-')
    const imagesDir = path.join(dataRoot, 'images')
    fs.mkdirSync(imagesDir, { recursive: true })
    // The site delisted this entry; its file is complete and named by the
    // state's history, so the archive treats it as retired art, not a gap.
    const retiredName = '978_retired.jpg'
    fs.writeFileSync(path.join(imagesDir, retiredName), JPEG_ONE_PIXEL)
    const previousIds = [978, ...WALLPAPERS.map(wallpaper => wallpaper.id)].toSorted(
      (a, b) => a - b,
    )
    fs.writeFileSync(
      path.join(imagesDir, '.gallery-state.json'),
      `${JSON.stringify({
        version: 1,
        ids: previousIds,
        names: [retiredName],
        updatedAt: '2026-12-14T00:10:00.000Z',
        runId: '2026-12-14T00-00-00',
      })}\n`,
    )

    const stub = await startStub()
    const { report, logFile } = await runAndReadReport({ appRoot, dataRoot, install }, stub)

    expect(report.gallery.everListed).toBe(3)
    expect(report.gallery.mirror).toEqual({
      missingFromDisk: { count: 0, files: [] },
      extraOnDisk: { count: 1, files: [retiredName] },
      retiredOnDisk: { count: 1, files: [retiredName] },
      retiredMissingFromDisk: { count: 0, files: [] },
    })
    expect(report.defects.mirrorGap).toEqual({ missing: 0, extra: 1 })
    // A retired-only Run does not warn about a Mirror gap: since #187 its
    // extras are clean.
    expect(readJsonLines(logFile).filter(record => record.defect === 'mirrorGap')).toEqual([])

    const checkOutput = await checkRun({ appRoot, dataRoot, install }, stub)
    expect(checkOutput).toContain('Verdict : clean')
    expect(checkOutput).toContain('everListed 3')
    expect(checkOutput).toContain(
      'Mirror : missing 0, extra 1, retired 1, unknown 0, retired missing 0',
    )
    expect(checkOutput).not.toContain('mirrorGap:')
  }, 180_000)
})

describe('the Mirror as an archive: the owner assertion (#188)', () => {
  it('classifies the three asserted files as retired when no list names them', async () => {
    const { appRoot, dataRoot, install } = installation('run-entry-asserted-')
    const imagesDir = path.join(dataRoot, 'images')
    fs.mkdirSync(imagesDir, { recursive: true })
    // The three official files the owner established were delisted before the
    // name history existed: no stub list will name them, so only the state's
    // assertion can classify them as retired.
    const assertedNames = [
      '978.竖版-2560x1440_61032b056992416faaf041b01d7c1633.jpg',
      '979.横版-1125x2436_ea7971311ac24fc5ad8ef21985726eca.jpg',
      '980.竖版-2560x1440_ad5bbcee376f4f6e83cb3581129cf3ab.jpg',
    ]
    for (const name of assertedNames) {
      fs.writeFileSync(path.join(imagesDir, name), JPEG_ONE_PIXEL)
    }
    const previousIds = [978, 979, 980, ...WALLPAPERS.map(wallpaper => wallpaper.id)].toSorted(
      (a, b) => a - b,
    )
    fs.writeFileSync(
      path.join(imagesDir, '.gallery-state.json'),
      `${JSON.stringify({
        version: 1,
        ids: previousIds,
        names: [],
        asserted: assertedNames,
        updatedAt: '2026-12-14T00:10:00.000Z',
        runId: '2026-12-14T00-00-00',
      })}\n`,
    )

    const stub = await startStub()
    const { report } = await runAndReadReport({ appRoot, dataRoot, install }, stub)

    // The stub list names only the two Wallpapers; assertions supply the three
    // names the history never saw, so they count as ever listed and retire.
    expect(report.gallery.everListed).toBe(5)
    expect(report.gallery.mirror).toEqual({
      missingFromDisk: { count: 0, files: [] },
      extraOnDisk: { count: 3, files: assertedNames.toSorted() },
      retiredOnDisk: { count: 3, files: assertedNames.toSorted() },
      retiredMissingFromDisk: { count: 0, files: [] },
    })
    expect(report.defects.mirrorGap).toEqual({ missing: 0, extra: 3 })

    // The assertion is preserved unchanged through the Run's write, and the
    // files stay where they were: the assertion classifies, it does not move,
    // rename or hide them.
    const state = await readGalleryState(path.join(imagesDir, '.gallery-state.json'))
    expect(state?.asserted).toEqual(assertedNames)
    expect(state?.names).toEqual(
      WALLPAPERS.map(wallpaper => wallpaperNameOf(wallpaper.path)).toSorted(),
    )
    for (const name of assertedNames) {
      expect(fs.readFileSync(path.join(imagesDir, name))).toEqual(JPEG_ONE_PIXEL)
    }
    // The assertion reaches the verdict too: every extra is retired art, so
    // the check reads the Run clean.
    const checkOutput = await checkRun({ appRoot, dataRoot, install }, stub)
    expect(checkOutput).toContain('Verdict : clean')
    expect(checkOutput).toContain('everListed 5')
    expect(checkOutput).toContain(
      'Mirror : missing 0, extra 3, retired 3, unknown 0, retired missing 0',
    )
  }, 120_000)
})

describe('one Run per data directory (#182)', () => {
  it('refuses a second Run and lets the next start proceed after the first exits', async () => {
    const { appRoot, dataRoot, install } = installation('run-entry-claim-')
    const stub = await startStub({ holdFirstList: true })
    const held = heldListOf(stub)
    const env = runEnvironment({ appRoot, dataRoot }, stub.origin)

    // The first Run reaches the Gallery list and is held there, in flight.
    const first = startCommand(['run'], env, path.join(install, 'first-output.log'))
    await held.arrived

    const logsDir = path.join(dataRoot, 'logs')
    const firstLog = await newestRunLogPath(logsDir)
    if (firstLog === null) throw new Error('the held Run wrote no log')
    const firstLogText = fs.readFileSync(firstLog, 'utf8')
    const requestsBefore = [...stub.requests]

    // The second Run on the same data directory is refused before it writes
    // anything or asks the site anything.
    const secondOutcome = await runCommand(['run'], env, path.join(install, 'second-output.log'))
    if (secondOutcome.code !== 1) {
      throw new Error(
        `the second wallpaper command exited ${secondOutcome.code}, not 1\n${secondOutcome.output}`,
      )
    }
    expect(secondOutcome.output).toContain('数据目录正被另一个 Run 占用')
    expect(secondOutcome.output).toContain(path.resolve(dataRoot))
    expect(secondOutcome.output).not.toContain('Fatal:')
    expect(fs.readdirSync(logsDir)).toEqual([path.basename(firstLog)])
    expect(fs.readFileSync(firstLog, 'utf8')).toBe(firstLogText)
    expect(stub.requests).toEqual(requestsBefore)

    // The first Run finishes and releases the claim with its process.
    held.resolve()
    const firstOutcome = await first.outcome
    if (firstOutcome.code !== 0) {
      throw new Error(
        `the first wallpaper command exited ${firstOutcome.code}, not 0\n${firstOutcome.output}`,
      )
    }

    // The next start on that data directory proceeds instead of being refused.
    const thirdOutcome = await runCommand(['run'], env, path.join(install, 'third-output.log'))
    if (thirdOutcome.code !== 0) {
      throw new Error(
        `the third wallpaper command exited ${thirdOutcome.code}, not 0\n${thirdOutcome.output}`,
      )
    }
    expect(thirdOutcome.output).not.toContain('数据目录正被另一个 Run 占用')
  }, 180_000)

  it('releases the claim when the Run holding it is killed', async () => {
    const { appRoot, dataRoot, install } = installation('run-entry-claim-killed-')
    const stub = await startStub({ holdFirstList: true })
    const held = heldListOf(stub)
    const env = runEnvironment({ appRoot, dataRoot }, stub.origin)
    const first = startCommand(['run'], env, path.join(install, 'killed-output.log'))
    await held.arrived

    // No release and no cleanup file: the kernel frees the OS object.
    first.child.kill()
    await first.outcome

    const nextOutcome = await runCommand(['run'], env, path.join(install, 'next-output.log'))
    if (nextOutcome.code !== 0) {
      throw new Error(
        `the wallpaper command after a killed holder exited ${nextOutcome.code}, not 0\n${nextOutcome.output}`,
      )
    }
    expect(nextOutcome.output).not.toContain('数据目录正被另一个 Run 占用')
  }, 120_000)

  it('runs two Runs on different data directories side by side', async () => {
    const firstInstall = installation('run-entry-claim-first-')
    const secondInstall = installation('run-entry-claim-second-')
    const stub = await startStub({ holdFirstList: true })
    const held = heldListOf(stub)
    const first = startCommand(
      ['run'],
      runEnvironment(firstInstall, stub.origin),
      path.join(firstInstall.install, 'first-output.log'),
    )
    await held.arrived

    // A second data directory is a different claim: its Run reaches the list
    // and finishes while the first one is still held.
    const secondOutcome = await runCommand(
      ['run'],
      runEnvironment(secondInstall, stub.origin),
      path.join(secondInstall.install, 'second-output.log'),
    )
    if (secondOutcome.code !== 0) {
      throw new Error(
        `the second data directory's Run exited ${secondOutcome.code}, not 0\n${secondOutcome.output}`,
      )
    }
    expect(secondOutcome.output).not.toContain('数据目录正被另一个 Run 占用')

    held.resolve()
    const firstOutcome = await first.outcome
    if (firstOutcome.code !== 0) {
      throw new Error(
        `the first data directory's Run exited ${firstOutcome.code}, not 0\n${firstOutcome.output}`,
      )
    }
    expect(firstOutcome.output).not.toContain('数据目录正被另一个 Run 占用')
  }, 120_000)

  it('answers check while a Run holds the data directory', async () => {
    const { appRoot, dataRoot, install } = installation('run-entry-claim-check-')
    const stub = await startStub({ holdFirstList: true })
    const held = heldListOf(stub)
    const env = runEnvironment({ appRoot, dataRoot }, stub.origin)
    const first = startCommand(['run'], env, path.join(install, 'first-output.log'))
    await held.arrived

    // The check takes no claim: it reads the newest Run log and prints its
    // verdict while that Run is still in flight.
    const checkOutcome = await runCommand(['check'], env, path.join(install, 'check-output.log'))
    expect(checkOutcome.output).toContain(
      `Run log : ${await newestRunLogPath(path.join(dataRoot, 'logs'))}`,
    )
    expect(checkOutcome.output).toContain('Verdict : defect')
    expect(checkOutcome.output).toContain('Run report : MISSING')
    expect(checkOutcome.output).not.toContain('数据目录正被另一个 Run 占用')
    if (checkOutcome.code !== 1) {
      throw new Error(
        `the check subcommand exited ${checkOutcome.code}, not 1\n${checkOutcome.output}`,
      )
    }

    held.resolve()
    const firstOutcome = await first.outcome
    if (firstOutcome.code !== 0) {
      throw new Error(
        `the first wallpaper command exited ${firstOutcome.code}, not 0\n${firstOutcome.output}`,
      )
    }
  }, 120_000)
})
