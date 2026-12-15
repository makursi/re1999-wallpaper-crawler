// ── The composition root ───────────────────────────────────────────
//
// The one module that builds the program's infrastructure and hands it to
// whichever entry is running: each entry calls the function named for it and
// receives everything it runs on, so "which HTTP client, which logger, which
// configuration, which storage" is answered here and nowhere else. There is no
// container library — a handful of injected values does not need one (#159).
//
// What it guarantees, in this order:
//
//   1. The configuration is read once (`loadConfig`). An unusable one throws the
//      schema's `ZodError` here, before anything is written.
//   2. A Run claims its resolved data directory with an OS-held object — a
//      Windows named pipe (the supported platform), or a Linux abstract Unix
//      socket for CI/test-platform support: no file is created and there is no
//      staleness rule. A second Run on that directory throws its typed refusal
//      here, before the layout step can write or move anything. A check takes
//      no claim.
//   3. The data directory is brought to the layout this program understands. An
//      unrecognised or newer layout throws its Chinese refusal here, also before
//      anything is written.
//   4. Only then is the Run's logger constructed — it creates the log directory —
//      and the HTTP client and the storage mechanisms are handed out.
//
// A failed Run start releases its claim; the OS also releases it when the
// process ends. A check builds no logger, no client and no claim: it prints a
// verdict and exits, so asking for its configuration must not create a log
// directory or meet a Run's claim. That is why the two entries get two functions
// rather than one object with an optional half.

import process from 'node:process'

import { dataRootOf, resolveAppRoot } from '../core/app-root.js'
import type { DownloadWrite } from '../core/download/download.js'
import type { GalleryState } from '../core/gallery/gallery-state.js'
import { isWallpaperFile } from '../core/wallpaper-url.js'
import type { LoadedConfig } from '../infrastructure/config/config.js'
import { loadConfig } from '../infrastructure/config/config.js'
import type { HttpClient } from '../infrastructure/http/http.js'
import { createHttpClient } from '../infrastructure/http/http.js'
import type { Logger } from '../infrastructure/logging/logger.js'
import { createLogger } from '../infrastructure/logging/logger.js'
import { writeFileAtomically } from '../infrastructure/storage/atomic-write.js'
import type { LegacyMove } from '../infrastructure/storage/data-layout.js'
import { DataLayoutError, ensureDataLayout } from '../infrastructure/storage/data-layout.js'
import {
  readGalleryState,
  writeGalleryState,
} from '../infrastructure/storage/gallery-state-file.js'
import { mirrorSizeBytes } from '../infrastructure/storage/mirror-size.js'
import type { RunClaim } from '../infrastructure/storage/run-claim.js'
import { claimRun } from '../infrastructure/storage/run-claim.js'

/**
 * The storage mechanisms, in the shape a caller can be handed: the Gallery state
 * file's read and write, and the Mirror's total size. The data layout is a
 * start-up step that returns its own value, so it is not part of this object.
 */
export interface Storage {
  readGalleryState: (file: string) => GalleryState | null
  writeGalleryState: (file: string, state: GalleryState) => void
  /**
   * The Mirror's total size in bytes, or `null` when there is no Mirror. Core's
   * Wallpaper-file rule is bound to it here, so the entry can ask for the number
   * without importing `core/` (`interfaces/` imports `application/` only).
   */
  mirrorSizeBytes: (imagesDir: string) => number | null
}

/** What both entries receive: the configuration read once, the storage and the layout. */
export interface Bootstrapped {
  config: LoadedConfig
  storage: Storage
  /** The legacy directories this start moved, in the order it moved them. */
  migrated: LegacyMove[]
}

/** Everything a Run's entry runs on. */
export interface RunBootstrap extends Bootstrapped {
  /** The OS-held claim on the resolved data directory, released when the Run ends. */
  claim: RunClaim
  logger: Logger
  /** The HTTP client the Gallery request and Download call, constructed once here. */
  http: HttpClient
  /** The one atomic write, bound here: Download hands it the bytes it fetched. */
  writeFile: DownloadWrite
}

// The types a caller receives, re-exported so an entry imports the composition
// root and nothing else from the layers below it.
export type { LegacyMove, LoadedConfig, Logger, RunClaim }
export { DataLayoutError } from '../infrastructure/storage/data-layout.js'
export { RunClaimError } from '../infrastructure/storage/run-claim.js'

/**
 * Read the configuration once. The two roots are resolved here and passed down
 * as values (#78); the layered read itself is the configuration's home.
 */
function readConfiguration(): LoadedConfig {
  const env = process.env
  const appRoot = resolveAppRoot(env)
  const dataRoot = dataRootOf(appRoot, env)
  return loadConfig({ appRoot, dataRoot, env })
}

/**
 * Bring the data directory to the current layout and build the storage both
 * entries receive.
 *
 * The order is the promise: an unusable configuration refuses before the data
 * directory is inspected, and a refused layout refuses before the logger can
 * create a directory. Both refusals leave every file as it was found.
 */
function layoutAndStorage(config: LoadedConfig): Bootstrapped {
  const layout = ensureDataLayout({
    appRoot: config.appRoot,
    dataRoot: config.dataRoot,
    configuredImagesDir: config.imagesDirSetting,
    configuredLogDir: config.logDirSetting,
  })
  if (!layout.ok) throw new DataLayoutError(layout.refusal)

  return {
    config,
    storage: {
      readGalleryState,
      writeGalleryState,
      mirrorSizeBytes: imagesDir => mirrorSizeBytes(imagesDir, isWallpaperFile),
    },
    migrated: layout.ready.migrated,
  }
}

/**
 * Bootstrap a Run: the configuration, the claim, the layout, the storage, the
 * logger and the client.
 *
 * The claim is taken before the layout step, which may create the data root and
 * write its marker: a second Run on one data directory therefore refuses before
 * it writes or moves anything. The claim is released if anything after it
 * throws during start-up; the entry releases it when the Run ends.
 */
export async function bootstrapRun(): Promise<RunBootstrap> {
  const config = readConfiguration()
  const claim = await claimRun(config.dataRoot)
  try {
    const bootstrapped = layoutAndStorage(config)
    return {
      ...bootstrapped,
      claim,
      logger: createLogger(bootstrapped.config.logDir, bootstrapped.config.logLevel),
      http: createHttpClient(),
      writeFile: writeFileAtomically,
    }
  } catch (error) {
    claim.release()
    throw error
  }
}

/** Bootstrap a check: the same configuration, layout and storage; no claim, logger or client. */
export function bootstrapCheck(): Bootstrapped {
  return layoutAndStorage(readConfiguration())
}
