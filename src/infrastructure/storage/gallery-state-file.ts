// ── The Gallery state file: the mechanism behind the cross-Run memory ──
//
// `src/core/gallery/gallery-state.ts` owns what the state means — the id and
// name history, the owner's assertion, the merge and the five-bucket mirror
// comparison. This module owns where it is kept: one JSON file beside the Mirror
// (`images/.gallery-state.json`), read tolerantly and written in the shape the
// state rule carries.
//
// The reading is deliberately forgiving: a missing file, an unreadable one, or
// one written by a superseded version all mean "no usable record yet", and the
// Run becomes a first Run. That tolerance is the mechanism's, so the rule module
// never opens a file and can be imported without a data directory.
//
// The write goes through the atomic-write mechanism: a partial state file never
// reaches the final name, so it cannot read as "no record yet" and cost the Run
// its new-since-the-last-Run baseline.

import * as fs from 'node:fs/promises'

import { z } from 'zod'

import type { GalleryState } from '../../core/gallery/gallery-state.js'
import { GALLERY_STATE_VERSION } from '../../core/gallery/gallery-state.js'
import { publishText } from './atomic-write.js'

const stateSchema = z.object({
  version: z.literal(GALLERY_STATE_VERSION),
  ids: z.array(z.number().int()),
  // Optional: a state file written before #186 has no names and reads as none,
  // so the record needs no version bump.
  names: z.array(z.string()).optional(),
  // Optional: a state file written before #188 has no asserted names and reads
  // as none, so the record needs no version bump.
  asserted: z.array(z.string()).optional(),
  updatedAt: z.string(),
  runId: z.string(),
})

/**
 * The state record in `file`, or `null` when there is no usable one. Missing,
 * unreadable or superseded state is not an error.
 */
export async function readGalleryState(file: string): Promise<GalleryState | null> {
  try {
    const parsed = stateSchema.safeParse(JSON.parse(await fs.readFile(file, 'utf8')))
    return parsed.success
      ? {
          ...parsed.data,
          names: parsed.data.names ?? [],
          asserted: parsed.data.asserted ?? [],
        }
      : null
  } catch {
    return null
  }
}

/** Write one state record; the caller owns the directory and its errors. */
export async function writeGalleryState(file: string, state: GalleryState): Promise<void> {
  await publishText(file, `${JSON.stringify(state, null, 2)}\n`)
}
