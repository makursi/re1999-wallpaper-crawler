# The Mirror as an archive

## The question

The Mirror is a promise: a local copy of the Gallery. The one comparison the
program makes asks whether that copy matches the Gallery *today*, and it has
two words for the answer: a Wallpaper the list names and the disk lacks, and a
file on disk the list does not name. The second word is wrong for a real and
recurring case. The site delists entries; their files stay on disk, complete
and valid, and every Run groups them with whatever else happens to be in the
directory. Between the Runs of 2026-10-07 and 2026-10-18 the list went from
1001 to 1010 entries while twelve were added: three entries, ids 978–980, were
removed. Their files are still on disk and every Run since reports `extra: 3`.
The same conflation hides a worse failure: a genuinely foreign file — a stray
copy, a corrupt download from before the write-time image check — is
indistinguishable from official art, so the count that should raise an alarm
never does. The Gallery state records the ids it has seen but not the file
names; the file name is what the Mirror compares and what a delisted entry
leaves behind, so "was this file ever official?" has no answer in the
program's own records. The first Run against the real site since #183
(2026-12-15T06-16-13) found the three files and the owner established they are
official Wallpapers the site has since delisted. #185 asked how the Mirror can
be the archive the owner already treats it as rather than a snapshot of
today's list.

## Settled

- **The Mirror is an archive.** Its contract is "the Wallpaper files of every
  entry the site has listed", and a Run's job is to keep that archive complete:
  download what today's list names and the disk lacks, never remove what
  today's list no longer names. Today's list is the source of what exists
  *now*; the Gallery state is the source of what has ever existed. Nothing
  moves, is renamed or is deleted because of a classification, and a retired
  entry that later disappears from disk is reported, because an official
  Wallpaper that was kept and is now gone is exactly the event the owner asked
  to be told about (ADR 0027).
