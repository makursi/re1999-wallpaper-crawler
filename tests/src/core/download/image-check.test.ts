// ── The write-time image check, directly (#181) ────────────────────
//
// `download.test.ts` proves the check is wired into the commit; this file is the
// check's own contract. It reads bytes and nothing else: the four heads the
// Wallpaper-file extension list accepts, the tail windows at their exact edges,
// and the WebP RIFF length rule. No download, no filesystem, no image decoder.

import { describe, expect, it } from 'vitest'

import { checkImageBytes } from '../../../../src/core/download/image-check.js'

/** A JPEG as far as the check reads: SOI, APP0, a body and the end-of-image marker. */
function jpeg(trailing = 0): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.from('jpeg-body'),
    Buffer.from([0xff, 0xd9]),
    Buffer.alloc(trailing, 0x20),
  ])
}

/** A PNG as far as the check reads: the signature, a body and the `IEND` chunk. */
function png(trailing = 0): Buffer {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('png-body'),
    Buffer.from('IEND'),
    Buffer.alloc(trailing, 0x20),
  ])
}

/** A GIF as far as the check reads: the header, a body and the `0x3B` trailer. */
function gif(trailing = 0): Buffer {
  return Buffer.concat([
    Buffer.from('GIF89a'),
    Buffer.from('gif-body'),
    Buffer.from([0x3b]),
    Buffer.alloc(trailing, 0x20),
  ])
}

/**
 * A WebP as far as the check reads: `RIFF`, its declared length, `WEBP` and a
 * body. The declared length counts everything after the eight-byte RIFF header,
 * so the default — `WEBP` plus the body — is the file's own length minus eight.
 */
function webp(payloadLength = 8, declaredLength = payloadLength + 4): Buffer {
  const header = Buffer.alloc(12)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(declaredLength, 4)
  header.write('WEBP', 8, 'ascii')
  return Buffer.concat([header, Buffer.alloc(payloadLength, 0x20)])
}

describe('the head table', () => {
  it.each([
    { name: 'JPEG', bytes: jpeg() },
    { name: 'PNG', bytes: png() },
    { name: 'GIF', bytes: gif() },
    { name: 'WebP', bytes: webp() },
  ])('names a $name from its head and accepts a complete body', ({ bytes }) => {
    expect(checkImageBytes(bytes)).toEqual({ ok: true })
  })

  it('refuses bytes whose head names no image format', () => {
    const html = Buffer.from('<!doctype html><html><body>an error page</body></html>')

    const result = checkImageBytes(html)

    expect(result).toMatchObject({
      ok: false,
      reason: expect.stringContaining('head names no image format'),
    })
  })

  it('refuses a RIFF head that is not WEBP at offset 8', () => {
    // The WebP head is the one that is not a prefix: `RIFF`, a length, `WEBP`.
    const wave = Buffer.alloc(20)
    wave.write('RIFF', 0, 'ascii')
    wave.writeUInt32LE(12, 4)
    wave.write('WAVE', 8, 'ascii')

    const result = checkImageBytes(wave)

    expect(result).toMatchObject({
      ok: false,
      reason: expect.stringContaining('head names no image format'),
    })
  })

  it('reads bytes alone: a PNG is accepted with no file name to compare', () => {
    // The function takes no extension parameter, so a `.jpg` that holds a PNG is
    // not a question it can ask; the name is the Wallpaper's identity, not the
    // format's.
    expect(checkImageBytes(png())).toEqual({ ok: true })
  })
})

describe('the tail windows', () => {
  it.each([
    {
      name: 'accepts a JPEG whose end-of-image marker is 510 bytes from the end',
      bytes: jpeg(510),
    },
    { name: 'accepts a PNG whose IEND chunk is 60 bytes from the end', bytes: png(60) },
    { name: 'accepts a GIF whose trailer is 63 bytes from the end', bytes: gif(63) },
  ])('$name', ({ bytes }) => {
    expect(checkImageBytes(bytes)).toEqual({ ok: true })
  })

  it.each([
    {
      name: 'refuses a JPEG whose end-of-image marker is 511 bytes from the end',
      bytes: jpeg(511),
      reason: 'last 512 bytes',
    },
    {
      name: 'refuses a PNG whose IEND chunk is 61 bytes from the end',
      bytes: png(61),
      reason: 'last 64 bytes',
    },
    {
      name: 'refuses a GIF whose trailer is 64 bytes from the end',
      bytes: gif(64),
      reason: 'last 64 bytes',
    },
  ])('$name', ({ bytes, reason }) => {
    expect(checkImageBytes(bytes)).toMatchObject({
      ok: false,
      reason: expect.stringContaining(reason),
    })
  })
})

describe('the WebP RIFF length', () => {
  it('accepts a WebP whose RIFF length equals its actual length minus eight', () => {
    expect(checkImageBytes(webp())).toEqual({ ok: true })
  })

  it('refuses a WebP whose RIFF length is one byte short', () => {
    expect(checkImageBytes(webp(8, 11))).toMatchObject({
      ok: false,
      reason: expect.stringContaining('RIFF length'),
    })
  })

  it('refuses a WebP whose RIFF length is one byte long', () => {
    expect(checkImageBytes(webp(8, 13))).toMatchObject({
      ok: false,
      reason: expect.stringContaining('RIFF length'),
    })
  })

  it('accepts trailing bytes only when the RIFF length counts them', () => {
    // The WebP declares its own length, so bytes after the payload are legal
    // exactly while the declared length includes them.
    expect(checkImageBytes(webp(16, 20))).toEqual({ ok: true })

    expect(checkImageBytes(webp(16, 12))).toMatchObject({ ok: false })
  })
})
