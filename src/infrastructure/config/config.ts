// ── The configuration, read once ───────────────────────────────────
//
// The pipeline's configuration is a value now, not a set of module constants:
// `loadConfig` is the one call that reads it, and it returns everything a Run or
// a check resolves from it. Importing this module parses nothing — no layer is
// opened, no environment variable is consulted, no data layout is inspected — so
// a module can be imported and tested without a working configuration (#159).
//
// The read is strict on purpose: an absent or unusable configuration throws the
// schema's `ZodError` here, before the caller can write anything, exactly as the
// import-time parse did before the composition root existed. The schema itself,
// and the tolerant reads, live in `src/infrastructure/config/config-read.ts`,
// which remains their one home.
//
// The two roots are inputs: the composition root resolves them once (the
// environment's `RE1999_APP_ROOT` / `RE1999_DATA_ROOT`, or the fallbacks
// `src/core/app-root.ts` names) and passes them in. Nothing here derives a path
// from its own module's location (#78), and the data directory stays a child of
// the application root by default (#117).

import * as path from 'node:path'

import type { ConfigValues } from './config-read.js'
import {
  DEFAULT_USER_AGENT,
  galleryListUrlOf,
  parseConfig,
  readLayeredConfig,
  siteConfig,
} from './config-read.js'

/** One configuration, read once: the values and the paths a caller resolves from them. */
export interface LoadedConfig {
  /** The application root: where `.env` lives. */
  appRoot: string
  /** The user's data directory: the Mirror, the Run logs and `user.env`. */
  dataRoot: string
  /**
   * The schema's raw `IMAGES_DIR` / `LOG_DIR`. They are what the legacy-layout
   * migration compares against the old checkout's directories, so a custom mirror
   * path is recognised too and not stranded in the program directory.
   */
  imagesDirSetting: string
  logDirSetting: string
  /** The Mirror, resolved under the data root. */
  imagesDir: string
  /** The Run log directory, resolved under the data root. */
  logDir: string
  /** `images/.gallery-state.json`; beside the Mirror it describes (ADR 0006). */
  galleryStateFile: string
  /** The site origin: relative Wallpaper URLs resolve against it and it is the `Referer`. */
  baseOrigin: string
  /** How many downloads one batch carries. */
  batchSize: number
  /** The site's own Gallery list endpoint, derived from the origin. */
  galleryListUrl: string
  /**
   * The download's `User-Agent`: the layered files' or the process environment's
   * value, with the module default when neither names one.
   */
  userAgent: string
  /**
   * The Run log level the layers name, if any. `LOG_LEVEL` is not a schema key —
   * the logger's own default covers its absence — but a `.env` line must still
   * reach the logger, so the layered read is what supplies it.
   */
  logLevel: string | undefined
  /** The one startup line saying the user's overrides were loaded, or `null`. */
  notice: string | null
}

export interface LoadConfigOptions {
  /** The application root, resolved once by the composition root. */
  appRoot: string
  /** The user's data directory, resolved once by the composition root. */
  dataRoot: string
  /** The process environment, which wins over both files; defaults to the process's. */
  env?: NodeJS.ProcessEnv
}

/**
 * Read the configuration exactly once: the two layers, the schema's strict parse,
 * and the paths derived from the validated values.
 *
 * This is the one entry point the composition root calls. It throws the schema's
 * `ZodError` for an unusable configuration — the refusal that must arrive before
 * anything is written — and it has no other side effect: the returned value is
 * how a caller sees a `.env` line, rather than through a mutated environment.
 */
export function loadConfig(options: LoadConfigOptions): LoadedConfig {
  const layered = readLayeredConfig(options)
  // Re-parse the merged environment when the tolerant read found nothing usable:
  // this is what keeps the refusal a `ZodError` with the exact key, exactly as
  // `dotenv/config` + `parseConfig` gave it before #78.
  const values: ConfigValues = layered.values ?? parseConfig(layered.env)
  const site = siteConfig(options.appRoot, values, options.dataRoot)

  return {
    appRoot: path.resolve(options.appRoot),
    dataRoot: path.resolve(options.dataRoot),
    imagesDirSetting: values.IMAGES_DIR,
    logDirSetting: values.LOG_DIR,
    imagesDir: site.imagesDir,
    logDir: site.logDir,
    galleryStateFile: site.galleryStateFile,
    baseOrigin: values.BASE_ORIGIN,
    batchSize: values.BATCH_SIZE,
    galleryListUrl: galleryListUrlOf(values.BASE_ORIGIN),
    userAgent: layered.env.USER_AGENT ?? DEFAULT_USER_AGENT,
    logLevel: layered.env.LOG_LEVEL,
    notice: layered.notice,
  }
}
