// ── The layer boundary is a test, not a paragraph (#162, ADR 0026) ───
//
// `src/` holds four layers — `interfaces/`, `application/`, `core/` and
// `infrastructure/` — and the permitted import edges are one-way. The rule lived
// in prose until this test: a paragraph does not survive a session that never
// read the ADR, so the import graph is read from the source text itself and a
// wrong-direction import fails here.
//
// The graph is the relative `import` / `export ... from` specifiers between
// modules under `src/`; a `node:` built-in or a package specifier is outside it.
// Specifiers carry the repository's `.js` extension while the files are `.ts`,
// so the resolver maps one to the other. A relative specifier that names no file
// fails rather than being skipped: a typo must not be able to hide an edge.
//
// This is a static check, not a behavioural seam. It imports no application
// module, starts no process and reads no data directory; its subject is the
// source text. It is proved by being broken once — a deliberately wrong import
// turns it red — because a check that has only ever been green has not run.
//
// The four rules, numbered so the failure messages and the prose name the same
// clause (ADR 0026, `docs/agents/architecture.md`):
//
//   1. core/ imports neither application/ nor infrastructure/;
//   2. interfaces/ imports application/ only — no core/, no infrastructure/;
//   3. infrastructure/ imports no application/;
//   4. infrastructure/ → core/ is allowed only through the allow-list below,
//      each edge with its reason, so a new one is a decision rather than an
//      accident.

import * as fs from 'node:fs'
import * as path from 'node:path'

import { describe, expect, it } from 'vitest'

/** The source root this test guards: `src/`, mirrored here as `tests/src/`. */
const SOURCE_ROOT = path.resolve(import.meta.dirname, '..', '..', 'src')

/** The four layers, by the first directory segment of a file under `src/`. */
const LAYERS = ['interfaces', 'application', 'core', 'infrastructure'] as const

type Layer = (typeof LAYERS)[number]

/**
 * The exact `infrastructure/` → `core/` edges the rule permits, with the reason
 * each exists. Any other edge of that direction fails, so the list is where a
 * new one is argued for and written down instead of appearing silently.
 */
interface AllowedEdge {
  /** The importing file, `src/`-relative and `/`-separated. */
  readonly from: string
  /** The imported file, `src/`-relative and `/`-separated. */
  readonly to: string
  /** Why the mechanism needs this rule module. */
  readonly reason: string
}

const ALLOWED_INFRASTRUCTURE_TO_CORE: readonly AllowedEdge[] = [
  {
    from: 'infrastructure/config/config-read.ts',
    to: 'core/app-root.ts',
    reason: 'the data-root default the layered read needs',
  },
  {
    from: 'infrastructure/storage/gallery-state-file.ts',
    to: 'core/gallery/gallery-state.ts',
    reason: "the Gallery state's type and version",
  },
]

/** One relative import between two modules under `src/`, both paths `src/`-relative. */
interface ModuleEdge {
  /** The importing file, `src/`-relative and `/`-separated. */
  readonly from: string
  /** The imported file, `src/`-relative and `/`-separated. */
  readonly to: string
  /** The specifier the importing file wrote, for a reader checking the edge. */
  readonly specifier: string
}

/**
 * A module statement that carries a specifier: `import <clause> from '...'` and
 * `export <clause> from '...'`, including `type` and a clause broken over
 * several lines. Anchored at a line's start so an `export function` body cannot
 * be mistaken for one; `import.meta` and a dynamic `import(` never match because
 * both need whitespace after the keyword.
 */
const MODULE_STATEMENT =
  /^[ \t]*(?:import|export)\s+(?:type\s+)?(?:\*\s*(?:as\s+[\w$]+)?|\{[^}]*\}|[A-Za-z_$][\w$]*(?:\s*,\s*(?:\{[^}]*\}|\*\s*as\s+[\w$]+))?)\s+from\s*['"]([^'"]+)['"]/gm

/** A side-effect import — `import '...'` — which has no clause and no `from`. */
const SIDE_EFFECT_IMPORT = /^[ \t]*import\s*['"]([^'"]+)['"]/gm

/** The specifiers one module's text writes, in the order they appear. */
function specifiersIn(text: string): string[] {
  const found: { index: number; specifier: string }[] = []
  for (const match of text.matchAll(MODULE_STATEMENT)) {
    found.push({ index: match.index ?? 0, specifier: match[1] })
  }
  for (const match of text.matchAll(SIDE_EFFECT_IMPORT)) {
    found.push({ index: match.index ?? 0, specifier: match[1] })
  }
  return found.toSorted((a, b) => a.index - b.index).map(item => item.specifier)
}

/** Whether a specifier is a relative one, the only kind the graph contains. */
function isRelative(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../')
}

/** A `src/`-relative path as the failure messages name it. */
function srcPath(file: string): string {
  return `src/${file}`
}

