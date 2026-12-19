// ── The atomic write: a final name means a completed write ──────────
//
// A write that stops halfway must not leave a half file under a real name: the
// payload goes to a hidden temporary sibling, and a same-volume rename puts it
// under the final name. The final name is therefore created by the rename and by
// nothing else. These tests pin the filesystem's observable state — the bytes
// under the final name, and the names a failure leaves behind — not the ordering
// of a syscall. The subject is a real filesystem under `os.tmpdir()`; `node:fs`
// is not mocked, because an ESM namespace's exports cannot be spied on.
//
// The temporary name is load-bearing, so its three properties are tested from
// the readers' side too: the Mirror gap ignores dot-prefixed entries, and the
// Wallpaper-file rule and the Mirror size ignore a `.part` entry.

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { mergeGalleryStats } from '../../../../src/core/gallery/gallery-state.js'
import type { GalleryList } from '../../../../src/core/source/re1999/gallery-schema.js'
import { isWallpaperFile } from '../../../../src/core/wallpaper-url.js'
import { writeFileAtomically } from '../../../../src/infrastructure/storage/atomic-write.js'
import { mirrorSizeBytes } from '../../../../src/infrastructure/storage/mirror-size.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

function temporaryDirectory(prefix: string): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  roots.push(directory)
  return directory
}

/** A destination path in a fresh directory: one Wallpaper's final name. */
function destination(prefix: string): string {
  return path.join(temporaryDirectory(prefix), '1012.jpg')
}

/** The names in `directory` that carry the mechanism's `.part` suffix. */
function partialNamesIn(directory: string): string[] {
  return fs.readdirSync(directory).filter(name => name.endsWith('.part'))
}

/**
 * The temporary name's load-bearing shape only: `.` + final name + `.` + a
 * non-empty token with no dot + `.part`. The token's exact format (today a
 * UUID) is not pinned; what the readers depend on is the shape, not the string.
 */
