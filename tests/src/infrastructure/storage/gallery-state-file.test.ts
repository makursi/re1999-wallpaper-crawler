// ── The Gallery state file's promise: no usable record is not an error ──
//
// The state rule (`src/core/gallery/gallery-state.ts`) says what the ids mean;
// this storage mechanism says where they live and how a missing or superseded
// file is read. The tolerance is the promise: a Run that has never written the
// file, or one that meets a file from a newer program, becomes a first Run
// rather than a crash.

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { GalleryState } from '../../../../src/core/gallery/gallery-state.js'
import {
  readGalleryState,
  writeGalleryState,
} from '../../../../src/infrastructure/storage/gallery-state-file.js'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function stateFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-'))
  dirs.push(dir)
  return path.join(dir, 'gallery-state.json')
}

const state: GalleryState = {
  version: 1,
  ids: [1011, 1012],
  names: ['1011.jpg', '1012.jpg'],
  asserted: [],
  updatedAt: '2026-09-15T00:00:00.000Z',
  runId: 'run-1',
}

describe('readGalleryState / writeGalleryState', () => {
  it('round-trips through disk', async () => {
    const file = stateFile()
    await writeGalleryState(file, state)
    expect(await readGalleryState(file)).toEqual(state)
  })

  it("round-trips the owner assertion in the owner's order", async () => {
    const file = stateFile()
    const asserted: GalleryState = {
      ...state,
      asserted: ['1012.jpg', '1011.jpg'],
    }

    await writeGalleryState(file, asserted)

    expect((await readGalleryState(file))?.asserted).toEqual(['1012.jpg', '1011.jpg'])
  })

  it('replaces an existing state file and leaves no temporary file beside it', async () => {
    const file = stateFile()
    await writeGalleryState(file, state)
    const replaced: GalleryState = {
      ...state,
      ids: [1011, 1012, 1013],
      names: ['1011.jpg', '1012.jpg', '1013.jpg'],
      updatedAt: '2026-12-14T00:00:00.000Z',
      runId: 'run-2',
    }

    await writeGalleryState(file, replaced)

    // The second write replaced the first through the atomic mechanism: the
    // state reads back as the newer record, and the directory holds the state
    // file alone (a success consumes its temporary name).
    expect(await readGalleryState(file)).toEqual(replaced)
    expect(fs.readdirSync(path.dirname(file))).toEqual([path.basename(file)])
  })

  it('treats a missing file as "no record yet"', async () => {
    expect(await readGalleryState(stateFile())).toBeNull()
  })

  it('reads a state written before names existed as having none, with no version bump', async () => {
    const file = stateFile()
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        ids: [1011, 1012],
        updatedAt: '2026-09-15T00:00:00.000Z',
        runId: 'run-1',
      }),
      'utf8',
    )

    expect(await readGalleryState(file)).toEqual({
      version: 1,
      ids: [1011, 1012],
      names: [],
      asserted: [],
      updatedAt: '2026-09-15T00:00:00.000Z',
      runId: 'run-1',
    })
  })

  it('reads a state written before asserted existed as having none, with no version bump', async () => {
    const file = stateFile()
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        ids: [1011, 1012],
        names: ['1011.jpg', '1012.jpg'],
        updatedAt: '2026-09-15T00:00:00.000Z',
        runId: 'run-1',
      }),
      'utf8',
    )

    expect(await readGalleryState(file)).toEqual({
      version: 1,
      ids: [1011, 1012],
      names: ['1011.jpg', '1012.jpg'],
      asserted: [],
      updatedAt: '2026-09-15T00:00:00.000Z',
      runId: 'run-1',
    })
  })

  it('tolerates a corrupt, foreign or superseded file instead of throwing', async () => {
    const file = stateFile()
    for (const contents of [
      'not json at all',
      JSON.stringify({ hello: 'world' }),
      JSON.stringify({ officialTotal: 1001, previousOfficialTotal: 1001 }),
      JSON.stringify({ version: 1, ids: ['1012'] }),
      JSON.stringify({ version: 1, ids: [1012], names: '1012.jpg' }),
      JSON.stringify({ version: 1, ids: [1012], asserted: '1012.jpg' }),
      JSON.stringify({ version: 2, ids: [1012] }),
    ]) {
      fs.writeFileSync(file, contents, 'utf8')
      expect(await readGalleryState(file)).toBeNull()
    }
  })
})
