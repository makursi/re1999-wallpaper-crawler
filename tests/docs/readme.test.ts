// ── The product document, and the licence it points at (#121, #150) ─
//
// The program is run from the repository (`pnpm wallpaper run`), so `README.md` is
// the one document a reader acts on: it teaches the two commands, the one
// configuration line, where the data lands, and where to ask. This file used to
// live under `tests/scripts/` and guard a released zip — the release is gone
// (#143–#148), so it follows its document into the document tests and keeps the
// document's own name (#150).
//
// This file pins what a reader acts on, not the prose:
//
//   - the document is UTF-8 without a replacement character;
//   - it names the one configuration line, and the file it goes in;
//   - it teaches `pnpm wallpaper run` and `pnpm wallpaper check`, and `wallpaper`
//     is the script in the manifest a reader runs them through;
//   - it states the Node floor the manifest declares, and pnpm;
//   - it names where the data lives — the images, the logs, the layout marker,
//     and the optional `user.env`;
//   - it links the issue tracker and the steering file;
//   - it states the licence's agreement, and the licence carries the same one;
//   - it teaches no command of the removed Console, build or release, and names
//     no release version.
//
// The style guide (#125) is read as data for the retired vocabulary, so a word
// added there is enforced here without a second edit.

import * as fs from 'node:fs'
import * as path from 'node:path'

import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const README_FILE = path.join(REPO_ROOT, 'README.md')
const LICENCE_FILE = path.join(REPO_ROOT, 'LICENSE')
const PACKAGE_FILE = path.join(REPO_ROOT, 'package.json')
/** The guide is the retired vocabulary's only home; this contract reads it as data. */
const STYLEGUIDE_FILE = path.join(REPO_ROOT, 'docs', 'readme-styleguide.md')

/** The one configuration line the document must teach. */
const BASE_ORIGIN_LINE = 'BASE_ORIGIN=https://re.bluepoch.com'

/** The one command and its two subcommands, as the manifest declares them. */
const COMMANDS_TAUGHT: readonly string[] = ['wallpaper run', 'wallpaper check']

/** The repository's issue tracker, the document's "where to ask" point. */
const ISSUE_TRACKER = 'https://github.com/makursi/re1999-wallpaper-crawler/issues'

/** Where the data lives, as the document must name it. */
const DATA_LOCATIONS: readonly string[] = [
  'data/images',
  'data/logs',
  'data/layout.json',
  'data/user.env',
]

/**
 * Commands and paths of the program that no longer exists: the Console, the
 * build, the archive and the English variant (#143–#148, #150). A document that
 * still teaches one sends a reader to nothing.
 */
const REMOVED: readonly string[] = [
  'npm install',
  'npm start',
  'pnpm build',
  'pnpm package',
  'pnpm webui',
  'README.en.md',
  'docs/screenshots',
  'CHANGELOG',
]

/**
 * The repository's command set belongs to the steering file (#121): the README
 * may point at `AGENTS.md`, but it may not become a second copy of its table.
 */
const NOT_TAUGHT_HERE: readonly string[] = ['pnpm lint', 'pnpm typecheck', 'pnpm test', 'pnpm fmt']

interface ManifestFacts {
  /** The release the document must not name: the manifest's version. */
  version: string
  /** `engines.node` without its `>=`, the floor the document states. */
  nodeFloor: string
  /** The scripts a taught command must resolve to. */
  scripts: ReadonlyMap<string, string>
}

/** One manifest's `scripts` as name → command, rejecting a body that is not a string. */
function readScripts(value: unknown): ReadonlyMap<string, string> {
  if (typeof value !== 'object' || value === null) {
    throw new Error('package.json declares no scripts')
  }
  const scripts = new Map<string, string>()
  for (const [name, body] of Object.entries(value)) {
    if (typeof body !== 'string') {
      throw new Error(`package.json's "${name}" script is not a string`)
    }
    scripts.set(name, body)
  }
  return scripts
}

