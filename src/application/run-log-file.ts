// ── The Run log directory, as the filesystem sees it ────────────────
//
// The two facts the check command's service
// (`src/application/services/verdict.service.ts`) reads from the Run log
// directory: which `run-*.jsonl` (or legacy `save-wallpapers-*.jsonl`) is
// newest, and whether a claimed new file is present by the one Wallpaper
// presence rule (`src/core/wallpaper-url.ts`). The verdict is `assessRun`'s and
// the probe is one of its *inputs*, so the reading and the verdict name the same
// log.
//
// It lives at the `src/core/` root on purpose: `src/core/report/**` is pure and keeps the
// filesystem out of the verdict; this module is where that reading happens.

import { readdir } from 'node:fs/promises'
import * as path from 'node:path'

import type { FileProbe } from '../core/report/run-log.js'
import { logRunIdOf } from '../core/report/run-log.js'
import { isPresentWallpaperFile } from '../core/wallpaper-url.js'
import { readMirrorFiles } from '../infrastructure/storage/mirror-size.js'

/**
 * The newest Run log's name in `dir`, or `null` when there is none.
 *
 * The order is by the name's `runId`, never by the whole file name and never by
 * mtime. A `runId` is a zero-padded fixed-width timestamp, so comparing it
 * ascending is an exact ordering — a guess from mtimes would let a copy or a
 * touch name a different Run. The whole name cannot be the key: a plain string
 * compare ranks every legacy `save-wallpapers-…` after every new `run-…`
 * (`s` > `r`), so yesterday's legacy log would beat today's — the reason
 * `logRunIdOf` (the one name predicate, in the pure report layer) supplies the
 * key. A directory that is not there holds no Runs, which is a reading and not
 * an error.
 */
export async function newestRunLogName(dir: string): Promise<string | null> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return null
  }
  const runLogs: { name: string; runId: string }[] = []
  for (const name of names) {
    const runId = logRunIdOf(name)
    if (runId !== null) runLogs.push({ name, runId })
  }
  runLogs.sort((a, b) => {
    if (a.runId !== b.runId) return a.runId < b.runId ? -1 : 1
    // Both names belong to the same Run (a legacy log copied beside a new one);
    // break the tie by name so the pick does not depend on the listing order.
    return a.name < b.name ? -1 : 1
  })
  return runLogs.at(-1)?.name ?? null
}

/** The newest Run log's whole path — the file the check command prints and reads. */
export async function newestRunLogPath(dir: string): Promise<string | null> {
  const name = await newestRunLogName(dir)
  return name === null ? null : path.join(dir, name)
}

/**
 * The file probe the check command uses: a Run report's claimed new file is a
 * Wallpaper filename, named the way Download names them (ADR 0004 / the Mirror
 * check), so the probe resolves it inside the Mirror rather than re-deriving
 * anything from a URL. It shares `isPresentWallpaperFile` instead of restating
 * the rule: an empty file left by a failed write, or a hidden temporary name,
 * is not "the file arrived".
 */

export async function createFileProbe(imagesDir: string): Promise<FileProbe> {
  const files = (await readMirrorFiles(imagesDir)) ?? []
  const present = new Set(files.filter(isPresentWallpaperFile).map(file => file.name))
  return filename => present.has(filename)
}