function temporaryNamePattern(finalName: string): RegExp {
  const escaped = finalName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^\\.${escaped}\\.[^.]+\\.part$`)
}

describe('writeFileAtomically', () => {
  it('commits the payload under the final name and replaces an existing target', async () => {
    const file = destination('atomic-write-replace-')

    writeFileAtomically(file, 'first')
    expect(fs.readFileSync(file, 'utf8')).toBe('first')

    writeFileAtomically(file, 'second')
    expect(fs.readFileSync(file, 'utf8')).toBe('second')

    // The final name is created by the rename and by nothing else, so a success
    // has consumed the temporary name: none is left beside it.
    expect(partialNamesIn(path.dirname(file))).toEqual([])
  })

  it('leaves the final name untouched and the temporary file behind when the rename fails', async () => {
    const file = destination('atomic-write-failure-')
    // A directory under the final name makes the rename fail for real: no mock.
    fs.mkdirSync(file)

    expect(() => writeFileAtomically(file, 'payload')).toThrow(/rename/i)

    // Nothing was committed: the final name still holds the directory, so no
    // half file appeared under a Wallpaper's name.
    expect(fs.statSync(file).isDirectory()).toBe(true)
    expect(fs.readdirSync(file)).toEqual([])
    // The program never deletes: the half-written temporary file is left for
    // the owner, under the documented hidden name.
    expect(partialNamesIn(path.dirname(file))).toEqual([
      expect.stringMatching(temporaryNamePattern('1012.jpg')),
    ])
  })

  it('commits nothing when the temporary write itself fails', async () => {
    const file = path.join(temporaryDirectory('atomic-write-missing-'), 'missing', '1012.jpg')

    expect(() => writeFileAtomically(file, 'payload')).toThrow(/ENOENT/)

    // The destination directory is the caller's to create; the mechanism does
    // not conjure it, and a failure before the rename leaves no final name.
    expect(fs.existsSync(path.dirname(file))).toBe(false)
    expect(fs.existsSync(file)).toBe(false)
  })

  it('leaves an older regular file untouched when the write is rejected before the temporary file', async () => {
    const file = destination('atomic-write-older-')
    fs.writeFileSync(file, 'older')

    // A Proxy around a `Uint8Array` has the declared type but not the
    // typed-array brand, so `fs.writeFileSync` rejects it with
    // ERR_INVALID_ARG_TYPE before it opens the temporary file. No rename is
    // reached, so this pins the earlier half of the guarantee: a rejected write
    // commits nothing, and a file that was already there keeps its bytes
    // instead of being truncated by a half payload.
    const rejected = new Proxy(new Uint8Array(4), {}) as Uint8Array
    let rejection: unknown
    try {
      writeFileAtomically(file, rejected)
    } catch (err) {
      rejection = err
    }

    expect(rejection).toMatchObject({ code: 'ERR_INVALID_ARG_TYPE' })
    expect(fs.readFileSync(file, 'utf8')).toBe('older')
    // The rejection precedes the temporary write, so it leaves no `.part` either.
    expect(partialNamesIn(path.dirname(file))).toEqual([])
  })

  it('cannot collide: two failed writes leave two distinct temporary names', async () => {
    const file = destination('atomic-write-collision-')
    fs.mkdirSync(file)

    expect(() => writeFileAtomically(file, 'first')).toThrow(/rename/i)
    expect(() => writeFileAtomically(file, 'second')).toThrow(/rename/i)

    // A fixed temporary name would make the second write reuse the first
    // write's file and leave one leftover; the unique token leaves two.
    const leftovers = partialNamesIn(path.dirname(file)).toSorted()
    expect(leftovers).toHaveLength(2)
    expect(new Set(leftovers).size).toBe(2)
    for (const name of leftovers) expect(name).toMatch(temporaryNamePattern('1012.jpg'))
  })
})

describe('the temporary file from the Mirror’s side', () => {
  /**
   * A Mirror holding one complete Wallpaper and one leftover of a failed write.
   * The final name is occupied by a directory, so the rename fails after the
   * temporary file has been written — a real failure, not a mock.
   */
  function mirrorAfterFailedWrite(prefix: string): { directory: string; leftover: string } {
    const directory = temporaryDirectory(prefix)
    const file = path.join(directory, '1012.jpg')
    fs.mkdirSync(file)
    expect(() => writeFileAtomically(file, 'half a file')).toThrow(/rename/i)
    fs.rmdirSync(file)
    fs.writeFileSync(file, '0123456789')

    const [leftover] = partialNamesIn(directory)
    if (leftover === undefined) throw new Error('the failed write left no temporary file')
    return { directory, leftover }
  }

  it('is invisible to the Mirror gap', async () => {
    const { directory } = mirrorAfterFailedWrite('atomic-write-gap-')
    const list: GalleryList = {
      total: 1,
      entries: [{ id: 1012, url: 'https://gamecms-res.example/PICTURE/1012.jpg' }],
    }

    const diskFiles = fs.readdirSync(directory).map(name => ({
      name,
      bytes: fs.statSync(path.join(directory, name)).size,
    }))
    const { stats } = mergeGalleryStats(
      null,
      { list, diskFiles },
      'run-1',
      '2026-12-14T00:00:00.000Z',
    )

    // The dot prefix keeps the leftover out of the directory names the Mirror
    // check compares, so an interrupted Run reports no false gap.
    expect(stats.mirror).toEqual({
      missingFromDisk: { count: 0, files: [] },
      extraOnDisk: { count: 0, files: [] },
      retiredOnDisk: { count: 0, files: [] },
      retiredMissingFromDisk: { count: 0, files: [] },
    })
  })

  it('is not a Wallpaper file, so the Mirror size does not count it', async () => {
    const { directory, leftover } = mirrorAfterFailedWrite('atomic-write-size-')

    expect(leftover.startsWith('.')).toBe(true)
    expect(isWallpaperFile(leftover)).toBe(false)
    // Only the complete 10-byte Wallpaper is counted; the partial file is not.
    expect(await mirrorSizeBytes(directory, isWallpaperFile)).toBe(10)
  })
})
