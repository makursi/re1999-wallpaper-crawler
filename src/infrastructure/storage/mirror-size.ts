// ── The Mirror's size on disk ──────────────────────────────────────
//
// The terminal summary prints one number the Run's report does not carry: the
// total size of the Wallpaper files in the Mirror. It is not part of the Run's
// sequence, so it is not a stage; it is a storage mechanism the entry asks for
// after the Run, through the storage object the composition root built.
//
// Which files are Wallpapers is `src/core/wallpaper-url.ts`'s rule, not this
// module's: the predicate is injected by the composition root, because
// `infrastructure/` reaches `core/` only through the layer test's allow-list and
// this is not one of its edges. This module reads the directory and adds the
// sizes of the names the rule accepts; it owns no naming rule of its own.

import { readdir } from 'node:fs/promises'
import * as path from 'node:path'

import { fileSize } from './archive.js'

/**
 * Sum the bytes of the files in `imagesDir` whose name the predicate accepts.
 * `null` when the directory does not exist: a Run that never created a Mirror
 * has no size, and `0` would claim it did.
 */

export async function readMirrorFiles(dir: string) {
  const names = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null
    throw err
  })
  if (!names) return null
  const entries: { name: string; bytes: number | null }[] = []
  let next = 0
  async function scan(): Promise<void> {
    while (next < names!.length) {
      const index = next++
      const name = names![index]
      entries[index] = { name, bytes: await fileSize(path.join(dir, name)) }
    }
  }
  await Promise.all(Array.from({ length: Math.min(names.length, 16) }, scan))
  return entries
}
export async function mirrorSizeBytes(
  dir: string,
  accept: (name: string) => boolean,
): Promise<number | null> {
  const files = await readMirrorFiles(dir)
  return (
    files?.reduce((sum, file) => (accept(file.name) ? sum + (file.bytes ?? 0) : sum), 0) ?? null
  )
}
