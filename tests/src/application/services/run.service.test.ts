// ── The terminal summary's one filesystem fact ──────────────────────
//
// `run.service.ts` exposes `mirrorSizeBytes` for the entry's summary because
// `src/interfaces/cli/` may import `application/` only (ADR 0026): the service
// reads the Mirror, the printer formats the number. The fact itself is a
// promise about the summary's "Total size on disk" line — it counts Wallpaper
// files, not the state file or a stray note — so it is tested here rather than
// left to a Run to notice.

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { mirrorSizeBytes } from '../../../../src/application/services/run.service.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('the Mirror size the summary prints', () => {
  it('is null when there is no Mirror', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-size-'))
    roots.push(root)
    expect(mirrorSizeBytes(path.join(root, 'images'))).toBeNull()
  })

  it('counts Wallpaper files only, not the state file or anything else on disk', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-size-'))
    roots.push(root)
    const images = path.join(root, 'images')
    fs.mkdirSync(images)
    fs.writeFileSync(path.join(images, '1001_crimson.jpg'), '0123456789')
    fs.writeFileSync(path.join(images, '1002_seraph.PNG'), '01234')
    // The Gallery state lives beside the Mirror it describes and is not a
    // Wallpaper; a stray file is not one either, whatever its size.
    fs.writeFileSync(path.join(images, '.gallery-state.json'), '{}')
    fs.writeFileSync(path.join(images, 'notes.txt'), 'do not count me')

    expect(mirrorSizeBytes(images)).toBe(15)
  })
})
