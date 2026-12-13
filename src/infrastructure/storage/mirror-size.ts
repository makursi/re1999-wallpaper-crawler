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

import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * Sum the bytes of the files in `imagesDir` whose name the predicate accepts.
 * `null` when the directory does not exist: a Run that never created a Mirror
 * has no size, and `0` would claim it did.
 */
export function mirrorSizeBytes(
  imagesDir: string,
  isWallpaperFile: (name: string) => boolean,
): number | null {
  if (!fs.existsSync(imagesDir)) return null

  let bytes = 0
  for (const name of fs.readdirSync(imagesDir)) {
    if (!isWallpaperFile(name)) continue
    bytes += fs.statSync(path.join(imagesDir, name)).size
  }
  return bytes
}