- **The state remembers names, and the owner may assert.** The Gallery state
  gains two fields beside `ids`. `names` is every official file name the
  program has seen in a list, deduplicated and sorted, growing only by union
  and never pruned. `asserted` is the names the owner states were official
  before `names` existed: written once by a documented edit of the
  human-readable state file and preserved, unchanged, by every Run. It is an
  assertion, not an ignore list: an asserted file is still counted and still
  classified, as retired. Both fields are optional in the reader — absent
  reads as empty — so the current state file loads unchanged and no version
  bump is needed. The state stays one JSON file written through the atomic
  write it already uses. Names are file names, not ids: the Mirror compares
  names, and a file name cannot be derived from an id (625 of 1001 measured
  names do not begin with their entry's id).
- **The five buckets come from one computation.** Today's official names, the
  state's name history and the owner's assertion, plus the Mirror's complete
  files, are partitioned by `classifyMirror` in
  `src/core/gallery/gallery-state.ts` (#186):
  - **listed present** — named by today's list and complete on disk;
  - **listed missing** — named by today's list and not complete on disk;
  - **retired present** — named by an earlier list (or an assertion), not
    named today, complete on disk;
  - **retired absent** — named by an earlier list (or an assertion), not
    named today, not complete on disk;
  - **unknown** — complete on disk, never named by any list the program has,
    and not asserted.

  The ledger is the test's subject, not a comment:

  ```
  disk files    = listed present + retired present + unknown
  today's list  = listed present + listed missing
  ever listed   = listed present + listed missing + retired present + retired absent
  extra on disk = retired present + unknown          (the old extra definition)
  ```

  `ever listed` counts distinct file names the program has seen listed; an
  entry re-uploaded under a new name is a second listing. Missing and extra
  keep their old definitions exactly: `missingFromDisk` is the listed-missing
  group and `extraOnDisk` is the retired-present plus unknown groups.
- **The report is additive.** Three new keys, each optional to the reader, and
  no existing key changes meaning (#186): `gallery.everListed`, the count in
  the ledger; `gallery.mirror.retiredOnDisk`, the retired-present group
  `{count, files}`, a subset of `extraOnDisk`; and
  `gallery.mirror.retiredMissingFromDisk`, the retired-absent group. The
  unknown group is deliberately not a fourth key: it is `extraOnDisk` minus
  `retiredOnDisk`, so "what is this file?" is one subtraction rather than a
  new reading to audit. `defects.mirrorGap` stays `{missing, extra}` and no
  defect class is added. `everListed` is `null` when the Gallery list was
  unavailable, because "not checked" is never zero; the reader ties that
  `null` to the Mirror gap's and accepts a log written before the keys
  (absent means not recorded), so an old log still produces the verdict it
  always produced.
- **The verdict starts distinguishing retired art from unknown files.** A Run
  is `defect` when the list names a Wallpaper the disk lacks (unchanged), and
  `clean` when every file in `extraOnDisk` is also in `retiredOnDisk`: retired
  art on disk is not a gap in the archive. It stays `explained` when any extra
  is not retired, because an unknown file is the one reading that asks for a
  human. An old log with no `retiredOnDisk` cannot satisfy the clean
  condition, so it keeps the verdict it had. The verdict itself is #187's;
  #186 leaves every extra explained while landing the state, buckets and
  keys.
- **The one-time bridge for files older than the history.** Names begin with
  #186, so a file retired before it cannot be proved official by the program.
  The three files that prompted this work are exactly that case. The program
  does not guess: deriving an id from a file name's leading number is the
  heuristic this repository has already rejected, and reusing it here would
  make one class of file silent. The bridge is the owner's assertion — one
  documented edit of `asserted` naming those files, after which the archive
  treats them as retired. Without the assertion they remain unknown, which is
  honest, and the runbook says so. The assertion field landed in #188; this
  note and ADR 0027 settle its shape (a name list beside the observations,
  still counted and classified, never a hiding place).
- **Records.** ADR 0027 records the archive contract; the glossary's `Mirror`,
  `Retired entry`, `Unknown file`, `Ever listed`, `Mirror gap` and
  `Gallery state` carry the vocabulary; the runbook reads the new keys; the
  slice is #186 (state names, five buckets, report keys), #187 (verdict) and
  #188 (the owner assertion and the runbook's one-time edit).

## Open

- **Content-hash deduplication.** An entry re-uploaded under a new name keeps
  both files: the new name is listed and the old name is retired. The archive
  keeps both. Deduplicating by content needs its own content index (the
  trailing hex in a file name is the site's upload identifier, not a digest)
  and an owner who wants it; the fallback is to accept both files.
- **Reading a retired file's bytes.** Presence is still "complete and
  non-empty" — the final name exists and the file has at least one byte.
  Validating files already on disk is the open half of
  `docs/notes/bounded-downloads.md`: it would require a per-file read, and the
  fallback is the current presence rule (#172).
- **The three files older than the history.** Until the owner writes them
  into `asserted`, they are unknown to the program and are reported as unknown.
  The state now carries the field and the runbook documents the one-time edit;
  what settles it is that edit, and the fallback is to stay honest about what
  the program has not been told rather than infer it from a file name.

## Rejected

- **A database or any second persistence mechanism.** The state is one
  human-readable JSON file read and written through the atomic write; the
  runbook's "read the state file first when the report is missing" step still
  works. A database would add a migration, a second thing to back up and a
  second failure mode to a file that already carries the archive's history.
- **Deleting, moving or renaming retired files.** The owner's images never
  move, rename or disappear because of a classification: no retired
  subfolder, no renamed file, no cleanup. The archive lives in the report and
  the state, not in the directory layout; a classification that changes the
  directory could cost the owner a file, and the program never deletes.
- **Deriving an entry's id from a file name.** The leading-number heuristic
  was rejected before this spec (625 of 1001 measured names do not begin with
  their entry's id; ids 6–20 have no title). Reusing it to decide whether a
  file is official would make one class of file silent; the answer is an
  observed name history plus the owner's assertion, never a guess.
- **A hand-maintained ignore list.** A list that hides files from the report
  is a different thing from the owner's `asserted` names: the assertion is
  still counted, still classified and still visible as a retired entry. A
  hiding list would make an unknown file invisible instead of asking for a
  decision.
- **Narrowing `extraOnDisk` to mean only unknown files, or adding an
  `unknown` key.** Narrowing would make one word mean two things across the
  log history and break comparability with every old log; an `unknown` key
  would add a fourth reading that is pure subtraction. The subset key
  `retiredOnDisk` carries the same information without a migration or a
  reading trap.
- **Pruning the names history.** `names` is a record, not a cache: it is how
  a file is recognised as official after the list drops it. Trimming it for
  old names would return retired art to the unknown bucket, which is the
  failure this decision exists to remove.
- **A new defect class for retired entries.** A retired entry on disk is
  routine and clean; a retired entry missing from disk is reported by
  `retiredMissingFromDisk`, not by a new defect vocabulary. The existing
  defect classes keep their meaning, and `defects.mirrorGap` stays
  `{missing, extra}`.
