// ── The HTTP client's construction ────────────────────────────────
//
// The one place the program chooses its HTTP client. undici's `fetch` is it,
// and the shape it must satisfy is Download's: Download takes its client as an
// injected input (`DownloadFetch`), so the rule module imports no HTTP library
// and importing it never opens a socket. The composition root is what calls this
// construction and hands the result down (#159).
//
// What a client is *for* stays with the caller: Download decides the headers and
// the 403 retry. This module only says which implementation answers.

import { fetch } from 'undici'

/** Build the program's HTTP client: undici's `fetch`, unmodified. */
export function createHttpClient() {
  return fetch
}
