// ── Gallery state: cross-Run memory of the official list ────────────
//
// The site's list endpoint is the source of truth for what the gallery holds
// (see source/re1999/gallery-schema.ts). This module keeps the one thing the
// endpoint cannot answer on its own — which entries and file names previous
// Runs already saw, plus the names the owner asserted were official before the
// history — and derives the per-Run numbers from it: what is new, how today's
// list compares to the local archive, and which file the list no longer names
// is a retired official entry rather than an unknown file (ADR 0027).
//
// This is the rule half. The file it lives in — `images/.gallery-state.json`,
// next to the mirror it describes, and the tolerance for a missing or superseded
// record — is a storage mechanism, in
// `src/infrastructure/storage/gallery-state-file.ts` (#159). The rule never
// touches a file, so importing it needs no data directory.

import type { GalleryList } from '../source/re1999/gallery-schema.js'
import { officialNamesOf } from '../source/re1999/gallery-schema.js'
import type { WallpaperFileSighting } from '../wallpaper-url.js'
import { isPresentWallpaperFile, wallpaperNameOf } from '../wallpaper-url.js'

export const GALLERY_STATE_VERSION = 1

export interface GalleryState {
  version: typeof GALLERY_STATE_VERSION
  /** Every entry id the gallery has exposed, ascending. */
  ids: number[]
  /**
   * Every official file name a Gallery list has named, deduplicated and
   * ascending. The union of every Run's names: a record, never pruned, so a
   * retired entry's file is recognised on the next Run (#186).
   */
  names: string[]
  /**
   * File names the owner asserts were official before the name history existed.
   * Written once by hand and preserved unchanged by every Run — same names,
   * same order — never merged into `names`, sorted, pruned or turned into an
   * ignore list. An asserted name is still counted and classified as retired
   * (#188).
   */
  asserted: string[]
  updatedAt: string
  runId: string
}

/**
 * One `{count, files}` reading in the report's `gallery.mirror` block: the two
 * directions of the Mirror gap and the two retired archive readings share this
 * shape. It is named for the shape, not for the gap, because retired readings
 * are not gaps (#185, ADR 0027).
 */
export interface FileGroup {
  count: number
  files: string[]
}

/**
 * The five buckets of the archive ledger: today's list, the state's name
 * history and the Mirror's complete files are three views of the same set.
 */
export interface MirrorBuckets {
  /** Named by today's list and complete on disk. */
  listedPresent: string[]
  /** Named by today's list and not complete on disk. */
  listedMissing: string[]
  /** Named by an earlier list or asserted by the owner, not today, and complete on disk. */
  retiredPresent: string[]
  /** Named by an earlier list or asserted by the owner, not today, and not complete on disk. */
  retiredAbsent: string[]
  /** Complete on disk, never named by a list the program has and not asserted. */
  unknown: string[]
  /**
   * The distinct names ever listed or asserted, the four ledger buckets' sum.
   * Computed with the buckets so the report never rebuilds the union (#186).
   */
  everListed: number
}

export interface GalleryStats {
  /** What the list says the gallery holds; `null` when the list was unavailable. */
  officialTotal: number | null
  /** Entries new since the previous Run; `null` when there is nothing to compare. */
  newSinceLastRun: number | null
  newFiles: string[]
  firstRun: boolean
  /**
   * Distinct file names the gallery has ever listed or the owner asserted;
   * `null` when the list was unavailable. Not checked is `null`, never `0`
   * (#186, #188).
   */
  everListed: number | null
  /**
   * How `images/` compares to the list and the archive's retired readings;
   * `null` when the list was unavailable.
   */
  mirror: {
    missingFromDisk: FileGroup
    extraOnDisk: FileGroup
    retiredOnDisk: FileGroup
    retiredMissingFromDisk: FileGroup
  } | null
}

export interface GallerySnapshot {
  list: GalleryList
  /**
   * Every entry in `images/` with its byte count (`bytes: null` when it could
   * not be read). The byte count travels with the name because presence is not
   * an existence test any more (#172): the rule module decides which entries are
   * Wallpapers, and the use case only reads a directory and each entry's size.
   * Dotfiles (the state file, a leftover temporary file) are ignored by the
   * rule, not by the reader.
   */
  diskFiles: readonly WallpaperFileSighting[]
}

/**
 * The Gallery state's storage, injected. The rule never opens the file; the
 * composition root binds this to `src/infrastructure/storage/gallery-state-file.ts`
 * and the path the layout gives it, so a Run's orchestration can read and write
 * the record without owning the mechanism.
 */
export interface GalleryStateStore {
  read: () => Promise<GalleryState | null>
  write: (state: GalleryState) => Promise<void>
}

/**
 * The five buckets, from today's list, the state's historical names, the
 * owner's asserted names and the Mirror's complete files. One computation owns
 * all five and their ever-listed count, so the report's numbers cannot drift
 * from each other. The ledger identities are the tests' subject:
 *
 *   disk files    = listed present + retired present + unknown
 *   today's list  = listed present + listed missing
 *   ever listed   = listed present + listed missing + retired present + retired absent
 *   extra on disk = retired present + unknown
 *
 * Presence is the one presence rule: a dot-prefixed or 0-byte file is absent.
 */
