// ── The asset: one Wallpaper, as the pipeline's unit (#158) ────────
//
// The Gallery list numbers every entry, names its URL and serves it under a file
// name. Discovery used to keep only the URL — the id was read and thrown away —
// so Download had to recover the file name from the URL and identity existed
// only as a URL again. An `ImageAsset` carries the three together, so a stage can
// talk about a Wallpaper instead of a string (ADR 0026).
//
// There is no `status` field. Nothing in this program persists per-asset
// progress: a Download outcome is a return value, the Gallery state is a set of
// ids and the Mirror is a set of file names. A status would be a state machine
// with no store, and a mutable field every stage may write is the opposite of a
// stage taking its stated input and returning its stated output.
//
// `category`, `mimeType` and `bytes` are declared and left absent: a stage that
// can answer them fills them, and an invented value is worse than an absent one.
// Discovery can answer none of the three, so the assets it produces carry none.

/** One Wallpaper on its way through a Run: identity, address and file name. */
export interface ImageAsset {
  /** The Gallery's own id for the entry; stable across re-encodes. */
  id: number
  /** The site's URL for the image, exactly as the Gallery list names it. */
  url: string
  /** The basename Download puts the bytes under and the Mirror compares, `wallpaperNameOf(url)`. */
  filename: string
  /** The Gallery category, when a stage can answer one; declared, not invented. */
  category?: string
  /** The image's MIME type, when a response can answer one; declared, not invented. */
  mimeType?: string
  /** The image's size in bytes, when a response can answer one; declared, not invented. */
  bytes?: number
}
