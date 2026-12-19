// ── A download is committed only if it is an image (#181) ─────────
//
// A 200 is not a promise that the body is a Wallpaper: the CDN can answer an
// error page or an interstitial with a success status, and a transfer can stop
// after the first four bytes of a perfectly valid JPEG. Either would be
// committed under a Wallpaper's name, and the content-hash skip would then
// protect it for ever. This module reads the bytes Download already holds: the
// head names the format (the four the Wallpaper-file extension list accepts)
// and the tail proves the body was not cut short.
//
// No image library and no second runtime enter the program. The head is a table
// of four signatures, and the tail is a byte search over the same buffer; on the
// measured Mirror a head-and-tail pass over all 1095 files took 133 ms.
//
// The tail rules are tolerant on purpose, because a valid image that carries
// trailing bytes must not be refused for ever — a refused download is tried
// again on every later Run. Each window is the largest number of trailing bytes
// that still leaves the format's end marker inside it: JPEG's end-of-image
// marker within the last 512 bytes, PNG's `IEND` within the last 64, GIF's
// `0x3B` trailer within the last 64. WebP declares its own length instead, so
// its RIFF field must equal the actual length minus eight. The extension is
// never compared with the format: a `.jpg` that holds a PNG is odd, not broken.

/** The formats the Wallpaper-file extension list accepts, by their head bytes. */
type ImageFormat = 'jpeg' | 'png' | 'gif' | 'webp'

const JPEG_HEAD = [0xff, 0xd8, 0xff] as const
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47] as const
const GIF_HEAD = [0x47, 0x49, 0x46, 0x38] as const
const RIFF_HEAD = [0x52, 0x49, 0x46, 0x46] as const
const WEBP_MARK = [0x57, 0x45, 0x42, 0x50] as const

/** JPEG's end-of-image marker, `FF D9`. */
const JPEG_END = [0xff, 0xd9] as const
/** PNG's final chunk type, `IEND`. */
const PNG_END = [0x49, 0x45, 0x4e, 0x44] as const
/** GIF's trailer byte. */
const GIF_END = [0x3b] as const

/**
 * How far the format's end marker may sit from the end of the bytes. The windows
 * are the tolerance a valid file carrying trailing bytes gets; they are also the
 * false-reject risk, written down in `docs/notes/bounded-downloads.md`.
 */
const JPEG_TAIL_WINDOW = 512
const PNG_TAIL_WINDOW = 64
const GIF_TAIL_WINDOW = 64

/** The check's answer: accepted, or refused with the reason the report carries. */
export type ImageCheck = { ok: true } | { ok: false; reason: string }

/**
 * Whether `bytes` is one of the four image formats and ends the way that format
 * requires. The answer is the promise the write rests on: the bytes are an image
 * and were not cut short, within each format's tolerance.
 */
export function checkImageBytes(bytes: Uint8Array): ImageCheck {
  return checkEdges(bytes, bytes, bytes.length)
}
function checkEdges(head: Uint8Array, tail: Uint8Array, size: number): ImageCheck {
  const format = formatOf(head)
  if (format === null) {
    return { ok: false, reason: 'the head names no image format (JPEG, PNG, GIF or WebP)' }
  }

  const refusal = tailRefusalOf(tail, format, head, size)
  if (refusal === null) return { ok: true }
  return { ok: false, reason: refusal }
}

/** The format the head names, or `null` when it names none of the four. */
function formatOf(bytes: Uint8Array): ImageFormat | null {
  if (startsWith(bytes, JPEG_HEAD)) return 'jpeg'
  if (startsWith(bytes, PNG_HEAD)) return 'png'
  if (startsWith(bytes, GIF_HEAD)) return 'gif'
  // WebP is the one head that is not a prefix: `RIFF`, a length, then `WEBP`.
  if (
    bytes.length >= 12 &&
    startsWith(bytes, RIFF_HEAD) &&
    startsWith(bytes.subarray(8), WEBP_MARK)
  ) {
    return 'webp'
  }
  return null
}

/**
 * Why the bytes do not end the way `format` requires, or `null` when they do.
 * One message per rule, naming the marker and the window the operator can check
 * by hand.
 */
function tailRefusalOf(
  bytes: Uint8Array,
  format: ImageFormat,
  head: Uint8Array,
  size: number,
): string | null {
  switch (format) {
    case 'jpeg':
      return indexOfBytes(bytes, JPEG_END, bytes.length - JPEG_TAIL_WINDOW) === -1
        ? `the JPEG has no end-of-image marker within its last ${JPEG_TAIL_WINDOW} bytes`
        : null
    case 'png':
      return indexOfBytes(bytes, PNG_END, bytes.length - PNG_TAIL_WINDOW) === -1
        ? `the PNG has no IEND chunk within its last ${PNG_TAIL_WINDOW} bytes`
        : null
    case 'gif':
      return indexOfBytes(bytes, GIF_END, bytes.length - GIF_TAIL_WINDOW) === -1
        ? `the GIF has no 0x3B trailer within its last ${GIF_TAIL_WINDOW} bytes`
        : null
    case 'webp':
      // The RIFF length counts everything after its eight-byte header, so the
      // file's own length must be eight more than the declared value.
      return declaredLengthOf(head) === size - 8
        ? null
        : "the WebP's RIFF length does not match its actual length"
    default: {
      // Unreachable: `format` is an exhaustive union. The assignment fails to
      // compile if a format is added without a tail rule.
      const unhandled: never = format
      return unhandled
    }
  }
}

/** The little-endian 32-bit length in a WebP's RIFF header. */
function declaredLengthOf(bytes: Uint8Array): number {
  return (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0
}

/** Whether `bytes` begins with exactly `head`. */
function startsWith(bytes: Uint8Array, head: readonly number[]): boolean {
  if (bytes.length < head.length) return false
  return head.every((byte, index) => bytes[index] === byte)
}

/**
 * The first index at or after `from` where `needle` appears, or `-1`. A manual
 * search rather than a library's: the window is a bounded slice of a buffer
 * already in memory, and this keeps the check free of both a dependency and a
 * decode.
 */
function indexOfBytes(bytes: Uint8Array, needle: readonly number[], from: number): number {
  const start = Math.max(0, from)
  outer: for (let i = start; i <= bytes.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (bytes[i + j] !== needle[j]) continue outer
    }
    return i
  }
  return -1
}

// Copy the windows so a short view cannot retain an entire network buffer.
export class ImageWindow {
  private head = new Uint8Array(12)
  private tail = new Uint8Array(JPEG_TAIL_WINDOW)
  private size = 0
  add(chunk: Uint8Array): void {
    if (this.size < 12) this.head.set(chunk.subarray(0, 12 - this.size), this.size)
    const end = chunk.subarray(-JPEG_TAIL_WINDOW)
    this.tail.copyWithin(0, end.length)
    this.tail.set(end, JPEG_TAIL_WINDOW - end.length)
    this.size += chunk.length
  }
  check(): ImageCheck {
    return checkEdges(
      this.head.subarray(0, this.size),
      this.tail.subarray(Math.max(0, JPEG_TAIL_WINDOW - this.size)),
      this.size,
    )
  }
}
