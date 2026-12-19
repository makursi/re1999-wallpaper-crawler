import { randomUUID } from 'node:crypto'
// ── The atomic write: a final name means a completed write ──────────
//
// The one atomic write the storage mechanisms share: the payload goes to a
// hidden temporary file in the destination's own directory, and a same-volume
// rename puts it under the final name. The final name is created by the rename
// and by nothing else, so a write that fails before it leaves whatever the final
// name held exactly as it was — nothing, or an older file. Nothing is ever
// deleted: a half-written temporary file is left for the owner.
//
// The Gallery state file and the layout marker are its first consumers (#170);
// Download is its third, receiving it as an injected function beside the HTTP
// client (#171).
//
// The temporary name is `.` + the final name + `.` + a unique token (a random
// UUID) + `.part`, and all three properties are load-bearing:
//
//   - the leading dot keeps it out of the Mirror's file list, which ignores
//     dot-prefixed entries when it compares the Gallery list to the directory;
//   - the `.part` suffix keeps it out of the Wallpaper-file test (which keys on
//     the extension), and therefore out of the Mirror's total size;
//   - the unique token keeps a new write from colliding with a leftover `.part`
//     an interrupted Run left behind, since the program never deletes leftovers;
//     a concurrent Run is not the reason — since #182 a second Run on one data
//     directory is refused before it writes anything
//     (`docs/notes/concurrent-runs.md`).
//
// No fsync: the failure this covers is a write that does not finish inside the
// process — a killed process, a full disk, a throwing write. Power-loss
// durability is a different failure mode, and this repository already deferred
// it once on the same reasoning (ADR 0007's rejected `fsync: true`).
import * as fs from 'node:fs'
import { writeFile, rename, rm } from 'node:fs/promises'
import * as path from 'node:path'

/** What a write commits: text (the state files) or bytes (a download). */
export type AtomicWritePayload = string | Uint8Array

/**
 * Write `payload` as `file`, atomically.
 *
 * The temporary file is a sibling of the destination, so the rename is
 * same-volume by construction. The destination directory is the caller's to
 * create: this mechanism creates no directory and cleans up nothing.
 */
export function writeFileAtomically(file: string, payload: AtomicWritePayload): void {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.part`)
  fs.writeFileSync(temporary, payload)
  fs.renameSync(temporary, file)
}

export async function publishText(file: string, text: string): Promise<void> {
  const temporary = path.join(path.dirname(file), '.' + randomUUID() + '.part')
  try {
    await writeFile(temporary, text, { flag: 'wx' })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true })
  }
}
