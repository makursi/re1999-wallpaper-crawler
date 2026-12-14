// ── CONTEXT-MAP's paths are navigation, so they must exist ───────────
//
// `CONTEXT-MAP.md` is the domain map every agent and the standards review read.
// A module move that leaves a stale path there is invisible until someone
// follows it; #149 checked every path once by hand, and this test makes that
// check repeatable. It is a navigation guard, not a prose check: whether a
// sentence is still true stays the reviewer's job (CODING_STANDARDS.md › the
// live-prose rule, which names this document).

import * as fs from 'node:fs'
import * as path from 'node:path'

import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const MAP_FILE = path.join(REPO_ROOT, 'CONTEXT-MAP.md')

/** A repository path in an inline code span: `src/...`, `tests/...`, and so on. */
const PATH_SPAN = /`((?:src|tests|docs|scripts)\/[^`\s]*)`/g

/** Every path the map names, in reading order. */
function namedPaths(): string[] {
  const text = fs.readFileSync(MAP_FILE, 'utf8')
  return [...text.matchAll(PATH_SPAN)].map(match => match[1])
}

describe('CONTEXT-MAP.md', () => {
  it('names only repository paths that exist', () => {
    const missing = namedPaths().filter(name => !fs.existsSync(path.join(REPO_ROOT, name)))
    expect(
      missing,
      `CONTEXT-MAP.md names paths that do not exist: ${missing.map(name => `\`${name}\``).join(', ')}. Update the map when a module moves: its paths are the navigation it offers, and a dead one sends the next reader nowhere.`,
    ).toEqual([])
  })

  it('actually names the source tree, so a broken extraction cannot pass vacuously', () => {
    const names = namedPaths()
    expect(names.length).toBeGreaterThan(20)
    expect(names).toContain('src/core/download/download.ts')
  })
})
