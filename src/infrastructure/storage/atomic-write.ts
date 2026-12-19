import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import { writeFile, rename, rm } from 'node:fs/promises'
import * as path from 'node:path'

// Layout startup uses the synchronous writer. Gallery state and image digests
// use publishText. Both rename within one directory without a power-loss guarantee.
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
