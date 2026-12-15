# Atomic writes

## The question

The owner's Mirror is a promise: 1095 Wallpaper files, 2.2 GB, a local copy of
the Gallery. The promise holds only while every write finishes. The bytes of a
download went straight onto the Wallpaper's final name, so a write cut short — a
full disk, a killed process, a shutdown mid-batch — left a short file under a
real Wallpaper's name, and every reader trusted the name: the content-hash skip
stepped over it forever, the Mirror gap counted it as present, and the report's
`emptyFiles` defect only caught a zero-byte write in the same Run. Three readers
answered one question three ways. The other two non-log writes had the same
shape and different damage: a half-written Gallery state reads as "no usable
record yet", so the Run calls itself a first Run and loses the
new-since-the-last-Run baseline; a half-written layout marker reads as invalid,
and the program refuses to start until the owner repairs a nine-byte file by
hand. #165 asked how a file carrying a Wallpaper's name can imply a completed
write.

## Settled

- **One mechanism for the program's non-log writes.** A payload is written to a
  hidden temporary file in the destination's own directory, then renamed onto
  the final name. The rename is same-volume by construction, because the
  temporary file is a sibling. The final name is created by the rename and by
  nothing else, so a failure before it leaves what the final name held exactly as
  it was — nothing, or an older file. The module is
  `src/infrastructure/storage/atomic-write.ts` (#170). The Gallery state file and
  the layout marker are its first consumers (#170); Download is its third,
  receiving it as an injected function beside the HTTP client (#171).
- **The temporary name is load-bearing.** It is `.` + the final name + `.` + a
  unique token (a random UUID) + `.part`, for example
  `.1012.jpg.3f9c-….part`. The leading dot keeps it out of the Mirror's file
  list, which already ignores dot-prefixed entries. The `.part` suffix keeps it
  out of the Wallpaper-file test and therefore out of the Mirror's total size,
  because that test keys on the extension. The unique token keeps a new write
  from colliding with a leftover `.part` an interrupted Run left behind: the
  program never deletes leftovers, and a fixed name would let the next write
  reuse one and rename a half-file into place. Concurrent Runs are not the
  remaining reason — since #182 a second Run on one data directory is refused
  before it writes anything (`docs/notes/concurrent-runs.md`). Change any of the
  three and an interrupted Run reports a false Mirror gap, a false Mirror size,
  or a corrupted file.
- **A failed write commits nothing, and a leftover temporary file is left in
  place.** The program never deletes; the half-written temporary file is the
  owner's to remove. The name's three properties make it invisible to the
  Mirror's arithmetic by construction, so an interrupted Run cannot make the
  Mirror gap or the Mirror size wrong.
- **No fsync.** The defect is a write that does not finish inside the process — a
  killed process, a full disk, a throwing write. A synchronous write and a rename
  cover those. Power loss is a different failure mode, and one flush per file
  over a thousand files would buy a failure this defect does not include; this
  repository already deferred it once on the same reasoning (ADR 0007's rejected
  `fsync: true`).
- **"On disk" gets one meaning** (#172). A Wallpaper counts as present when the
  Mirror holds its name *and* the file is non-empty. One predicate owns it —
  `isPresentWallpaperFile` in `src/core/wallpaper-url.ts`, next to the
  Wallpaper-file name test — and the content-hash skip, the Mirror gap and the
  check command's file probe call it. The Mirror gap's snapshot carries each
  entry's name and byte count, so the rule module decides presence while the use
  case only reads a directory and its entries' sizes. An empty file is
  therefore re-downloaded on the next Run instead of being stepped over.
  Consequence, deliberate: a 0-byte file the Gallery list does not name is no
  longer an `extraOnDisk` defect — it is not a Wallpaper, and a defect line about
  it would be noise. An empty body from the server no longer reaches this
  mechanism: since #181 the download's write-time check refuses it as
  `not-an-image` before the atomic write is called. The existing `emptyFiles`
  defect and its metric pair remain for a log written before that check (and for
  a mechanism that completes a write with no bytes).
- **The report's shape does not change.** No new key and no new defect class for
  a repair. The repaired entry appears as an `ok` outcome where it used to be
  `skipped`, and the Run logs one console warning naming the repaired files — a
  Run-log record with no `type`, so it is in the audit trail and outside the
  `run_report` contract. The warning is the download batch's, emitted once per
  Run after its last batch, and it names every file the batch filled. By the time
  the report is built, the Mirror is clean again; a repair is not a defect of the
  Run that performs it.
- **The layer clause is true by construction** (#171). After the write moved out
  of Download, no module in the rules layer writes a file, and the layered ADR's
  clause stopped being aspirational. The layer import test cannot see this — a
  `node:` built-in is outside its graph — so the note and the ADR's prose carry
  it, and the reviewer is told so.
- **Records and no ADR.** This note, the glossary's `Partial file` (#170) and a
  `HISTORY.md` entry carry the reasoning. No ADR: the change is cheap to reverse,
  and this repository's ADR bar exempts exactly this case.

## Open

- **Image magic-byte validation of a file already on disk.** A non-empty but
  truncated file is still a complete file to this mechanism, and a file an older
  version wrote and cut short is still trusted, because nothing can tell it from
  a small image without reading the bytes. A new download's bytes are now
  checked before this mechanism is called (`src/core/download/image-check.ts`,
  #181): the head must name JPEG, PNG, GIF or WebP and the tail must prove the
  body was not cut short. What stays open is the file already on disk — the
  per-file read a check of the Mirror would need, which belongs with presence
  (`docs/notes/bounded-downloads.md`, Open).
- **Repair visibility.** The report deliberately has no key for a repair, so the
  untracked warning line is the only record that the Run fixed something. Whether
  one warning line is enough for an owner to learn their Mirror was wrong —
  rather than have it fixed behind their back — is a reading question for the
  first real repair Run; the report's shape cannot assert it.

## Rejected

- **A fixed-name copy plus an atomic write (temp + rename).** `HISTORY.md`
  records this as rejected on 2026-10-20 / #51, when the subject was the
  Discovery script's build artefact: the Run was serialised, a
  write-only-when-content-differs check had squeezed the window to microseconds,
  and a rename would stir back temporary files the change had just removed. None
  of those three is true for a 2 GB Mirror written concurrently in batches. The
  window there is a whole download rather than microseconds; the failure mode is
  a killed process or a full disk, not a second writer of one 9.8 KB file; and
  the temporary file this change leaves is invisible to the Mirror's arithmetic
  instead of cluttering the Run. The old rejection stands for the artefact it was
  about; this note re-opens the decision on the Mirror's terms rather than
  forgetting it.
- **A fixed temporary name.** Two concurrent Runs would write the same temporary
  file and could rename each other's half-file into place — exactly the
  corruption this change removes. The unique token costs nothing and is the
  property that makes writes safe. Since #182 concurrent Runs are refused
  (`docs/notes/concurrent-runs.md`); the token still earns its place by keeping a
  new write away from a leftover from an interrupted Run.
- **`fsync`, and power-loss durability.** Rejected for now, for the reason in
  Settled: the defect is an in-process write that does not finish, and a flush per
  file over a thousand files is the wrong price for a failure mode this defect
  does not include. Revisit only if "survives a power cut" becomes a requirement.
- **Deleting, sweeping, retrying or otherwise tidying leftover temporary files.**
  Rejected: the program never deletes the owner's data, and a sweep would need
  its own rule for when a partial file is old enough to abandon. A leftover is
  invisible to the Mirror's arithmetic by construction, so leaving it costs the
  owner nothing until they choose to remove it.
- **Writing the final name directly and validating afterwards.** Rejected: no
  check run after the write can undo the half file a killed process leaves, and
  the final name would still exist when it should not.
- **Writing to the system temporary directory and renaming.** Rejected: the
  rename would cross volumes and fail with `EXDEV`, and a copy fallback is the
  non-atomic write again. A sibling keeps the rename same-volume by construction.