/** Read the manifest once: the floor, the version and the scripts named above. */
function readManifest(): ManifestFacts {
  const parsed: unknown = JSON.parse(fs.readFileSync(PACKAGE_FILE, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('package.json is not an object')
  }
  const manifest = parsed as {
    version?: unknown
    engines?: { node?: unknown }
    scripts?: unknown
  }
  const { version } = manifest
  if (typeof version !== 'string' || version.trim() === '') {
    throw new Error('package.json declares no version')
  }
  const node = manifest.engines?.node
  if (typeof node !== 'string' || !/^>=\s*\d+\.\d+\.\d+$/.test(node.trim())) {
    throw new Error('the repository package.json declares no >=X.Y.Z engines.node')
  }
  return {
    version: version.trim(),
    nodeFloor: node.trim().replace(/^>=\s*/, ''),
    scripts: readScripts(manifest.scripts),
  }
}

const MANIFEST = readManifest()

/** The lines under one `## ` heading, up to the next one. */
function section(markdown: string, heading: string): string {
  const marker = `## ${heading}`
  const start = markdown.indexOf(marker)
  if (start === -1) throw new Error(`the document has no "${marker}" section`)
  const rest = markdown.slice(start + marker.length)
  const end = rest.indexOf('\n## ')
  return end === -1 ? rest : rest.slice(0, end)
}

/**
 * The retired vocabulary of the style guide, read from its `## Retired
 * vocabulary` rule: the guide is the list's only home, so a word added there is
 * enforced here without a second edit.
 *
 * A token that is all Han script is Chinese; every other token is English,
 * matched as a whole word. `user` is deliberately absent from the guide's list:
 * `data/user.env` is a path the document must keep naming, so retiring it would
 * put the document and its contract in conflict.
 */
function retiredWordsFromGuide(): readonly string[] {
  const rule = section(fs.readFileSync(STYLEGUIDE_FILE, 'utf8'), 'Retired vocabulary')
  const tokens = [...rule.matchAll(/`([^`]+)`/g)]
    .map(match => match[1].trim())
    .filter(token => token !== '')
  // An empty list would pass every document without checking one word, so it
  // fails here instead of silently enforcing nothing.
  if (tokens.length === 0) throw new Error('the style guide retires no words')
  return tokens
}

const RETIRED_WORDS = retiredWordsFromGuide()

/** The document, read once per assertion that needs it. */
function readme(): string {
  return fs.readFileSync(README_FILE, 'utf8')
}

/** One literal token as a whole-word pattern, so `pnpm install` never reads as `npm install`. */
function wholeWord(token: string): RegExp {
  return new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i')
}

describe('the product document', () => {
  it('is UTF-8 without a replacement character', () => {
    // The fatal decoder proves the bytes are UTF-8; the scan proves no earlier
    // edit left the decoder's replacement character behind.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(README_FILE))
    expect(text, 'README.md contains a replacement character').not.toContain('\uFFFD')
  })

  it('names the one configuration line, and the file it goes in', () => {
    const text = readme()
    expect(text, 'README.md does not name the one configuration line').toContain(BASE_ORIGIN_LINE)
    expect(text, 'README.md does not say the line goes in .env').toContain('.env')
  })

  it('teaches the one command and both subcommands, and the manifest declares it', () => {
    // A command the document teaches but the manifest does not declare cannot
    // be run; the reverse is a command the document forgot to teach.
    expect(
      MANIFEST.scripts.get('wallpaper'),
      'package.json declares no "wallpaper" script the README teaches',
    ).toBeTypeOf('string')
    const text = readme()
    for (const command of COMMANDS_TAUGHT) {
      expect(text, `README.md does not teach \`pnpm ${command}\``).toContain(`pnpm ${command}`)
    }
  })

  it('states the Node floor and pnpm as its prerequisites', () => {
    // The floor is read from the manifest, so a bump the document misses fails
    // here instead of sending a reader to a Node the program refuses.
    const text = readme()
    expect(text, `README.md does not state the Node floor ${MANIFEST.nodeFloor}`).toContain(
      MANIFEST.nodeFloor,
    )
    expect(text, 'README.md does not name pnpm').toContain('pnpm')
    expect(text, 'README.md does not name the dependency install').toContain('pnpm install')
  })

  it('names where the data lives', () => {
    const text = readme()
    for (const location of DATA_LOCATIONS) {
      expect(text, `README.md does not name ${location}`).toContain(location)
    }
  })

  it('links the issue tracker and the steering file', () => {
    // "Where to ask" is one of the guide's points: the reader must reach the
    // tracker from the document, and the repository's own rules are one link
    // away rather than a second copy of them here (#121).
    const text = readme()
    expect(text, `README.md does not link ${ISSUE_TRACKER}`).toContain(ISSUE_TRACKER)
    expect(text, 'README.md does not point at AGENTS.md').toContain('AGENTS.md')
  })

  it('uses none of the retired vocabulary', () => {
    // The document names the product and its operations, never a population.
    // English words are matched whole and case-insensitively, so a heading such
    // as "Developers" fails; `data/user.env` survives because `user` is not on
    // the list.
    const text = readme()
    for (const word of RETIRED_WORDS) {
      const pattern = /^\p{Script=Han}+$/u.test(word)
        ? new RegExp(word, 'u')
        : new RegExp(`\\b${word}\\b`, 'iu')
      expect(text, `README.md uses the retired word "${word}"`).not.toMatch(pattern)
    }
  })

  it('teaches no command or path of the program that no longer exists', () => {
    // The Console, the build, the archive and the English variant are deleted
    // (#143–#148). A token that survives here is a reader following a document
    // into files that do not exist.
    const text = readme()
    for (const token of REMOVED) {
      // Whole-word, because `pnpm install` contains the characters of
      // `npm install` and is not the deleted release's install step.
      expect(text, `README.md still teaches "${token}"`).not.toMatch(wholeWord(token))
    }
  })

  it('names no release version', () => {
    // There is no release any more: the program is the checkout, and a version
    // line would describe a package that is not built. The manifest's version is
    // read as data so a bump never has to touch this document.
    expect(readme(), `README.md names the release version ${MANIFEST.version}`).not.toContain(
      MANIFEST.version,
    )
  })

  it('leaves the repository command set to the steering file', () => {
    // One document for the product, one command table in the steering file:
    // the README may point at `AGENTS.md`, but it may not become a second copy.
    const text = readme()
    for (const command of NOT_TAUGHT_HERE) {
      expect(text, `README.md teaches the repository command ${command}`).not.toContain(command)
    }
  })
})

