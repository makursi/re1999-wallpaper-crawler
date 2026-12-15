import { describe, expect, it } from 'vitest'

import {
  classifyMirror,
  mergeGalleryStats,
  unavailableGalleryStats,
} from '../../../../src/core/gallery/gallery-state.js'
import type { GalleryList } from '../../../../src/core/source/re1999/gallery-schema.js'

const CDN = 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE'

function listOf(...specs: [id: number, name: string][]): GalleryList {
  return {
    total: specs.length,
    entries: specs.map(([id, name]) => ({
      id,
      url: `${CDN}/20260907/${name}`,
    })),
  }
}

/** A Mirror directory read: each name with the bytes found under it. */
function files(...specs: [name: string, bytes: number][]): { name: string; bytes: number }[] {
  return specs.map(([name, bytes]) => ({ name, bytes }))
}

describe('mergeGalleryStats', () => {
  it('adopts every entry on the first record without claiming they are new', () => {
    const list = listOf([1012, '1012.jpg'], [1011, '1011.jpg'])
    const { state, stats } = mergeGalleryStats(
      null,
      { list, diskFiles: files(['1012.jpg', 1024], ['1011.jpg', 2048]) },
      'run-1',
      '2026-09-16T00:00:00.000Z',
    )

    expect(state).toEqual({
      version: 1,
      ids: [1011, 1012],
      names: ['1011.jpg', '1012.jpg'],
      asserted: [],
      updatedAt: '2026-09-16T00:00:00.000Z',
      runId: 'run-1',
    })
    expect(stats).toEqual({
      officialTotal: 2,
      newSinceLastRun: null,
      newFiles: [],
      firstRun: true,
      everListed: 2,
      mirror: {
        missingFromDisk: { count: 0, files: [] },
        extraOnDisk: { count: 0, files: [] },
        retiredOnDisk: { count: 0, files: [] },
        retiredMissingFromDisk: { count: 0, files: [] },
      },
    })
  })

  it('counts the entries the previous Run had not seen', () => {
    const previous = {
      version: 1 as const,
      ids: [1010, 1011],
      names: ['1010.jpg', '1011.jpg'],
      asserted: [],
      updatedAt: '2026-09-15T00:00:00.000Z',
      runId: 'run-1',
    }
    const list = listOf([1012, '1012.jpg'], [1011, '1011.jpg'], [1010, '1010.jpg'])
    const { state, stats } = mergeGalleryStats(
      previous,
      { list, diskFiles: files(['1010.jpg', 1024], ['1011.jpg', 2048], ['1012.jpg', 4096]) },
      'run-2',
      '2026-09-16T00:00:00.000Z',
    )

    expect(stats.newSinceLastRun).toBe(1)
    expect(stats.newFiles).toEqual(['1012.jpg'])
    expect(stats.officialTotal).toBe(3)
    expect(stats.firstRun).toBe(false)
    expect(state.ids).toEqual([1010, 1011, 1012])
    expect(state.names).toEqual(['1010.jpg', '1011.jpg', '1012.jpg'])
    expect(state.runId).toBe('run-2')
  })

  it('keeps ids the list no longer carries, so a returning entry is not new twice', () => {
    const previous = {
      version: 1 as const,
      ids: [1010, 1011, 1012],
      names: ['1010.jpg', '1011.jpg', '1012.jpg'],
      asserted: [],
      updatedAt: '2026-09-15T00:00:00.000Z',
      runId: 'run-1',
    }
    // The site retired 1010 and 1011: the list no longer carries them, but one
    // of them is still on disk. Forgetting the id would report a returning
    // entry as new again.
    const list = listOf([1012, '1012.jpg'])
    const { state, stats } = mergeGalleryStats(
      previous,
      { list, diskFiles: files(['1010.jpg', 1024], ['1012.jpg', 2048]) },
      'run-2',
      '2026-09-16T00:00:00.000Z',
    )

    expect(state.ids).toEqual([1010, 1011, 1012])
    expect(state.names).toEqual(['1010.jpg', '1011.jpg', '1012.jpg'])
    expect(stats.officialTotal).toBe(1)
    expect(stats.newSinceLastRun).toBe(0)
    expect(stats.newFiles).toEqual([])
    expect(stats.everListed).toBe(3)
    expect(stats.mirror?.missingFromDisk).toEqual({ count: 0, files: [] })
    expect(stats.mirror?.extraOnDisk).toEqual({ count: 1, files: ['1010.jpg'] })
    expect(stats.mirror?.retiredOnDisk).toEqual({ count: 1, files: ['1010.jpg'] })
    expect(stats.mirror?.retiredMissingFromDisk).toEqual({ count: 1, files: ['1011.jpg'] })
  })

  it('reports both directions of a mirror gap, ignoring the state file itself', () => {
    const list = listOf([1012, '1012.jpg'], [1011, '1011.jpg'])
    const { stats } = mergeGalleryStats(
      null,
      {
        list,
        diskFiles: files(
          ['.gallery-state.json', 128],
          ['1012.jpg', 1024],
          ['detail.html', 64],
          ['hm.gif', 43],
          ['stray.jpg', 0],
        ),
      },
      'run-1',
      '2026-09-16T00:00:00.000Z',
    )

    expect(stats.mirror?.missingFromDisk).toEqual({ count: 1, files: ['1011.jpg'] })
    expect(stats.mirror?.extraOnDisk).toEqual({ count: 2, files: ['detail.html', 'hm.gif'] })
    expect(stats.everListed).toBe(2)
  })

  it('reads a 0-byte Wallpaper as missing, because presence is not existence', () => {
    const list = listOf([1012, '1012.jpg'], [1011, '1011.jpg'])
    const { stats } = mergeGalleryStats(
      null,
      { list, diskFiles: files(['1012.jpg', 1024], ['1011.jpg', 0]) },
      'run-1',
      '2026-09-16T00:00:00.000Z',
    )

    expect(stats.mirror?.missingFromDisk).toEqual({ count: 1, files: ['1011.jpg'] })
    expect(stats.mirror?.extraOnDisk).toEqual({ count: 0, files: [] })
  })

  it('reads an entry whose size could not be read as missing, not as present', () => {
    const list = listOf([1012, '1012.jpg'])
    const { stats } = mergeGalleryStats(
      null,
      { list, diskFiles: [{ name: '1012.jpg', bytes: null }] },
      'run-1',
      '2026-09-16T00:00:00.000Z',
    )

    // The read could not stat the entry (it vanished, or it is unreadable), so
    // the Wallpaper cannot be claimed present: the gap says missing.
    expect(stats.mirror?.missingFromDisk).toEqual({ count: 1, files: ['1012.jpg'] })
    expect(stats.mirror?.extraOnDisk).toEqual({ count: 0, files: [] })
  })

  it('ignores a dot-prefixed temporary name on both sides of the gap', () => {
    const list = listOf([1012, '1012.jpg'], [1011, '1011.jpg'])
    const { stats } = mergeGalleryStats(
      null,
      {
        list,
        diskFiles: files(['1012.jpg', 1024], ['.1011.jpg.3f9c-0123.part', 512]),
      },
      'run-1',
      '2026-09-16T00:00:00.000Z',
    )

    // A leftover is neither the Wallpaper it was meant to become nor a
    // stranger on disk: the dot prefix keeps it out of both directions.
    expect(stats.mirror?.missingFromDisk).toEqual({ count: 1, files: ['1011.jpg'] })
    expect(stats.mirror?.extraOnDisk).toEqual({ count: 0, files: [] })
  })

  it('matches the list against disk names even when the URL is percent-encoded', () => {
    const list: GalleryList = {
      total: 1,
      entries: [
        {
          id: 996,
          url: `${CDN}/20260729/996.%E7%AB%96%E7%89%88-2560x1440_abc.jpg`,
        },
      ],
    }
    const { state, stats } = mergeGalleryStats(
      null,
      { list, diskFiles: files(['996.竖版-2560x1440_abc.jpg', 4096]) },
      'run-1',
      '2026-09-16T00:00:00.000Z',
    )

    expect(stats.mirror).toEqual({
      missingFromDisk: { count: 0, files: [] },
      extraOnDisk: { count: 0, files: [] },
      retiredOnDisk: { count: 0, files: [] },
      retiredMissingFromDisk: { count: 0, files: [] },
    })
    expect(stats.everListed).toBe(1)
    expect(state.names).toEqual(['996.竖版-2560x1440_abc.jpg'])
  })

  it('keeps the five buckets in one ledger and grows the names history by union', () => {
    const previous = {
      version: 1 as const,
      ids: [1001, 1002, 1003],
      names: ['1001.jpg', '1002.jpg', '1003.jpg'],
      asserted: [],
      updatedAt: '2026-09-15T00:00:00.000Z',
      runId: 'run-1',
    }
    const list = listOf([1003, '1003.jpg'], [1004, '1004.jpg'])
    const diskFiles = files(['1001.jpg', 10], ['1003.jpg', 20], ['1004.jpg', 0], ['stray.jpg', 30])

    const { state, stats } = mergeGalleryStats(
      previous,
      { list, diskFiles },
      'run-2',
      '2026-09-16T00:00:00.000Z',
    )

    // The history is a record, not a cache: the union keeps every name it has
    // ever seen, deduplicated and sorted, and never prunes a retired one.
    expect(state.names).toEqual(['1001.jpg', '1002.jpg', '1003.jpg', '1004.jpg'])
    // The report's ever-listed count is the four ledger buckets' sum; it is
    // not rebuilt from a second union in the merge.
    const buckets = classifyMirror(list, previous.names, diskFiles, previous.asserted)
    expect(stats.everListed).toBe(
      buckets.listedPresent.length +
        buckets.listedMissing.length +
        buckets.retiredPresent.length +
        buckets.retiredAbsent.length,
    )
    // missingFromDisk and extraOnDisk keep their definitions; the retired
    // buckets split extraOnDisk into retired art and what remains unknown.
    expect(stats.mirror).toEqual({
      missingFromDisk: { count: 1, files: ['1004.jpg'] },
      extraOnDisk: { count: 2, files: ['1001.jpg', 'stray.jpg'] },
      retiredOnDisk: { count: 1, files: ['1001.jpg'] },
      retiredMissingFromDisk: { count: 1, files: ['1002.jpg'] },
    })
  })

  it('counts an asserted name in everListed and classifies it as retired', () => {
    const previous = {
      version: 1 as const,
      ids: [1001, 1002, 1003],
      names: ['1003.jpg'],
      asserted: ['1002.jpg', '1001.jpg'],
      updatedAt: '2026-09-15T00:00:00.000Z',
      runId: 'run-1',
    }
    const list = listOf([1003, '1003.jpg'])
    const { state, stats } = mergeGalleryStats(
      previous,
      { list, diskFiles: files(['1001.jpg', 10], ['1003.jpg', 20], ['stray.jpg', 30]) },
      'run-2',
      '2026-09-16T00:00:00.000Z',
    )

    // An asserted name is an ever-listed name even though no observed list
    // named it; an asserted file on disk is retired art, an asserted name not
    // on disk is a retired entry missing from disk, and neither is unknown.
    expect(stats.everListed).toBe(3)
    expect(stats.mirror).toEqual({
      missingFromDisk: { count: 0, files: [] },
      extraOnDisk: { count: 2, files: ['1001.jpg', 'stray.jpg'] },
      retiredOnDisk: { count: 1, files: ['1001.jpg'] },
      retiredMissingFromDisk: { count: 1, files: ['1002.jpg'] },
    })
    // The assertion keeps its provenance: it is not merged into `names`.
    expect(state.names).toEqual(['1003.jpg'])
  })

  it('preserves the owner assertion unchanged through a Run', () => {
    const previous = {
      version: 1 as const,
      ids: [1001, 1002],
      names: ['1001.jpg'],
      asserted: ['1002.jpg', '1001.jpg'],
      updatedAt: '2026-09-15T00:00:00.000Z',
      runId: 'run-1',
    }
    const list = listOf([1003, '1003.jpg'])

    const { state, stats } = mergeGalleryStats(
      previous,
      { list, diskFiles: files(['1003.jpg', 20]) },
      'run-2',
      '2026-09-16T00:00:00.000Z',
    )

    // Same names, same order: the owner's assertion is kept beside the
    // observations, never sorted, pruned or folded into the name history.
    expect(state.asserted).toEqual(['1002.jpg', '1001.jpg'])
    expect(state.names).toEqual(['1001.jpg', '1003.jpg'])
    expect(stats.everListed).toBe(3)
  })
})

