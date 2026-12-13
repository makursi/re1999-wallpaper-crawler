// ── The Gallery list payload: its shape, and the rule that it is complete ──
//
// The site's own list endpoint answers the whole gallery in one request: every
// entry, with the id the gallery numbers it by, plus the total. This module owns
// what that answer must look like and what may be trusted from it; the request
// itself belongs to gallery-client.ts. See docs/adr/0006.
//
// A page shorter than its own total is refused here rather than passed on: a
// partial list would silently report Wallpapers as missing and new, which is the
// one failure the source must not have.

import { z } from 'zod'

import { wallpaperNameOf } from '../../wallpaper-url.js'

export interface GalleryEntry {
  /** The gallery's own id for the entry; stable across re-encodes. */
  id: number
  url: string
}

export interface GalleryList {
  /** What the source says the gallery holds. */
  total: number
  entries: GalleryEntry[]
}

export class GallerySourceError extends Error {
  override name = 'GallerySourceError'
}

const payloadSchema = z.object({
  code: z.number(),
  data: z.object({
    total: z.number().int().nonnegative(),
    pageData: z.array(
      z.object({
        id: z.number().int(),
        // The payload also carries `title`, which is null for 225 of the 1001
        // entries and disagrees with the id for 625 of them. Not worth keeping.
        pictureUrl: z.string().min(1),
      }),
    ),
  }),
})

/**
 * Parse a list response, refusing anything that cannot be trusted as complete.
 * Every refusal is a `GallerySourceError`: the caller reports the source as
 * unavailable rather than guessing at the numbers (see docs/adr/0006).
 */
export function parseGalleryList(payload: unknown): GalleryList {
  const parsed = payloadSchema.safeParse(payload)
  if (!parsed.success) {
    throw new GallerySourceError(`unexpected list payload: ${parsed.error.message}`)
  }
  if (parsed.data.code !== 200) {
    throw new GallerySourceError(`list endpoint answered code ${parsed.data.code}`)
  }

  const { total, pageData } = parsed.data.data
  if (pageData.length !== total) {
    // A short page means the response was paginated or capped: a partial list
    // would silently report Wallpapers as missing and new.
    throw new GallerySourceError(`incomplete list: ${pageData.length} of ${total} entries`)
  }

  return {
    total,
    entries: pageData.map(entry => ({ id: entry.id, url: entry.pictureUrl })),
  }
}

/** The names the Mirror check and the filter check both key on. */
export function officialNamesOf(list: GalleryList): Set<string> {
  return new Set(list.entries.map(entry => wallpaperNameOf(entry.url)))
}

/**
 * The dropped URLs the list calls Wallpapers — a rule that swallowed one. `null`
 * when the list was unavailable, because "not checked" is not "nothing wrong".
 */
export function falsePositivesAmong(
  dropped: readonly string[],
  list: GalleryList | null,
): string[] | null {
  if (list === null) return null
  const officialNames = officialNamesOf(list)
  return dropped.filter(url => officialNames.has(wallpaperNameOf(url)))
}
