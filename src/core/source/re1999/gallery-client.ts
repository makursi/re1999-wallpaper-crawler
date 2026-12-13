// ── The Gallery list request: one POST, one error for every failure ──
//
// The site's list endpoint is its own inventory of Wallpapers, answered without
// a session (docs/adr/0006). This module owns the request — the endpoint it is
// sent to, the body and its page size, the timeout — and normalises every
// failure it can meet into `GallerySourceError`, so a caller has one outcome to
// handle: a list, or the source being unavailable. The payload's shape belongs
// to gallery-schema.ts.
//
// The client is injected: `RunService` hands it the one the composition root
// built (`src/infrastructure/http/`), so this module chooses no implementation
// and reaches for no global. There is no default — a caller with no client cannot
// silently open a socket.

import { GallerySourceError, parseGalleryList } from './gallery-schema.js'
import type { GalleryList } from './gallery-schema.js'

/** The request the Gallery list sends: its method, headers, body and timeout signal. */
export interface GalleryRequest {
  method: string
  headers: Record<string, string>
  body: string
  signal: AbortSignal
}

/** The response fields the Gallery request reads. */
export interface GalleryResponse {
  ok: boolean
  status: number
  json: () => Promise<unknown>
}

/** The HTTP client the Gallery request calls. `undici`'s `fetch` is one. */
export type GalleryFetch = (url: string, request: GalleryRequest) => Promise<GalleryResponse>

export interface GallerySourceOptions {
  endpoint: string
  /** The program's HTTP client, built once by the composition root. */
  fetchImpl: GalleryFetch
  timeoutMs?: number
}

/** One request asks for the whole gallery; the site has never served more. */
const GALLERY_LIST_PAGE_SIZE = 2000

const REQUEST_HEADERS = {
  'content-type': 'application/json',
  'x-requested-with': 'XMLHttpRequest',
}

/**
 * Ask the site for its gallery list. Every failure is a `GallerySourceError`:
 * the caller reports the source as unavailable rather than guessing at the
 * numbers (see docs/adr/0006).
 */
export async function fetchGalleryList({
  endpoint,
  fetchImpl,
  timeoutMs = 30_000,
}: GallerySourceOptions): Promise<GalleryList> {
  let response: GalleryResponse
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: REQUEST_HEADERS,
      body: JSON.stringify({ current: 1, pageSize: GALLERY_LIST_PAGE_SIZE }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    throw new GallerySourceError(`list endpoint unreachable: ${message(error)}`)
  }

  if (!response.ok) {
    throw new GallerySourceError(`list endpoint answered HTTP ${response.status}`)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch (error) {
    throw new GallerySourceError(`list endpoint sent unreadable JSON: ${message(error)}`)
  }

  return parseGalleryList(payload)
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