/**
 * The `src/`-relative `.ts` file a relative specifier names, or a failure.
 *
 * The repository writes `.js` in its specifiers while the files are `.ts`, so
 * that one mapping is the convention this resolver owns. Anything it cannot
 * resolve — a specifier with another extension, a path escaping `src/`, a file
 * that is not on disk — throws: a dead edge must fail here rather than vanish.
 */
function resolveSpecifier(
  importer: string,
  specifier: string,
  srcRoot: string = SOURCE_ROOT,
): string {
  if (!isRelative(specifier)) {
    throw new Error(
      `${srcPath(importer)} imports "${specifier}", which is not a relative specifier, so it is outside the graph.`,
    )
  }
  if (!specifier.endsWith('.js')) {
    throw new Error(
      `${srcPath(importer)} imports "${specifier}", which does not carry the repository's .js specifier extension. Write the specifier with the .js name of the .ts file it imports, so the layer check can resolve it.`,
    )
  }
  const resolved = path.posix
    .normalize(path.posix.join(path.posix.dirname(importer), specifier))
    .replace(/\.js$/, '.ts')
  if (resolved.startsWith('..')) {
    throw new Error(
      `${srcPath(importer)} imports "${specifier}", which resolves outside ${srcPath('')}.`,
    )
  }
  if (!fs.existsSync(path.join(srcRoot, resolved))) {
    throw new Error(
      `${srcPath(importer)} imports "${specifier}", which resolves to ${srcPath(resolved)} — no such file. The layer check reads every relative import, so a specifier naming no file is a broken edge, not an edge it may skip.`,
    )
  }
  return resolved
}

/** The relative edges one module's text draws, each resolved against the tree. */
function edgesIn(importer: string, text: string, srcRoot: string = SOURCE_ROOT): ModuleEdge[] {
  return specifiersIn(text)
    .filter(isRelative)
    .map(specifier => ({
      from: importer,
      to: resolveSpecifier(importer, specifier, srcRoot),
      specifier,
    }))
}

/** Every `.ts` file under `src/`, `src/`-relative, `/`-separated and ascending. */
function sourceFiles(root: string = SOURCE_ROOT): string[] {
  const files: string[] = []
  const walk = (directory: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name)
      if (entry.isDirectory()) walk(absolute)
      else if (entry.name.endsWith('.ts')) {
        files.push(path.relative(root, absolute).split(path.sep).join('/'))
      }
    }
  }
  walk(root)
  return files.toSorted()
}

/** The import graph of the real `src/`: every relative edge, read from the text. */
function buildLayerGraph(root: string = SOURCE_ROOT): ModuleEdge[] {
  const edges: ModuleEdge[] = []
  for (const file of sourceFiles(root)) {
    edges.push(...edgesIn(file, fs.readFileSync(path.join(root, file), 'utf8'), root))
  }
  return edges
}

/** The layer a `src/`-relative file lives in, or `null` for a file outside the four. */
function layerOf(file: string): Layer | null {
  const [first] = file.split('/')
  return LAYERS.find(layer => layer === first) ?? null
}

/** Whether an `infrastructure/` → `core/` edge is exactly one the allow-list names. */
function allowedInfrastructureToCore(link: ModuleEdge): boolean {
  return ALLOWED_INFRASTRUCTURE_TO_CORE.some(
    allowed => allowed.from === link.from && allowed.to === link.to,
  )
}

/** One violation, worded so a reader can act without opening the ADR. */
function broken(link: ModuleEdge, rule: number, ruleText: string, fix: string): string {
  return `${srcPath(link.from)} imports ${srcPath(link.to)}, breaking rule ${rule}: ${ruleText}. Fix it away from the layer: ${fix}. See ADR 0026 and docs/agents/architecture.md; tests/src/layer-boundary.test.ts enforces them.`
}

/**
 * The violation one edge draws, or `null` when the edge is permitted. Both paths
 * are read from the graph only — the checker touches no file, so its failure
 * path is unit-tested on syntactic graphs.
 */
