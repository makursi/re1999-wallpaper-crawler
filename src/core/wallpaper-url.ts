// ── The Wallpaper URL vocabulary: names, files and Site assets ─────
//
// Discovery once captured every image request the SPA made, and some of those
// were not Wallpapers: the site's own HTML, analytics pixels, and its UI art
// (background, music-player covers, icons). Since #76 the Gallery list is the
// Run's source of Wallpapers (docs/adr/0018), and since #158 the unit that flows
// through the pipeline is an `ImageAsset`, so the Site asset rules no longer sit
// on the Run's path — they remain the vocabulary for "is this a Wallpaper" (the
// leak accounting older Run logs still carry). The rest is live:
// `wallpaperNameOf` is the one name rule the asset, the Mirror check and the
// Gallery state share, `isWallpaperFile` recognises a file on disk (the Mirror
// size counts them), and `isPresentWallpaperFile` is the one presence rule the
// content-hash skip, the Mirror readings and the check command's probe all call: a
// Wallpaper is present only when its name is there and it is non-empty.

export const IMAGE_EXTENSIONS: readonly string[] = ['.png', '.jpg', '.jpeg', '.webp', '.gif']

/**
 * One reason a captured URL is a Site asset. Each kind carries exactly the
 * data it needs, so a rule cannot be written without its match value.
 */
export type SiteAssetRule =
  | { kind: 'nonImage'; reason: string }
  | { kind: 'host'; value: string; reason: string }
  | { kind: 'pathPrefix'; value: string; reason: string }
  | { kind: 'filenamePrefix'; value: string; reason: string }
  | { kind: 'filenameIn'; values: readonly string[]; reason: string }

// Site assets observed in the capture, marked so they are never downloaded
// again. Rules are structural (host / path / filename prefix) rather than
// exact filenames, because analytics pixel URLs carry per-request query
// strings and icon filenames embed a build hash. See docs/adr/0004.
export const SITE_ASSET_RULES: readonly SiteAssetRule[] = [
  {
    kind: 'nonImage',
    reason: "not an image URL we download (the page's own HTML, SVG art)",
  },
  {
    kind: 'host',
    value: 'hm.baidu.com',
    reason: 'Baidu Analytics tracking pixel (1x1 GIF)',
  },
  {
    kind: 'pathPrefix',
    value: '/home/img/',
    reason: 'site UI art (page background, music-player covers)',
  },
  {
    kind: 'filenamePrefix',
    value: 'icon-',
    reason: 'site icon / favicon',
  },
  {
    kind: 'filenameIn',
    // The UI chrome the Discovery script used to drop in its own untested
    // filter. Same decision, so it lives with the other rules now (ADR 0004).
    values: [
      'pre.png',
      'next.png',
      'star.png',
      'hide.png',
      'share.png',
      'menuc.png',
      'menu.png',
      'v2c.png',
      'b.png',
      's.png',
      'a.png',
      'd.png',
      'c.png',
      'pc.png',
      'z.png',
      'log.png',
      'logo.png',
      'wx.png',
      'age.png',
      'ageword.png',
      'agewordm.png',
      'cha.png',
      'v2.webp',
    ],
    reason: 'site UI chrome (nav arrows, player, share and age-gate icons)',
  },
]

export function isImageUrl(url: string): boolean {
  const lower = url.toLowerCase()
  if (lower.startsWith('data:') || lower.startsWith('blob:')) return false
  const path = lower.split('?')[0].split('#')[0]
  return IMAGE_EXTENSIONS.some(ext => path.endsWith(ext))
}

function urlOf(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

/**
 * The basename Download hands to the atomic write for a URL — decoded, query and
 * hash dropped. Both the Site asset rules and the Gallery mirror check key on it,
 * so "the same image" means the same string wherever it is compared.
 */
export function wallpaperNameOf(url: string): string {
  const withoutQuery = url.split('?')[0].split('#')[0]
  const segments = withoutQuery.split('/')
  const raw = segments[segments.length - 1] ?? ''
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** A downloaded Wallpaper file, as opposed to a Site asset that slipped in. */
export function isWallpaperFile(name: string): boolean {
  const lower = name.toLowerCase()
  const dot = lower.lastIndexOf('.')
  // `dot > 0` so a nameless dotfile like `.jpg` is not a Wallpaper
  return dot > 0 && IMAGE_EXTENSIONS.includes(lower.slice(dot))
}

/**
 * What the Mirror's directory read found for one name: its size in bytes, or
 * `null` when no file carries that name. The presence rule's input, so a reader
 * that can only answer "the file is there" says `0` or `null` rather than
 * restating the rule.
 */
export interface WallpaperFileSighting {
  name: string
  bytes: number | null
}

/**
 * Whether the Mirror holds this Wallpaper file. Presence has one meaning: the
 * name is there and the file is non-empty. A 0-byte file is therefore absent —
 * the content-hash skip downloads it again, the Mirror readings report it
 * missing, and the check command's probe rejects it. A dot-prefixed name is a
 * temporary or state file, never a Wallpaper, even when it holds bytes.
 *
 * A non-empty truncated file still counts: telling it from a small image needs
 * the file's bytes, which is a separate decision (`docs/notes/atomic-write.md`,
 * Open).
 */
export function isPresentWallpaperFile({ name, bytes }: WallpaperFileSighting): boolean {
  return !name.startsWith('.') && bytes !== null && bytes > 0
}

function filenameOf(url: string): string {
  return wallpaperNameOf(url).toLowerCase()
}

function matchesRule(rule: SiteAssetRule, url: string): boolean {
  switch (rule.kind) {
    case 'nonImage':
      return !isImageUrl(url)
    case 'host':
      return urlOf(url)?.host.toLowerCase() === rule.value
    case 'pathPrefix':
      return urlOf(url)?.pathname.toLowerCase().startsWith(rule.value) ?? false
    case 'filenamePrefix':
      return filenameOf(url).startsWith(rule.value)
    case 'filenameIn':
      return rule.values.includes(filenameOf(url))
    default: {
      // Unreachable: `kind` is an exhaustive union. The assignment fails to
      // compile if a new kind is added without a case above.
      const unhandled: never = rule
      return unhandled
    }
  }
}

/** The rule that marks this URL as a Site asset, or `null` if it is a Wallpaper. */
export function classifySiteAsset(url: string): SiteAssetRule | null {
  for (const rule of SITE_ASSET_RULES) {
    if (matchesRule(rule, url)) return rule
  }
  return null
}

export function isSiteAsset(url: string): boolean {
  return classifySiteAsset(url) !== null
}

export function splitWallpaperUrls(urls: readonly string[]): {
  wallpapers: string[]
  siteAssets: string[]
} {
  const wallpapers: string[] = []
  const siteAssets: string[] = []
  for (const url of urls) {
    if (isSiteAsset(url)) siteAssets.push(url)
    else wallpapers.push(url)
  }
  return { wallpapers, siteAssets }
}

/** Compact rule list for the `run_meta` config snapshot (config-drift detection). */
export function describeSiteAssetRules(): string {
  return SITE_ASSET_RULES.map(describeRule).join(' ')
}

function describeRule(rule: SiteAssetRule): string {
  switch (rule.kind) {
    case 'nonImage':
      return rule.kind
    case 'filenameIn':
      return `${rule.kind}:${rule.values.join(',')}`
    case 'host':
    case 'pathPrefix':
    case 'filenamePrefix':
      return `${rule.kind}:${rule.value}`
    default: {
      // Same guard as matchesRule: a new kind must say how it prints.
      const unhandled: never = rule
      return unhandled
    }
  }
}
