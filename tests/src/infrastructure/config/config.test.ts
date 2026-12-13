// ── The configuration is read once, and importing it parses nothing ──
//
// Before #159 `src/core/config.ts` parsed both layers as a side effect of being
// imported: a module that only wanted the schema could not be loaded without a
// working configuration, and an unusable one threw during module evaluation.
// This file pins the replacement: the module imports freely, and the one call
// that reads it is what refuses.

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'
import { ZodError } from 'zod'

import { DEFAULT_USER_AGENT } from '../../../../src/infrastructure/config/config-read.js'
import { loadConfig } from '../../../../src/infrastructure/config/config.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

/**
 * A temporary installation in the packaged shape: `app/` holds the site
 * constants and `data/` sits beside it, exactly where the user layer lives.
 * Either file may be absent.
 */
function installationWith(files: { app?: string; user?: string } = {}): {
  appRoot: string
  dataRoot: string
} {
  const install = fs.mkdtempSync(path.join(os.tmpdir(), 'config-load-'))
  roots.push(install)
  const appRoot = path.join(install, 'app')
  const dataRoot = path.join(install, 'data')
  fs.mkdirSync(appRoot, { recursive: true })
  fs.mkdirSync(dataRoot, { recursive: true })
  if (files.app !== undefined) fs.writeFileSync(path.join(appRoot, '.env'), files.app, 'utf8')
  if (files.user !== undefined)
    fs.writeFileSync(path.join(dataRoot, 'user.env'), files.user, 'utf8')
  return { appRoot, dataRoot }
}

/** The one line a minimal usable `.env` carries. */
const REQUIRED_LINES = 'BASE_ORIGIN=https://re.bluepoch.com'

describe('importing the configuration module', () => {
  it('parses nothing, so an unusable environment throws at the call and not at the import', async () => {
    const { appRoot, dataRoot } = installationWith()
    // The fresh clone: no `.env`, no `data/user.env`, and no origin in the
    // environment. The old module threw its `ZodError` while being evaluated.
    vi.resetModules()

    const module = await import('../../../../src/infrastructure/config/config.js')

    // Importing it did nothing: the module is here, and nothing threw.
    expect(typeof module.loadConfig).toBe('function')

    // The refusal belongs to the one call that reads, and it is the schema's —
    // the same `ZodError`, naming the key that is missing.
    expect(() => module.loadConfig({ appRoot, dataRoot, env: {} })).toThrow(ZodError)
    expect(() => module.loadConfig({ appRoot, dataRoot, env: {} })).toThrow(/BASE_ORIGIN/)
  })
})

describe('loadConfig', () => {
  it('returns the values and the paths one read resolved', () => {
    const { appRoot, dataRoot } = installationWith({ app: REQUIRED_LINES })

    expect(loadConfig({ appRoot, dataRoot, env: {} })).toEqual({
      appRoot: path.resolve(appRoot),
      dataRoot: path.resolve(dataRoot),
      imagesDirSetting: 'images',
      logDirSetting: 'logs',
      imagesDir: path.join(dataRoot, 'images'),
      logDir: path.join(dataRoot, 'logs'),
      galleryStateFile: path.join(dataRoot, 'images', '.gallery-state.json'),
      baseOrigin: 'https://re.bluepoch.com',
      batchSize: 4,
      galleryListUrl: 'https://re.bluepoch.com/activity/official/websites/picture/query',
      userAgent: DEFAULT_USER_AGENT,
      logLevel: undefined,
      notice: null,
    })
  })

  it('lets the user layer win, and carries the keys the schema does not own', () => {
    // `USER_AGENT` and `LOG_LEVEL` are not schema keys, but a `.env` line still
    // has to reach Download and the logger: the read returns them rather than
    // mutating the process environment.
    const { appRoot, dataRoot } = installationWith({
      app: `${REQUIRED_LINES}\nBATCH_SIZE=2`,
      user: 'BATCH_SIZE=8\nUSER_AGENT=local-agent\nLOG_LEVEL=info',
    })

    const config = loadConfig({ appRoot, dataRoot, env: {} })

    expect(config).toMatchObject({
      batchSize: 8,
      userAgent: 'local-agent',
      logLevel: 'info',
    })
    expect(config.notice).toContain(path.join(dataRoot, 'user.env'))
    // The read is one line of startup notice, not a mutated environment.
    expect(config.notice).not.toContain('\n')
  })
})
