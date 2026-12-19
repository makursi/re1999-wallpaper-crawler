import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { ImageWindow } from '../../core/download/image-check.js'
import { isWallpaperFile } from '../../core/wallpaper-url.js'

interface IntegrityReport {
  verified: number
  unverified: string[]
  failed: { name: string; reason: string }[]
}

// One file at a time keeps hashing bounded even on a large archive.
export async function inspectArchive(dir: string): Promise<IntegrityReport> {
  const report: IntegrityReport = { verified: 0, unverified: [], failed: [] }
  const entries = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return []
    throw err
  })
  const names = new Set(entries)
  for (const name of entries.toSorted((a, b) => a.localeCompare(b))) {
    if (name.startsWith('.') && name.endsWith('.sha256')) {
      const original = name.slice(1, -7)
      if (isWallpaperFile(original) && !names.has(original))
        report.failed.push({ name: original, reason: 'missing file' })
      continue
    }
    if (name.startsWith('.') || !isWallpaperFile(name)) continue
    try {
      const file = join(dir, name)
      const image = new ImageWindow()
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(file)) {
        image.add(chunk)
        hash.update(chunk)
      }
      const result = image.check()
      if (!result.ok) report.failed.push({ name, reason: result.reason })
      else if (!names.has('.' + name + '.sha256')) report.unverified.push(name)
      else if ((await readFile(join(dir, '.' + name + '.sha256'), 'utf8')) !== hash.digest('hex'))
        report.failed.push({ name, reason: 'SHA-256 mismatch' })
      else report.verified++
    } catch (error) {
      report.failed.push({ name, reason: String(error) })
    }
  }
  return report
}
