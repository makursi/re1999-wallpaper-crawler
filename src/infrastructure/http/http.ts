// ── The HTTP client's construction ────────────────────────────────
//
// The one place the program chooses its HTTP client. undici's `fetch` is it, and
// the composition root calls this construction once and hands the result to both
// callers: the Gallery list request (`src/core/source/re1999/gallery-client.ts`)
// and Download's batches. `src/core/` imports no HTTP library, so importing a
// rule module never opens a socket and never chooses an implementation (#159).
//
// What a client is *for* stays with the caller: Download decides the headers and
// the transient retry, the Gallery client decides the body and the timeout. This
// module only says which implementation answers.

import { fetch } from 'undici'

/**
 * The program's HTTP client type: undici's `fetch`, exactly as the library
 * declares it. Each caller takes the smallest structural shape of it that it
 * uses — the Gallery client's `GalleryFetch`, Download's `DownloadFetch` — so
 * this module is the only place the implementation is named, and no caller has
 * to cast or import undici.
 */
export type HttpClient = typeof fetch

/** Build the program's HTTP client: undici's `fetch`, unmodified. */
export function createHttpClient(): HttpClient {
  return fetch
}
