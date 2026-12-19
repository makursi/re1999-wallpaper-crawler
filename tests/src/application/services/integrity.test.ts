import { mkdtemp, writeFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { inspectArchive } from '../../../../src/application/services/integrity.service.js'
import { archive } from '../../../../src/infrastructure/storage/archive.js'

it('checks split signatures, mutation, truncation, legacy files and missing originals', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'integrity-'))
  try {
    const file = join(dir, 'a.jpg')
    const bytes = Uint8Array.of(255, 216, 255, 10, 255, 217)
    const stage = await archive.open(file)
    for (const byte of bytes) await stage.append(Uint8Array.of(byte))
    await stage.commit()
    await stage.discard()
    await writeFile(join(dir, 'old.jpg'), bytes)
    expect(await inspectArchive(dir)).toEqual({ verified: 1, unverified: ['old.jpg'], failed: [] })
    bytes[3] = 11
    await writeFile(file, bytes)
    expect((await inspectArchive(dir)).failed[0].reason).toContain('SHA-256')
    await writeFile(file, bytes.subarray(0, 4))
    expect((await inspectArchive(dir)).failed[0].reason).toContain('marker')
    await rm(file)
    expect((await inspectArchive(dir)).failed[0].reason).toBe('missing file')
    const interrupted = await archive.open(file)
    await interrupted.append(bytes)
    await interrupted.discard()
    expect((await readdir(dir)).some(name => name.endsWith('.part'))).toBe(false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
