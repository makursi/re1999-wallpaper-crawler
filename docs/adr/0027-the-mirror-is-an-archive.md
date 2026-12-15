# The Mirror is an archive, not a snapshot of today's list

Spec #185 asked what the Mirror's promise should mean when the site delists an
entry. The trigger is concrete: the first Run against the real site after #183
(2026-12-15T06-16-13) found three files on disk that today's Gallery list does
not name, and the owner established they are official Wallpapers the site has
since delisted. The program's one comparison called them "extra", beside any
foreign file that happened to be in the directory, and its Gallery state
remembered ids but not names, so it could not tell "was this file ever
official?" This ADR records the settled contract — the Mirror is an archive of
every Wallpaper the site has ever listed, the state records the file names and
may carry the owner's assertion, and the report separates retired art from
unknown files — with the alternatives that lost. #186 lands the name history,
the five-bucket rule and the additive report keys; #187 owns the verdict
change and #188 the owner's assertion field. `docs/notes/gallery-archive.md`
is the decision tree.

## The trigger

The site's list endpoint returns only live entries: every entry has
`status: 1`, every `offlineTime` is in the future, and no entry has a past
`offlineTime`, so a delisted entry simply vanishes. Between the Runs of
2026-10-07 and 2026-10-18 the list went from 1001 to 1010 entries while twelve
were added: ids 978–980 were removed. Their files are still on disk, complete
and valid, and every Run since reports `extra: 3`. The state's id union proved
those ids were listed before they were removed, but the state never recorded
their names. A file name cannot be derived from an id either: 625 of 1001
measured names do not begin with their entry's id, and the id sequence today
skips nine ids, six of which the program has never seen.

The same word hides a worse failure. Because "extra" covers both retired art
and anything else, a genuinely foreign file — a stray copy, a corrupt download
from before the write-time image check — is indistinguishable from official
art. The count that should raise an alarm is the one that never does.

## The decision

### The Mirror is an archive

The Mirror's contract is "the Wallpaper files of every entry the site has
listed". A Run's job is to keep that archive complete: download what today's
list names and the disk lacks, and never remove what today's list no longer
names. The Gallery list is the source of what exists *now*; the Gallery state
is the source of what has ever existed. The owner's images never move, rename
or disappear because of a classification, and a retired entry that later
disappears from disk is reported, because an official Wallpaper that was kept
and is now gone is exactly the event the owner asked to be told about.

### The state remembers names, and the owner may assert

The Gallery state gains two fields beside `ids`:

- `names` — every official file name the program has seen in a list,
  deduplicated and sorted, growing only by union and never pruned.
- `asserted` — names the owner states were official before `names` existed.
  It is written once by a documented edit of the human-readable state file
  and preserved, unchanged, by every Run. It is an assertion, not an ignore
  list: an asserted file is still counted and still classified, as retired.

Both fields are optional in the reader (absent reads as empty), so the current
state file loads unchanged and no version bump is needed. The state stays one
JSON file written through the atomic write it already uses. Names are file
names, not ids, because the Mirror compares names and a file name cannot be
derived from an id.

### One computation, five buckets, one ledger

One computation in the gallery rule partitions today's official names, the
state's historical names (and, once #188 lands, the owner's assertion) and the
Mirror's complete files into five buckets: listed present, listed missing,
retired present, retired absent and unknown. The ledger is what the tests pin:

```
disk files    = listed present + retired present + unknown
today's list  = listed present + listed missing
ever listed   = listed present + listed missing + retired present + retired absent
extra on disk = retired present + unknown          (unchanged meaning)
```

`ever listed` counts distinct file names the program has seen listed; an entry
re-uploaded under a new name is a second listing. `missingFromDisk` and
`extraOnDisk` keep their definitions exactly, so a log written before this
change and one written after it are comparable.

### The report is additive

Three new keys, each optional to the reader, and no existing key changes
meaning: `gallery.everListed`; `gallery.mirror.retiredOnDisk` — the
retired-present group, a subset of `extraOnDisk`; and
`gallery.mirror.retiredMissingFromDisk` — the retired-absent group. The
unknown group is `extraOnDisk`'s remainder after `retiredOnDisk`, deliberately
not a fourth key: it is what `extra` already meant for a file nobody can
account for. `defects.mirrorGap` stays `{missing, extra}` and no defect class
is added. `everListed` is `null` when the Gallery list was unavailable, because
not checked is not zero; the reader accepts a log written before the keys and
still produces the verdict it always produced.