function violationOf(link: ModuleEdge): string | null {
  const from = layerOf(link.from)
  const to = layerOf(link.to)
  if (from === null || to === null) return null

  if (from === 'core' && to === 'application') {
    return broken(
      link,
      1,
      'core/ imports neither application/ nor infrastructure/',
      'application/ composes core/, not the reverse — have the use case pass the value in, or keep the rule a pure function in core/',
    )
  }
  if (from === 'core' && to === 'infrastructure') {
    return broken(
      link,
      1,
      'core/ imports neither application/ nor infrastructure/',
      'core/ owns the rules and a mechanism belongs to its caller — have application/ construct it and pass the result in',
    )
  }
  if (from === 'interfaces' && to === 'core') {
    return broken(
      link,
      2,
      'interfaces/ imports application/ only — no core/, no infrastructure/',
      'the entry owns printing and the exit code, not the rules — call an application service instead',
    )
  }
  if (from === 'interfaces' && to === 'infrastructure') {
    return broken(
      link,
      2,
      'interfaces/ imports application/ only — no core/, no infrastructure/',
      'the entry owns printing and the exit code, not the mechanisms — go through application/',
    )
  }
  if (from === 'infrastructure' && to === 'application') {
    return broken(
      link,
      3,
      'infrastructure/ imports no application/',
      'a mechanism must not know its caller — application/ constructs the mechanism and passes it in',
    )
  }
  if (from === 'infrastructure' && to === 'core' && !allowedInfrastructureToCore(link)) {
    return broken(
      link,
      4,
      'infrastructure/ reaches core/ only through the allow-list',
      'keep the mechanism on its own type, or add this exact edge to ALLOWED_INFRASTRUCTURE_TO_CORE with the reason it needs the rule — a new edge is a decision, not an accident',
    )
  }
  return null
}

/**
 * Every rule a graph breaks, as messages, one per broken edge. Duplicate
 * specifiers for one forbidden module are one broken edge, not two failures.
 */
function layerViolations(graph: readonly ModuleEdge[]): string[] {
  const reported = new Set<string>()
  const violations: string[] = []
  for (const link of graph) {
    const violation = violationOf(link)
    if (violation === null) continue
    const key = `${link.from} -> ${link.to}`
    if (reported.has(key)) continue
    reported.add(key)
    violations.push(violation)
  }
  return violations
}

/** A synthetic edge: the checker reads the two paths, never the specifier. */
function edge(from: string, to: string): ModuleEdge {
  return { from, to, specifier: `synthetic/${path.posix.basename(to)}` }
}

