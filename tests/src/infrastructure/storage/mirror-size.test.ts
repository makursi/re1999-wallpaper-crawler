// ── The terminal summary's one filesystem fact ──────────────────────
//
// `mirror-size.ts` is the mechanism behind the summary's "Total size on disk"
// line: the composition root binds core's Wallpaper-file rule to it, and the run
// entry asks for the number after the Run. The promise is the line's — it counts
// Wallpaper files, not the state file or a stray note — so it is tested here
// rather than left to a Run to notice.

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { isWallpaperFile } from '../../../../src/core/wallpaper-url.js'
import { mirrorSizeBytes } from '../../../../src/infrastructure/storage/mirror-size.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('the Mirror size the summary prints', () => {
  it('is null when there is no Mirror', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-size-'))
    roots.push(root)
    expect(await mirrorSizeBytes(path.join(root, 'images'), isWallpaperFile)).toBeNull()
  })

  it('counts Wallpaper files only, not the state file or anything else on disk', async () => {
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

    expect(await mirrorSizeBytes(images, isWallpaperFile)).toBe(15)
  })

  it('does not count a partial file an interrupted write left behind', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-size-'))
    roots.push(root)
    const images = path.join(root, 'images')
    fs.mkdirSync(images)
    fs.writeFileSync(path.join(images, '1001_crimson.jpg'), '0123456789')
    // The atomic write's temporary name: dot prefix, unique token, `.part`
    // suffix. The `.part` extension is what keeps it out of this total.
    fs.writeFileSync(
      path.join(images, '.1002_seraph.jpg.3f9c5a10-2b3c-4d5e-8f90-123456789abc.part'),
      'half a file',
    )

    expect(await mirrorSizeBytes(images, isWallpaperFile)).toBe(10)
  })
})
