// ── The asset is a value, not a URL string (#158) ──────────────────
//
// `ImageAsset` is the pipeline's unit: the Gallery's own id, the URL and the
// file name travel together, and the three optional fields are declared rather
// than invented. The module is a value type, so its test states the shape the
// type promises; the end-to-end half — an entry whose id differs from its file
// name, and the Mirror skip that keys on the name — is proved where those rules
// live (`discovery.test.ts` and `download.test.ts`).

import { describe, expect, expectTypeOf, it } from 'vitest'

import type { ImageAsset } from '../../../../src/core/assets/image-asset.js'

const CDN = 'https://gamecms-res.sl916.com/official_website_resource/50001/4/PICTURE'

/** What Discovery produces for a listed entry: three fields, no invention. */
const FROM_LIST: ImageAsset = {
  id: 1012,
  url: `${CDN}/20260907/1012.jpg`,
  filename: '1012.jpg',
}

describe('ImageAsset', () => {
  it('carries the Gallery id, the URL and the file name Download writes', () => {
    expectTypeOf<ImageAsset>().toHaveProperty('id')
    expectTypeOf<ImageAsset['id']>().toEqualTypeOf<number>()
    expectTypeOf<ImageAsset>().toHaveProperty('url')
    expectTypeOf<ImageAsset['url']>().toEqualTypeOf<string>()
    expectTypeOf<ImageAsset>().toHaveProperty('filename')
    expectTypeOf<ImageAsset['filename']>().toEqualTypeOf<string>()

    // The id is the Gallery's, not a number recovered from the file name.
    expect(FROM_LIST).toEqual({ id: 1012, url: `${CDN}/20260907/1012.jpg`, filename: '1012.jpg' })
  })

  it('declares category, mimeType and bytes but leaves them absent until a stage answers', () => {
    expectTypeOf<ImageAsset['category']>().toEqualTypeOf<string | undefined>()
    expectTypeOf<ImageAsset['mimeType']>().toEqualTypeOf<string | undefined>()
    expectTypeOf<ImageAsset['bytes']>().toEqualTypeOf<number | undefined>()

    // Declared and absent beats invented: Discovery names no category, MIME type
    // or size, so the value it produces carries none of them.
    expect(Object.keys(FROM_LIST).toSorted()).toEqual(['filename', 'id', 'url'])
  })

  it('has no status field: nothing persists per-asset progress', () => {
    expectTypeOf<ImageAsset>().not.toHaveProperty('status')
    expect(FROM_LIST).not.toHaveProperty('status')
  })
})