describe('the licence', () => {
  it('is MIT, and package.json declares the same licence', () => {
    const licence = fs.readFileSync(LICENCE_FILE, 'utf8')
    expect(licence).toContain('MIT License')
    // The holder is the maintainer's to choose and may change; what must not
    // change is that a year and a name are actually there. Pinning the name
    // here would make renaming the copyright a test failure.
    expect(licence).toMatch(/Copyright \(c\) \d{4} \S/)

    const parsed: unknown = JSON.parse(fs.readFileSync(PACKAGE_FILE, 'utf8'))
    expect(parsed).toMatchObject({ license: 'MIT' })
  })

  it('states that the wallpapers are the official site’s and that the tool stores or distributes none', () => {
    const licence = fs.readFileSync(LICENCE_FILE, 'utf8')
    expect(licence).toMatch(/wallpapers/i)
    expect(licence).toMatch(/property of/i)
    expect(licence).toMatch(/does not store or\s+distribute/i)

    // The product document states the same agreement in its own language. The
    // assertion is the sentence's meaning, not its prose: the site's owner, the
    // MIT licence the code carries, and the tool storing and distributing none.
    const text = readme()
    expect(text, 'README.md does not name Bluepoch as the wallpapers’ owner').toContain('Bluepoch')
    expect(text, 'README.md does not name the MIT licence').toContain('MIT')
    expect(text, 'README.md does not state that the project stores none').toMatch(/不存储/)
    expect(text, 'README.md does not state that the project distributes none').toMatch(/不分发/)
  })
})