### The verdict: clean when every extra is retired

A Run is `defect` when the list named a Wallpaper the disk lacks (unchanged).
It is `clean` when every file in `extraOnDisk` is also in `retiredOnDisk` —
retired art on disk is not a gap in the archive. It stays `explained` when any
extra is not retired, because an unknown file is the one reading that asks for
a human. An old log that carries no `retiredOnDisk` cannot satisfy the clean
condition, so it keeps the verdict it had. #187 owns this change; #186 leaves
every extra explained while landing the state, the buckets and the keys.

### The one-time bridge for files older than the history

Names begin with #186, so a file retired before it cannot be proved official by
the program. The three files that prompted this work are exactly that case.
The program does not guess: deriving an id from a file name's leading number
is the heuristic this repository has already rejected, and reusing it here
would make one class of file silent. The bridge is the owner's assertion — one
documented edit of `asserted` naming those files, after which the archive
treats them as retired. Without the assertion they remain unknown, which is
honest, and the runbook says so.

## Considered options

- **A database or any second persistence mechanism.** Rejected: the state is
  one human-readable JSON file read and written through the atomic write, and
  the runbook's "read the state file first when the report is missing" step
  depends on that. A database adds a migration, a second thing to back up and
  a second failure mode to a file that already carries the history.
- **Deleting, moving or renaming retired files.** Rejected: the owner asked for
  the images to stay where they are, and the program never deletes. The
  archive lives in the report and the state, not in the directory layout; a
  retired entry that goes missing must stay visible.
- **Deriving an entry's id from a file name.** Rejected: 625 of 1001 measured
  names do not begin with their entry's id, and the repository rejected this
  heuristic before the archive. Reusing it would make one class of file
  silent; the answer is an observed name history plus the owner's assertion.
- **A hand-maintained ignore list.** Rejected: an ignore list hides files,
  while the owner's `asserted` names are still counted, still classified and
  still visible as retired entries. A hiding list would make an unknown file
  invisible instead of asking for a decision.
- **Narrowing `extraOnDisk` to unknown files, or adding an `unknown` key.**
  Rejected: narrowing would make one word mean two things across the log
  history; an `unknown` key would add a reading that is pure subtraction.
  The subset key says the same thing without a migration or a reading trap.
- **Pruning the names history.** Rejected: `names` is a record, not a cache;
  trimming old names would return retired art to the unknown bucket.
- **A new defect class for retired entries.** Rejected: retired art on disk is
  routine and clean; a retired entry missing from disk is reported by
  `retiredMissingFromDisk`. The defect vocabulary keeps its meaning.
- **Changing `newSinceLastRun` or the downloaded set.** Rejected: the id union
  and the new-since-the-last-Run semantics stay as they are, and a Run still
  downloads exactly what today's list names and the disk lacks.

## Consequences

- The Mirror's promise changes from "matches today's list" to "the archive of
  every Wallpaper the site has listed"; `retired` is a routine reading and
  `unknown` is the one that needs a look. The data layout does not change:
  no file moves, no file is deleted and the state file stays
  `<data>/images/.gallery-state.json` with the same version.
- The Gallery state grows with every name a list ever carried and never
  shrinks. That is deliberate: pruning it would recreate the unknown bucket
  this decision removes.
- The report's shape gains three optional keys and keeps
  `missingFromDisk`, `extraOnDisk` and `defects.mirrorGap`; an old Run log
  stays readable and keeps its verdict. The verdict becomes
  clean-when-every-extra-is-retired in #187, and the owner's `asserted` field
  is #188's; both rest on this decision.
- The first three files older than the history remain unknown until the owner
  asserts them. The runbook says so, so nobody reads that reading as a bug.

Related: ADR 0018 (the Gallery list is Discovery), ADR 0019 (the data
directory), ADR 0026 (the layered modular monolith), #185–#188,
`docs/notes/gallery-archive.md`.
