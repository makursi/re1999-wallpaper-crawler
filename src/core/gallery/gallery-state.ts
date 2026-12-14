// ── Gallery state: cross-Run memory of the official list ────────────
//
// The site's list endpoint is the source of truth for what the gallery holds
// (see source/re1999/gallery-schema.ts). This module keeps the one thing the
// endpoint cannot answer on its own — which entries the previous Run already
// saw — and derives the per-Run numbers from it: what is new, and how the local
// mirror compares to the official list.
//
// This is the rule half. The file it lives in — `images/.gallery-state.json`,
// next to the mirror it describes, and the tolerance for a missing or superseded
// record — is a storage mechanism, in
// `src/infrastructure/storage/gallery-state-file.ts` (#159). The rule never
// touches a file, so importing it needs no data directory.

import type { GalleryList } from '../source/re1999/gallery-schema.js'
import { officialNamesOf } from '../source/re1999/gallery-schema.js'
import { isPresentWallpaperFile, wallpaperNameOf } from '../wallpaper-url.js'

export const GALLERY_STATE_VERSION = 1

export interface GalleryState {
  version: typeof GALLERY_STATE_VERSION
  /** Every entry id the gallery has exposed, ascending. */
  ids: number[]
  updatedAt: string
  runId: string
}

export interface MirrorGap {
  count: number
  files: string[]
}

export interface GalleryStats {
  /** What the list says the gallery holds; `null` when the list was unavailable. */
  officialTotal: number | null
  /** Entries new since the previous Run; `null` when there is nothing to compare. */
  newSinceLastRun: number | null
  newFiles: string[]
  firstRun: boolean
  /** How `images/` compares to the list; `null` when the list was unavailable. */
  mirror: { missingFromDisk: MirrorGap; extraOnDisk: MirrorGap } | null
}

/**
 * One file the Mirror's directory read found. The byte count travels with the
 * name because presence is not an existence test any more (#172): the rule
 * module decides which entries are Wallpapers, and the use case only reads a
 * directory and each entry's size.
 */
export interface MirrorFile {
  name: string
  /** The file's size in bytes; a 0-byte file is not a Wallpaper the owner has. */
  bytes: number
}

export interface GallerySnapshot {
  list: GalleryList
  /**
   * Every entry in `images/` with its byte count. Dotfiles (the state file, a
   * leftover temporary file) are ignored by the rule, not by the reader.
   */
  diskFiles: readonly MirrorFile[]
}

/**
 * The Gallery state's storage, injected. The rule never opens the file; the
 * composition root binds this to `src/infrastructure/storage/gallery-state-file.ts`
 * and the path the layout gives it, so a Run's orchestration can read and write
 * the record without owning the mechanism.
 */
export interface GalleryStateStore {
  read: () => GalleryState | null
  write: (state: GalleryState) => void
}

/**
 * Compare the official list with the mirror and remember the ids for the next
 * Run. Both directions of the gap use the one presence rule: an official entry
 * is missing unless the Mirror holds a complete file under its name, and only a
 * complete file the list does not name is extra.
 */
export function mergeGalleryStats(
  previous: GalleryState | null,
  { list, diskFiles }: GallerySnapshot,
  runId: string,
  at: string,
): { state: GalleryState; stats: GalleryStats } {
  const previousIds = previous?.ids ?? []
  const knownIds = new Set(previousIds)
  const officialNames = officialNamesOf(list)
  const bytesByName = new Map(diskFiles.map(file => [file.name, file.bytes]))
  const present = (name: string): boolean =>
    isPresentWallpaperFile({ name, bytes: bytesByName.get(name) ?? null })

  const newEntries = previous === null ? [] : list.entries.filter(e => !knownIds.has(e.id))
  const missing = [...officialNames].filter(name => !present(name))
  const extra = diskFiles
    .filter(file => isPresentWallpaperFile(file) && !officialNames.has(file.name))
    .map(file => file.name)
    .toSorted()

  return {
    state: {
      version: GALLERY_STATE_VERSION,
      // Union, never replace: a retired id that comes back must not read as new.
      ids: [...new Set([...previousIds, ...list.entries.map(entry => entry.id)])].toSorted(
        (a, b) => a - b,
      ),
      updatedAt: at,
      runId,
    },
    stats: {
      officialTotal: list.total,
      newSinceLastRun: previous === null ? null : newEntries.length,
      newFiles: newEntries.map(entry => wallpaperNameOf(entry.url)),
      firstRun: previous === null,
      mirror: {
        missingFromDisk: { count: missing.length, files: missing },
        extraOnDisk: { count: extra.length, files: extra.toSorted() },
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
    mirror: null,
  }
}
