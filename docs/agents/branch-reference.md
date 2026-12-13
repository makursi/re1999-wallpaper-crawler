# Branch reference: the Run log

This file used to carry four lessons that had moved out of `AGENTS.md` and loaded
on every turn. Three of them — the `createRequire` bundling banner, the Windows
line-ending rule, and where the git hooks live — were about packaging, the build
and Console boot, and were deleted when the work they guarded was deleted
(#143–#148). One lesson still applies: the Run log is written synchronously, and
must stay that way. A new lesson that only Run-log work needs belongs here, not
in the always-loaded steering file.

## The Run log is written synchronously, and must stay that way

`src/infrastructure/logging/logger.ts` writes the JSONL Run log through
`pino.destination({ sync: true })` on the main thread, with `pino-pretty` as a
plain stream rather than a second `transport` target. That costs one blocking
write per record and buys the one property the log exists for: a transport puts
the file sink in a worker thread,
and a worker that stops leaves the process logging into a dead channel while
still exiting 0 — which is how Run `2026-09-15T09-36-50` lost its `run_report`
(ADR 0007). The file sink also keeps the **lower level** of the two sinks,
because pino's multistream writes in level order and has no error isolation: the
record has to reach the file before a console stream that throws can eat it
(pino sorts the streams by level in `add()`, so the order of the array in the
source is decoration, not the mechanism — raising the file's level above the
console's is what would invert it). Do not "optimize" this back into a
transport.
