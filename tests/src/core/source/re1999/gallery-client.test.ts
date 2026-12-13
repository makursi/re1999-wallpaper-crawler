import { describe, expect, it, vi } from 'vitest'

import { fetchGalleryList } from '../../../../../src/core/source/re1999/gallery-client.js'
import { GallerySourceError } from '../../../../../src/core/source/re1999/gallery-schema.js'

const payload = {
  code: 200,
  msg: '成功',
  data: {
    total: 2,
    current: 1,
    pageSize: 2000,
    pageData: [
      { id: 1012, title: '1012.竖版-2560x1440', pictureUrl: 'https://cdn/PICTURE/1012.jpg' },
      { id: 1011, title: null, pictureUrl: 'https://cdn/PICTURE/1011.jpg' },
    ],
  },
}

/** A real Response, so the tests exercise the same surface the caller does. */
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('fetchGalleryList', () => {
  const endpoint = 'https://re.bluepoch.com/activity/official/websites/picture/query'

  it('asks for the whole list in one request and returns it parsed', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(payload))
    const list = await fetchGalleryList({ endpoint, fetchImpl })

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(endpoint)
    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe('POST')
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ current: 1, pageSize: 2000 }))
    // The timeout is the client's, and it reaches the request as its signal.
    expect(fetchImpl.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
    expect(list.total).toBe(2)
  })

  it('fails loudly when the endpoint answers with an HTTP error', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({}, 503))
    await expect(fetchGalleryList({ endpoint, fetchImpl })).rejects.toThrow(GallerySourceError)
    await expect(fetchGalleryList({ endpoint, fetchImpl })).rejects.toThrow(/HTTP 503/)
  })

  it('fails loudly when the endpoint cannot be reached', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new Error('getaddrinfo ENOTFOUND')
    })
    await expect(fetchGalleryList({ endpoint, fetchImpl })).rejects.toThrow(GallerySourceError)
    await expect(fetchGalleryList({ endpoint, fetchImpl })).rejects.toThrow(
      /list endpoint unreachable: getaddrinfo ENOTFOUND/,
    )
  })

  it('normalises a non-Error transport failure into GallerySourceError', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw 'socket closed'
    })
    await expect(fetchGalleryList({ endpoint, fetchImpl })).rejects.toThrow(
      /list endpoint unreachable: socket closed/,
    )
  })

  it('normalises a body it cannot read as JSON into GallerySourceError', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('<html>not json</html>'))
    await expect(fetchGalleryList({ endpoint, fetchImpl })).rejects.toThrow(GallerySourceError)
    await expect(fetchGalleryList({ endpoint, fetchImpl })).rejects.toThrow(/unreadable JSON/)
  })
})
