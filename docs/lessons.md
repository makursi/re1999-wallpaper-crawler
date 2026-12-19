# Pipeline lessons

## List and history

- The Gallery endpoint is undocumented. A capped response can look like a
  mass retirement. [Check the count](../src/core/source/re1999/gallery-schema.ts)
  before merging state. If it diverges, investigate pagination, collection
  changes and response shape before adjusting the request.
- File prefixes do not reliably encode entry IDs. Use Gallery IDs for new
  entries and exact names for the archive. Preserve both names if an entry is
  uploaded again. Equal bytes alone do not settle which historical name to keep.
- History grows by union. Preserve owner assertions independently and keep
  unknown files visible. A retired file may be the last available copy.

## Downloads

- A slow response must not hold up a whole batch. A worker takes the next
  asset as soon as it finishes, but outcomes stay in input order. See
  [download cases](../tests/src/core/download/download.test.ts).
- Spend one deadline per attempt. Subtract header time from the length-based
  budget. Each transient failure gets one retry. Only 403 changes headers.
  Storage failures and rejected images cannot be fixed by an immediate retry.
- A 200 response can contain an error page. Validate before publishing.
  JPEG, PNG and GIF use bounded end-marker windows, so valid trailing metadata
  may trigger a rejection. WebP uses the RIFF size. Check the actual bytes
  before widening a window.
- Stage in the destination directory for same-volume rename. Keep temporary
  names dot-prefixed and ending in `.part` so they stay out of both archive
  counts and size totals. A process kill can strand temporary files.
- The digest and image have separate renames. The digest goes first. A crash
  can leave an orphan reference or a mismatch. Preserve both for diagnosis.
  A sidecar is a local comparison point, not independent source authentication.

## Run ownership and diagnostics

- A claim scopes one resolved data directory. Concurrent writers could mix
  log identities and overwrite Gallery state even with atomic file replacement.
  The OS releases the claim on exit. Windows uses a named pipe and Linux an
  abstract socket. A new OS needs a crash-safe claim before support is added.
- Keep [log ordering and durability](agents/branch-reference.md) and
  [old report compatibility](../CONTEXT.md#gotchas) when changing reporting.
- A stub server can bind successfully to a port rejected by fetch. If a local
  test fails with `bad port`, inspect the assigned port before changing retries.

## Earlier records

The [iteration history](https://github.com/makursi/re1999-wallpaper-crawler/blob/1c3492bdb018264c576b40d59b5ffc30655d79e0/HISTORY.md) and
[design discussions](https://github.com/makursi/re1999-wallpaper-crawler/tree/1c3492bdb018264c576b40d59b5ffc30655d79e0/docs/notes)
are pinned to the last revision before consolidation. References to those
paths in dated ADRs resolve there. For Windows CI coverage, platform support
or content deduplication, check [open issues](https://github.com/makursi/re1999-wallpaper-crawler/issues) before
starting a new proposal.