describe('classifyMirror', () => {
  it('puts a listed, retired and never-listed name into five balanced buckets', () => {
    const list = listOf([1003, '1003.jpg'], [1004, '1004.jpg'])
    const history = ['1001.jpg', '1002.jpg', '1003.jpg']
    const diskFiles = files(['1001.jpg', 10], ['1003.jpg', 20], ['1004.jpg', 0], ['stray.jpg', 30])

    const buckets = classifyMirror(list, history, diskFiles, [])

    expect(buckets).toEqual({
      listedPresent: ['1003.jpg'],
      listedMissing: ['1004.jpg'],
      retiredPresent: ['1001.jpg'],
      retiredAbsent: ['1002.jpg'],
      unknown: ['stray.jpg'],
      everListed: 4,
    })

    // The ledger's four identities, proved rather than asserted:
    //   today's list = listed present + listed missing
    //   ever listed  = listed present + listed missing + retired present + retired absent
    //   disk files   = listed present + retired present + unknown
    //   extra on disk = retired present + unknown
    const everListed = new Set([...history, '1003.jpg', '1004.jpg'])
    const fourBuckets =
      buckets.listedPresent.length +
      buckets.listedMissing.length +
      buckets.retiredPresent.length +
      buckets.retiredAbsent.length
    expect(buckets.listedPresent.length + buckets.listedMissing.length).toBe(list.entries.length)
    expect(fourBuckets).toBe(everListed.size)
    expect(buckets.everListed).toBe(fourBuckets)
    expect(
      buckets.listedPresent.length + buckets.retiredPresent.length + buckets.unknown.length,
    ).toBe(3)
    expect(buckets.retiredPresent.length + buckets.unknown.length).toBe(2)
  })

  it('treats a missing names history as no retired entries, so every extra is unknown', () => {
    const list = listOf([1001, '1001.jpg'])
    const buckets = classifyMirror(list, [], files(['1001.jpg', 10], ['stray.jpg', 20]), [])

    expect(buckets.retiredPresent).toEqual([])
    expect(buckets.retiredAbsent).toEqual([])
    expect(buckets.unknown).toEqual(['stray.jpg'])
  })

  it('counts asserted names in the ledger and never puts them in unknown', () => {
    const list = listOf([1003, '1003.jpg'], [1004, '1004.jpg'])
    const history = ['1003.jpg']
    const asserted = ['1001.jpg', '1002.jpg']
    const diskFiles = files(['1001.jpg', 10], ['1003.jpg', 20], ['1004.jpg', 0], ['stray.jpg', 30])

    const buckets = classifyMirror(list, history, diskFiles, asserted)

    expect(buckets).toEqual({
      listedPresent: ['1003.jpg'],
      listedMissing: ['1004.jpg'],
      retiredPresent: ['1001.jpg'],
      retiredAbsent: ['1002.jpg'],
      unknown: ['stray.jpg'],
      everListed: 4,
    })
    const everListed = new Set([...history, ...asserted, '1003.jpg', '1004.jpg'])
    expect(everListed.size).toBe(4)
    const fourBuckets =
      buckets.listedPresent.length +
      buckets.listedMissing.length +
      buckets.retiredPresent.length +
      buckets.retiredAbsent.length
    expect(fourBuckets).toBe(everListed.size)
    expect(buckets.everListed).toBe(fourBuckets)
    expect(buckets.unknown).toEqual(['stray.jpg'])
  })
})

describe('unavailableGalleryStats', () => {
  it('reports unknown numbers rather than a fabricated total', () => {
    expect(unavailableGalleryStats(null)).toEqual({
      officialTotal: null,
      newSinceLastRun: null,
      newFiles: [],
      firstRun: true,
      everListed: null,
      mirror: null,
    })
  })
})