export function classifyMirror(
  list: GalleryList,
  historyNames: readonly string[],
  diskFiles: readonly WallpaperFileSighting[],
  assertedNames: readonly string[],
): MirrorBuckets {
  const officialNames = officialNamesOf(list)
  const priorNames = new Set([...historyNames, ...assertedNames])
  const presentNames = new Set(
    diskFiles.filter(file => isPresentWallpaperFile(file)).map(file => file.name),
  )
  const listedPresent = [...officialNames].filter(name => presentNames.has(name))
  const listedMissing = [...officialNames].filter(name => !presentNames.has(name))
  const retired = [...priorNames].filter(name => !officialNames.has(name)).toSorted()
  const retiredPresent = retired.filter(name => presentNames.has(name))
  const retiredAbsent = retired.filter(name => !presentNames.has(name))
  const unknown = [...presentNames]
    .filter(name => !officialNames.has(name) && !priorNames.has(name))
    .toSorted()

  return {
    listedPresent,
    listedMissing,
    retiredPresent,
    retiredAbsent,
    unknown,
    everListed:
      listedPresent.length + listedMissing.length + retiredPresent.length + retiredAbsent.length,
  }
}

/**
 * The unknown files a report's Mirror block still cannot account for:
 * `extraOnDisk.files` minus `retiredOnDisk.files`, sorted. This is the one
 * subtraction the Run's own warning and the verdict both read (#187); an old
 * log that recorded no retired group leaves every extra unknown.
 */
export function unknownOnDiskOf(
  mirror: {
    extraOnDisk: { files: readonly string[] }
    retiredOnDisk?: { files: readonly string[] }
  } | null,
): string[] {
  if (mirror === null) return []
  const retired = new Set(mirror.retiredOnDisk?.files ?? [])
  return mirror.extraOnDisk.files.filter(file => !retired.has(file)).toSorted()
}

/** One `{count, files}` group, sized once from the files it carries. */
function groupOf(files: string[]): FileGroup {
  return { count: files.length, files }
}

/**
 * Compare the official list with the mirror and remember the ids for the next
 * Run, and the file names the list has named. The five buckets come from
 * `classifyMirror`, which also returns the ever-listed count; `missingFromDisk`
 * is today's missing entries and `extraOnDisk` is still every complete file
 * today's list does not name (retired art plus unknown files). The names
 * history is the union of every list's names, never replaced or pruned; the
 * owner's `asserted` list is preserved unchanged.
 */
export function mergeGalleryStats(
  previous: GalleryState | null,
  { list, diskFiles }: GallerySnapshot,
  runId: string,
  at: string,
): { state: GalleryState; stats: GalleryStats } {
  const previousIds = previous?.ids ?? []
  const knownIds = new Set(previousIds)
  const previousNames = previous?.names ?? []
  const previousAsserted = previous?.asserted ?? []
  const officialNames = officialNamesOf(list)
  const names = [...new Set([...previousNames, ...officialNames])].toSorted()
  const buckets = classifyMirror(list, previousNames, diskFiles, previousAsserted)

  const newEntries = previous === null ? [] : list.entries.filter(e => !knownIds.has(e.id))
  const extra = [...buckets.retiredPresent, ...buckets.unknown].toSorted()

  return {
    state: {
      version: GALLERY_STATE_VERSION,
      // Union, never replace: a retired id that comes back must not read as new.
      ids: [...new Set([...previousIds, ...list.entries.map(entry => entry.id)])].toSorted(
        (a, b) => a - b,
      ),
      // Union, never replace: a retired name is how its file stays recognised
      // as official art rather than becoming unknown.
      names,
      // Copied verbatim from the owner's edit: the assertion is not merged into
      // the observations, sorted, pruned or used to hide a file.
      asserted: previousAsserted,
      updatedAt: at,
      runId,
    },
    stats: {
      officialTotal: list.total,
      newSinceLastRun: previous === null ? null : newEntries.length,
      newFiles: newEntries.map(entry => wallpaperNameOf(entry.url)),
      firstRun: previous === null,
      everListed: buckets.everListed,
      mirror: {
        missingFromDisk: groupOf(buckets.listedMissing),
        extraOnDisk: groupOf(extra),
        retiredOnDisk: groupOf(buckets.retiredPresent),
        retiredMissingFromDisk: groupOf(buckets.retiredAbsent),
      },
    },
  }
}

/**
 * The numbers for a Run whose list call failed. Nothing is invented: an
 * unknown total stays `null` rather than falling back to counting files, which
 * is how the gallery total used to end up wrong (docs/adr/0006).
 */
export function unavailableGalleryStats(previous: GalleryState | null): GalleryStats {
  return {
    officialTotal: null,
    newSinceLastRun: null,
    newFiles: [],
    firstRun: previous === null,
    // The list was not read, so what it has ever named is not checked — a
    // `null`, never a zero.
    everListed: null,
    mirror: null,
  }
}
