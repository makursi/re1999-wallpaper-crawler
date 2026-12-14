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
//   2. The data directory is brought to the layout this program understands. An
//      unrecognised or newer layout throws its Chinese refusal here, also before
//      anything is written.
//   3. Only then is the Run's logger constructed — it creates the log directory —
//      and the HTTP client and the storage mechanisms are handed out.
//
// A check builds no logger and no client: it prints a verdict and exits, so
// asking for its configuration must not create a log directory. That is why the
// two entries get two functions rather than one object with an optional half.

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
  logger: Logger
  /** The HTTP client the Gallery request and Download call, constructed once here. */
  http: HttpClient
  /** The one atomic write, bound here: Download hands it the bytes it fetched. */
  writeFile: DownloadWrite
}

// The types a caller receives, re-exported so an entry imports the composition
// root and nothing else from the layers below it.
export type { LegacyMove, LoadedConfig, Logger }
export { DataLayoutError } from '../infrastructure/storage/data-layout.js'

/**
 * Read the configuration, then bring the data directory to the current layout.
 *
 * The order is the promise: an unusable configuration refuses before the data
 * directory is inspected, and a refused layout refuses before the logger can
 * create a directory. Both refusals leave every file as it was found.
 */
function readConfigurationAndLayout(): Bootstrapped {
  const env = process.env
  // The two roots are resolved once, here, and passed down as values (#78).
  const appRoot = resolveAppRoot(env)
  const dataRoot = dataRootOf(appRoot, env)
  const config = loadConfig({ appRoot, dataRoot, env })

  const layout = ensureDataLayout({
    appRoot,
    dataRoot,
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

/** Bootstrap a Run: the configuration, the layout, the storage, the logger and the client. */
export function bootstrapRun(): RunBootstrap {
  const bootstrapped = readConfigurationAndLayout()
  return {
    ...bootstrapped,
    logger: createLogger(bootstrapped.config.logDir, bootstrapped.config.logLevel),
    http: createHttpClient(),
    writeFile: writeFileAtomically,
  }
}

/** Bootstrap a check: the same configuration, layout and storage; no logger and no client. */
export function bootstrapCheck(): Bootstrapped {
  return readConfigurationAndLayout()
}
