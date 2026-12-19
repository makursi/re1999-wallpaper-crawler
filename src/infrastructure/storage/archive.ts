import { createHash, randomUUID } from 'node:crypto'
import { open, rename, rm, stat } from 'node:fs/promises'
import { join, dirname, basename } from 'node:path'

import { publishText } from './atomic-write.js'

export async function fileSize(file: string): Promise<number | null> {
  try {
    const info = await stat(file)
    return info.isFile() ? info.size : null
  } catch {
    return null
  }
}

async function stage(file: string) {
  const temp = join(dirname(file), '.' + randomUUID() + '.part')
  const digest = join(dirname(file), '.' + basename(file) + '.sha256')
  const handle = await open(temp, 'wx')
  const hash = createHash('sha256')
  return {
    async append(chunk: Uint8Array): Promise<void> {
      await handle.writeFile(chunk)
      hash.update(chunk)
    },
    async commit(): Promise<void> {
      await handle.close()
      // Publish the reference first. A crash between renames leaves a detectable
      // missing or mismatched file, never an unchecked new download.
      await publishText(digest, hash.digest('hex'))
      await rename(temp, file)
    },
    async discard(): Promise<void> {
      await handle.close()
      await rm(temp, { force: true })
    },
  }
}
export const archive = { size: fileSize, open: stage }
