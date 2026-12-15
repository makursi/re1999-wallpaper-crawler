# Concurrent Runs on one data directory

## The question

Two `wallpaper run` starts on one data directory used to be allowed, and nothing
refused the second. Four failures follow from the same root: two Runs that start
in the same second write one Run log (its name is a second-resolution
timestamp), so the audit trail is two Runs at once; each Run reads the Gallery
state, adds the ids its own list saw and writes the whole file back, so the
loser's ids and its `runId` are lost; a Run's Mirror gap can call a Wallpaper
missing while the other Run is downloading it; and on a first pair both Runs
report themselves as a first Run. The atomic write removed the torn file and the
two-Runs-one-temporary-file collision, but it cannot remove a whole-file lost
update, a shared log or a Mirror gap computed while the other Run is
mid-download. `docs/notes/web-layer-removal.md` left "two Runs at once have no
program-level refusal" open with the fallback that the owner starts one at a
time — a hope, not a behaviour. #177 asked how to refuse the second start
without bringing back the staleness problem a lock file carries. (#182)

## Settled

- **A second Run on one resolved data directory is refused before it writes
  anything**, with a Chinese refusal naming the data directory and a non-zero
  exit (#182). The refusal is a typed `RunClaimError` in the house style of
  `DataLayoutError` — a code, the resolved data directory in `paths`, and one
  message — printed as itself by `reportFailure`; a script can tell a refusal
  from a finished Run. Two Runs on different data directories still run side by
  side, and `check` takes no claim and keeps working while a Run is in flight.
- **The claim is an OS object, not a file.** One name per resolved data
  directory: a Windows named pipe (`\\.\pipe\...`) or, on Linux only as
  CI/test-platform support, an abstract Unix socket (`\0...`). Binding is
  exclusive — a second bind fails with
  `EADDRINUSE`, which becomes the refusal — and the name is free again the
  moment the holder closes its handle or dies. Nothing is created on disk,
  nothing is deleted, and there is no "is this lock old enough" judgement:
  exactly the shape that made a lock file unacceptable to this repository
  (2026-10-21 / #82 / ADR 0020). The module is
  `src/infrastructure/storage/run-claim.ts`; its test proves exclusivity,
  release on close, and the independence of two data directories in one process.
- **The name hashes the resolved data directory.** A pipe name cannot carry a
  path's separators, so the claim's name is a prefix plus a SHA-256 digest of
  `path.resolve(dataRoot)`. Two spellings of one directory therefore make one
  name and two directories make two names — the scoping decision that lets two
  installations run at once. Nothing asserts the name's exact string.
- **The claim is taken in the composition root, before the layout step and the
  logger.** It is taken after the configuration is read (read-only) and before
  `ensureDataLayout`, which may create the data root and write the version
  marker, and before `createLogger`, which creates the log directory. A refused
  start therefore writes nothing at all. A failed start releases the claim; a
  Run releases it when the Run ends, and the listening handle is also unref'd so
  it can never keep the Node process alive after the Run ends. A crash or kill
  releases it through the OS.
- **Linux's abstract socket is what lets the Ubuntu CI suite exercise the
  promise.** The program's supported platform is Windows, and the named pipe is
  its object; the Linux abstract socket is CI/test-platform support, not a second
  supported platform. The ticket's tests must run, not be skipped, on
  `ubuntu-latest`,
  and a pathname Unix socket was rejected because its path would persist after a
  kill — the same staleness problem in a new shape. An abstract socket has the
  same three properties as the named pipe: no filesystem path, exclusive bind,
  and release with the process. The platform-specific naming stays inside the
  claim module; POSIX platforms other than Linux remain out of scope and the
  module refuses them rather than fall back to a pathname socket.
- **Prior art, named.** ADR 0009's "One Run at a time" rule refused a second
  start request because the pipeline cleared and deleted a persistent browser
  session as its first step; it refused rather than queued. ADR 0025 removed the
  rule with the service that accepted start requests (and with the session that
  ADR 0018 had already removed), reading the remaining exposure as
  `newSinceLastRun`; the shared log, the Mirror gap and the first-Run count
  turned out to share the same cause. The Console's instance record — a port, a
  token and a liveness probe, treated as "start normally" when the probe failed
  — is the ancestor of this decision: it was released when the process died.
  This claim takes that shape and removes the port and the probe; the rejection
  of an exclusive lock file, in the same era, for needing an expiry judgement
  ("a crash leaves a lock"), still stands. (#82, #177, #182)
- **What the atomic write fixed, and what it cannot.** The atomic write
  (`docs/notes/atomic-write.md`) removed the torn file and the two Runs writing
  one temporary file. It cannot remove a whole-file lost update to the Gallery
  state, a shared Run log, or a Mirror gap computed while the other Run is
  mid-download — all symptoms of "two Runs, one directory". This decision
  removes the cause instead of patching the symptoms: no state merge, no
  log-name change, no new report key, no new configuration key.
- **The README names the refusal**; the live prose in `bootstrap.ts`, the
  architecture tree, `CONTEXT.md`, `CONTEXT-MAP.md` and the runbook say how one
  Run claims one data directory. The end-to-end command test holds the first
  Run at the Gallery list and proves the refused second Run leaves exactly the
  first Run's log, a third start proceeds after the first exits, a killed holder
  releases the claim, two data roots run together, and `check` answers while a
  Run is in flight. (#182)

## Open

- **POSIX platforms other than Linux.** macOS and the BSDs have no abstract Unix
  namespace, and a pathname socket would leave a file behind after a crash. The
  claim module refuses those platforms instead of silently falling back. What
  would settle it is a supported macOS/BSD target and a decision for a different
  pathless OS facility (or an explicit accepted cleanup rule); the fallback is
  that the claim is defined on Windows, with the Linux abstract socket for
  CI/test-platform support only, and other POSIX platforms are refused.
- **Claims across machines or network shares.** The claim is one machine's
  kernel object, so two machines sharing a data directory over a network do not
  see each other's claim. This is not a supported deployment today. What would
  settle it is a shared-lock protocol with its own failure model; the fallback
  is that each machine's Run claims only its own namespace.
- **Making the Gallery state safe against a lost update on its own.** Not done,
  and not needed while the claim holds. If concurrent writers are ever wanted,
  the state would need a merging protocol (or a compare-and-swap write) rather
  than the current whole-file write; the fallback is one Run per data directory.
- **A collision-proof Run log name.** Also not done; the same-second collision
  is moot while a second Run is refused. A random suffix would change a name two
  readers and the verdict's log-to-Run identification depend on. If concurrent
  writers return, this decision should be revisited with the state merge; the
  fallback is the current `run-<runId>.jsonl` name.

## Rejected

- **A lock file**, exclusive-open or otherwise. Rejected: a crash leaves the
  file, so the next start needs a staleness judgement — how old is old enough,
  and who deletes it — and the program never deletes under the data directory.
  This was already rejected on 2026-10-21 / #82 / ADR 0020 when the question was
  the Console's instance record; an OS-held name needs no expiry rule and
  satisfies "never delete" by construction.
- **A filesystem Unix-domain socket.** Rejected as the POSIX form: its path
  persists after a kill, which is the lock-file problem again. Linux's abstract
  namespace is the equivalent object without a path; no filesystem fallback is
  kept.
- **Merging the Gallery state.** Rejected: a merge would keep ids but not the
  shared Run log, and not the `runId` the verdict compares against the newest
  report. It patches two of the four symptoms and leaves the audit trail shared.
- **Changing the Run log's name** (for example a random suffix). Rejected: a
  same-second collision is moot once a second Run is refused, and the name is a
  contract two readers share; adding a suffix adds a change for a case that no
  longer happens.
- **Queueing a second Run behind the first.** Rejected on ADR 0009's reasoning
  and the absence of a service that could accept the request: a start is either
  refused with the directory named, or it waits with no answer. The owner waits
  or closes the window that started the first Run, then starts again.
- **Relying on the owner starting one at a time.** Rejected: it is a hope, not a
  behaviour; a script or a forgotten terminal starts the second Run anyway. This
  was the fallback in `docs/notes/web-layer-removal.md`'s Open branch and is
  what this note settles.
- **A program-wide single-instance claim.** Rejected: two installations with
  different data roots must keep running side by side. The claim is scoped to
  the resolved data directory, not to the program or the app root.
- **Deleting a stale claim after a timeout.** Rejected: a staleness rule is the
  thing an OS-held object removes; the kernel releases the name when the holder
  dies, so there is nothing to expire or erase.
