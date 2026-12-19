# Archive recovery

For a digest mismatch or a damaged image, follow the [recovery steps](../../../../README.md#常见问题).
Preserve the original and its sidecar together. Only a listed file can be
downloaded again from today's list. Missing digests on legacy files are
expected. Never generate a trusted baseline from unknown bytes.

## Historical attribution

Use the following procedure only for exact names confirmed by the owner.
Back up the state first. Attribution records provenance and cannot verify bytes.
Use the configured images directory when it differs from the default.

The Gallery state's `names` history begins with #186. A file the site retired
before it has no recorded listing, so it stays in the unknown bucket until the
owner asserts it — that is the honest reading, not a bug. If you know specific
files on disk were official, make this one-time edit:

1. **Wait for the Run to finish.** The state is written at the end of a Run; a
   Run still in flight would overwrite your edit with its own write.
2. **Edit `data/images/.gallery-state.json` by hand.** Append the exact file
   names, as they appear on disk, to its `asserted` array:
   `"asserted": ["978.竖版-2560x1440_....jpg", "979.横版-1125x2436_....jpg"]`.
   The field is optional — a state without it reads as having none — and the
   file must stay valid JSON. Do not derive an entry id from a file name's
   leading number: most names do not begin with their entry's id (625 of 1001
   measured), and ids are not what the Mirror compares. Do not use an ignore
   list instead: `asserted` classifies, it does not hide — an asserted file is
   still counted and still classified as retired.
3. **Start the next Run.** It counts every asserted name in
   `gallery.everListed`. An asserted name today's list does not name is
   classified as retired: on disk it appears in `gallery.mirror.retiredOnDisk`
   (still part of `extraOnDisk`), and missing from disk it appears in
   `gallery.mirror.retiredMissingFromDisk`. An asserted name is never in the
   unknown remainder, and the file is not moved, renamed or deleted. Every Run
   preserves `asserted` unchanged — same names, same order, not merged into
   `names`, sorted or pruned — so the edit is needed once.