describe('the .js specifier resolution', () => {
  it('maps a .js specifier to the .ts file on disk', () => {
    // A real specifier from the tree: the file it must name is `application/run-log-file.ts`.
    const resolved = resolveSpecifier(
      'application/services/verdict.service.ts',
      '../../application/run-log-file.js',
    )
    expect(resolved).toBe('application/run-log-file.ts')
    expect(
      fs.existsSync(path.join(SOURCE_ROOT, resolved)),
      `the resolver did not reach ${srcPath(resolved)} on disk`,
    ).toBe(true)
  })

  it('fails loudly when a .js specifier names no file, so a typo cannot hide an edge', () => {
    const read = (): void => {
      edgesIn('core/report/report.ts', "import { gone } from './not-a-module.js'")
    }
    expect(read).toThrow(
      'src/core/report/report.ts imports "./not-a-module.js", which resolves to src/core/report/not-a-module.ts — no such file. The layer check reads every relative import, so a specifier naming no file is a broken edge, not an edge it may skip.',
    )
  })

  it('refuses a relative specifier that does not carry the .js extension', () => {
    const read = (): void => {
      edgesIn('core/report/report.ts', "import { report } from './report'")
    }
    expect(read).toThrow(/does not carry the repository's \.js specifier extension/)
  })

  it('reads import, export and side-effect specifiers, in source order', () => {
    const text = [
      "import process from 'node:process'",
      "import type { A } from './a.js'",
      "import {\n  b,\n  c,\n} from '../b.js'",
      "export { d } from './d.js'",
      "export * from './e.js'",
      "import 'dotenv/config'",
    ].join('\n')
    expect(specifiersIn(text)).toEqual([
      'node:process',
      './a.js',
      '../b.js',
      './d.js',
      './e.js',
      'dotenv/config',
    ])
  })
})

describe('the layer checker', () => {
  it('permits every edge the four rules allow', () => {
    const permitted: ModuleEdge[] = [
      edge('interfaces/cli/main.ts', 'application/services/run.service.ts'),
      edge('interfaces/cli/verdict.ts', 'application/services/verdict.service.ts'),
      edge('application/bootstrap.ts', 'core/app-root.ts'),
      edge('application/bootstrap.ts', 'infrastructure/config/config.ts'),
      edge('application/services/run.service.ts', 'application/bootstrap.ts'),
      edge('core/report/report.ts', 'core/gallery/gallery-state.ts'),
      edge('infrastructure/config/config.ts', 'infrastructure/config/config-read.ts'),
      edge('infrastructure/config/config-read.ts', 'core/app-root.ts'),
      edge('infrastructure/storage/gallery-state-file.ts', 'core/gallery/gallery-state.ts'),
    ]
    expect(layerViolations(permitted)).toEqual([])
  })

  it('refuses core/ reaching application/', () => {
    const [violation] = layerViolations([edge('core/report/report.ts', 'application/bootstrap.ts')])
    expect(violation).toContain('breaking rule 1: core/ imports neither application/ nor')
    expect(violation).toContain('src/core/report/report.ts')
    expect(violation).toContain('src/application/bootstrap.ts')
  })

  it('refuses interfaces/ reaching core/', () => {
    const [violation] = layerViolations([edge('interfaces/cli/main.ts', 'core/report/report.ts')])
    expect(violation).toContain('breaking rule 2: interfaces/ imports application/ only')
    expect(violation).toContain('src/interfaces/cli/main.ts')
    expect(violation).toContain('src/core/report/report.ts')
  })

  it('refuses interfaces/ reaching infrastructure/', () => {
    const [violation] = layerViolations([
      edge('interfaces/cli/check-run.ts', 'infrastructure/http/http.ts'),
    ])
    expect(violation).toContain('breaking rule 2: interfaces/ imports application/ only')
    expect(violation).toContain('src/infrastructure/http/http.ts')
  })

  it('refuses infrastructure/ reaching application/', () => {
    const [violation] = layerViolations([
      edge('infrastructure/config/config-read.ts', 'application/bootstrap.ts'),
    ])
    expect(violation).toContain('breaking rule 3: infrastructure/ imports no application/')
    expect(violation).toContain('src/infrastructure/config/config-read.ts')
    expect(violation).toContain('src/application/bootstrap.ts')
  })

  it('refuses an infrastructure/ → core/ edge that is not on the allow-list', () => {
    const [violation] = layerViolations([
      edge('infrastructure/storage/gallery-state-file.ts', 'core/wallpaper-url.ts'),
    ])
    expect(violation).toContain('breaking rule 4: infrastructure/ reaches core/ only through')
    expect(violation).toContain('add this exact edge to ALLOWED_INFRASTRUCTURE_TO_CORE')
    expect(violation).toContain('away from the layer')
  })

  it('pins the message a wrong-direction import produces', () => {
    // The exact text is the contract with a reader: rule, both files, and the
    // direction to fix it. It is pinned so a reworded rule cannot drift from
    // the prose without a failure here.
    expect(
      layerViolations([edge('core/report/report.ts', 'infrastructure/storage/data-layout.ts')]),
    ).toEqual([
      'src/core/report/report.ts imports src/infrastructure/storage/data-layout.ts, breaking rule 1: core/ imports neither application/ nor infrastructure/. Fix it away from the layer: core/ owns the rules and a mechanism belongs to its caller — have application/ construct it and pass the result in. See ADR 0026 and docs/agents/architecture.md; tests/src/layer-boundary.test.ts enforces them.',
    ])
  })

  it('reports one violation per broken edge, however many specifiers name it', () => {
    const violations = layerViolations([
      edge('core/report/report.ts', 'infrastructure/logging/logger.ts'),
      edge('core/report/report.ts', 'infrastructure/logging/logger.ts'),
    ])
    expect(violations).toHaveLength(1)
  })

  it('leaves a file outside the four layers to the walk, which refuses it', () => {
    // The checker's rules constrain the four layers; a source file in no layer
    // is caught by the real-tree case below, which is where the tree is read.
    expect(layerViolations([edge('stray.ts', 'infrastructure/http/http.ts')])).toEqual([])
  })
})

describe('the import graph of src/', () => {
  it('puts every source file in one of the four layers, so no file escapes the graph', () => {
    const outside = sourceFiles().filter(file => layerOf(file) === null)
    expect(
      outside,
      `src/ holds ${outside.join(', ')}, outside the four layers. A file in no layer is not checked by the rules; put it in interfaces/, application/, core/ or infrastructure/.`,
    ).toEqual([])
  })

  it('resolves every relative import to a file on disk, so a typo cannot hide an edge', () => {
    // The walk throws on the first dead specifier; an empty or partial graph
    // would otherwise pass the rule check below while checking nothing.
    expect(() => buildLayerGraph()).not.toThrow()
  })

  it('reads the known edges off the real tree, so a broken walk cannot pass vacuously', () => {
    const graph = buildLayerGraph()
    const known: readonly Pick<ModuleEdge, 'from' | 'to'>[] = [
      { from: 'interfaces/cli/main.ts', to: 'application/bootstrap.ts' },
      { from: 'application/bootstrap.ts', to: 'core/app-root.ts' },
      { from: 'application/bootstrap.ts', to: 'infrastructure/config/config.ts' },
      ...ALLOWED_INFRASTRUCTURE_TO_CORE,
    ]
    for (const { from, to } of known) {
      expect(graph, `the walk did not read ${srcPath(from)} → ${srcPath(to)}`).toContainEqual(
        expect.objectContaining({ from, to }),
      )
    }
  })

  it('permits every edge the real tree draws', () => {
    expect(layerViolations(buildLayerGraph())).toEqual([])
  })
})
