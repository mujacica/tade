import { globSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Graph, testsReaching, workspaceAt } from '../scripts/related-graph.ts'
import { holds, Reads, testsReading } from '../scripts/related-reads.ts'
import config from '../vitest.config.ts'

// Which tests a change reaches (`scripts/related-graph.ts`): narrower than
// `vitest related` through a package's `index.ts`, and never narrower than
// what a test can actually see. Every case below that says "reaches" is a real
// dependency a narrower graph must still catch.

function repo(files: Record<string, string>): Graph {
  const root = mkdtempSync(join(tmpdir(), 'tade-related-'))
  for (const [path, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), source)
  }
  return new Graph(workspaceAt(root))
}

const pkg = {
  'packages/core/package.json': JSON.stringify({
    name: '@tade/core',
    exports: { '.': './src/index.ts' },
  }),
  'packages/core/src/index.ts':
    "export * from './home.ts'\nexport * from './config.ts'\nexport { b as bee } from './bee.ts'\n",
  'packages/core/src/home.ts':
    "import { join } from 'node:path'\nexport const home = () => join('a', 'b')\n",
  'packages/core/src/config.ts':
    "import { parse } from './parse.ts'\nexport function load() { return parse() }\nexport type Config = { a: 1 }\n",
  'packages/core/src/parse.ts': 'export const parse = () => 1\n',
  'packages/core/src/bee.ts': 'export const b = 2\n',
}

const reaching = (graph: Graph, tests: string[], changed: string) =>
  testsReaching(graph, tests, [changed])

describe('a change reaches the tests that can see it', () => {
  it('through a barrel, only for the names a test takes from it', () => {
    const graph = repo({
      ...pkg,
      'packages/a/test/home.test.ts': "import { home } from '@tade/core'\n",
      'packages/a/test/load.test.ts': "import { load } from '@tade/core'\n",
    })
    const tests = ['packages/a/test/home.test.ts', 'packages/a/test/load.test.ts']
    expect(reaching(graph, tests, 'packages/core/src/home.ts')).toEqual([
      'packages/a/test/home.test.ts',
    ])
    // A real dependency, two files down behind the barrel, is still caught.
    expect(reaching(graph, tests, 'packages/core/src/parse.ts')).toEqual([
      'packages/a/test/load.test.ts',
    ])
    // The barrel itself is every importer's.
    expect(reaching(graph, tests, 'packages/core/src/index.ts')).toEqual(tests)
  })

  it('through a renamed re-export, a namespace and a dynamic import', () => {
    const graph = repo({
      ...pkg,
      'packages/a/test/bee.test.ts': "import { bee } from '@tade/core'\n",
      'packages/a/test/star.test.ts': "import * as core from '@tade/core'\n",
      'packages/a/test/later.test.ts': "const later = () => import('@tade/core')\n",
      'packages/a/test/type.test.ts':
        "import type { Config } from '@tade/core'\nimport { home } from '@tade/core'\n",
    })
    const tests = [
      'packages/a/test/bee.test.ts',
      'packages/a/test/star.test.ts',
      'packages/a/test/later.test.ts',
      'packages/a/test/type.test.ts',
    ]
    expect(reaching(graph, tests, 'packages/core/src/bee.ts')).toEqual(tests.slice(0, 3))
    // A type is gone at run time, so taking one reaches nothing.
    expect(reaching(graph, tests, 'packages/core/src/config.ts')).toEqual(tests.slice(1, 3))
  })

  it('through what runs as a barrel loads it, however little a test took', () => {
    const graph = repo({
      ...pkg,
      'packages/core/src/index.ts': `${pkg['packages/core/src/index.ts']}export * from './registers.ts'\n`,
      'packages/core/src/registers.ts':
        "import { add } from './registry.ts'\nadd('x')\nexport const registered = 1\n",
      'packages/core/src/registry.ts': 'export const add = (_: string) => {}\n',
      'packages/a/test/home.test.ts': "import { home } from '@tade/core'\n",
    })
    expect(
      reaching(graph, ['packages/a/test/home.test.ts'], 'packages/core/src/registry.ts'),
    ).toEqual(['packages/a/test/home.test.ts'])
  })

  it('through a top-level `await` a barrel runs as it loads it', () => {
    const graph = repo({
      ...pkg,
      'packages/core/src/index.ts': `${pkg['packages/core/src/index.ts']}export * from './loaded.ts'\n`,
      'packages/core/src/loaded.ts':
        "import { read } from './reader.ts'\nexport const loaded = await read()\n",
      'packages/core/src/reader.ts': 'export const read = async () => 1\n',
      'packages/a/test/home.test.ts': "import { home } from '@tade/core'\n",
    })
    expect(
      reaching(graph, ['packages/a/test/home.test.ts'], 'packages/core/src/reader.ts'),
    ).toEqual(['packages/a/test/home.test.ts'])
  })

  it('through a file handed to another process, and to a deleted module', () => {
    const graph = repo({
      ...pkg,
      'packages/a/src/bin.ts': "import { load } from '@tade/core'\nload()\n",
      'packages/a/test/spawns.test.ts':
        "const bin = new URL('../src/bin.ts', import.meta.url)\nimport { gone } from '../src/gone.ts'\n",
    })
    const tests = ['packages/a/test/spawns.test.ts']
    expect(reaching(graph, tests, 'packages/core/src/parse.ts')).toEqual(tests)
    expect(reaching(graph, tests, 'packages/a/src/gone.ts')).toEqual(tests)
  })

  it('from a setup file every test runs under, to every test', () => {
    const graph = repo({
      ...pkg,
      'test/setup.ts': "import { home } from '@tade/core'\n",
      'packages/a/test/bee.test.ts': "import { bee } from '@tade/core'\n",
    })
    const tests = ['packages/a/test/bee.test.ts']
    expect(testsReaching(graph, tests, ['packages/core/src/home.ts'], ['test/setup.ts'])).toEqual(
      tests,
    )
  })

  it('does not make every test related to an agent host it only looks for at teardown', () => {
    const graph = new Graph(workspaceAt(fileURLToPath(new URL('..', import.meta.url))))
    const host = 'packages/harnesses/durable/test/host.test.ts'
    const unrelated = 'packages/core/test/prices.test.ts'
    const setups = ['test/own-hosts.ts']
    const source = 'packages/harnesses/durable/src/host.ts'
    expect(testsReaching(graph, [host, unrelated], [source], setups)).toEqual([host])
    expect(testsReaching(graph, [host, unrelated], setups, setups)).toEqual([host, unrelated])
  })

  it('in this repository: a test taking one name from `@tade/core` reaches the file behind it, and not all of core', () => {
    const graph = new Graph(workspaceAt(fileURLToPath(new URL('..', import.meta.url))))
    // `domain.test.ts` takes `domainSays` from `@tade/core`, whose barrel
    // re-exports every one of core's files.
    const reached = graph.reach('packages/workbench/test/domain.test.ts')
    expect(reached.has('packages/workbench/src/domain.ts')).toBe(true)
    expect(reached.has('packages/core/src/domain.ts')).toBe(true)
    expect(reached.has('packages/core/src/templates.ts')).toBe(false)
  })
})

// What a test reads as text (`scripts/related-reads.ts`): it imports none of it,
// so the graph above never reached it.
describe('a change reaches the tests that read it as text', () => {
  const TEST = 'packages/a/test/rule.test.ts'
  const readsOf = (source: string, files: Record<string, string> = {}) =>
    new Reads(
      repo({
        'packages/a/src/one.ts': '',
        'packages/a/src/deep/two.ts': '',
        'packages/b/src/three.ts': '',
        ...files,
        [TEST]: source,
      }),
    ).of(TEST)

  it('a file, however its path is put together', () => {
    const one = ['packages/a/src/one.ts']
    for (const source of [
      "readFileSync(new URL('../src/one.ts', import.meta.url), 'utf8')",
      "readFileSync(join(import.meta.dirname, '..', 'src', 'one.ts'))",
      "const ROOT = fileURLToPath(new URL('../../..', import.meta.url))\nreadFileSync(join(ROOT, 'packages/a/src/one.ts'))",
      `const here = dirname(fileURLToPath(import.meta.url))\nconst src = resolve(here, '../src')\nreadFileSync(\`\${src}/one.ts\`)`,
      `const read = (file: string) => readFileSync(new URL(\`../src/\${file}\`, import.meta.url))\nread('one.ts')`,
      "for (const file of ['one.ts']) readFileSync(join(import.meta.dirname, '../src', file))",
      "const FILES = ['one.ts'] as const\nit.each(FILES)('%s', (file) => readFileSync(join(import.meta.dirname, '../src', file)))",
    ])
      expect(readsOf(source), source).toEqual(one)
  })

  it('a folder, where the rest of the path is not known until it runs', () => {
    for (const source of [
      "const SRC = new URL('../src/', import.meta.url).pathname\nfor (const file of readdirSync(SRC)) read(file)",
      "const DIR = join(import.meta.dirname, '..', 'src')\nfor (const file of readdirSync(DIR)) readFileSync(join(DIR, file))",
      "const walk = (at = join(import.meta.dirname, '..', 'src')) => { for (const one of readdirSync(at)) walk(join(at, one)) }",
    ])
      expect(readsOf(source), source).toEqual(['packages/a/src/'])
  })

  it('from a constant it imports, through a barrel', () => {
    const files = {
      'packages/core/package.json': pkg['packages/core/package.json'],
      'packages/core/src/index.ts': "export * from './other.ts'\nexport * from './where.ts'\n",
      'packages/core/src/other.ts': 'export const other = 1\n',
      'packages/core/src/where.ts':
        "const HERE = dirname(fileURLToPath(import.meta.url))\nexport const DIR = join(HERE, 'pages')\n",
      'packages/core/src/pages/a.html': '',
    }
    expect(
      readsOf("import { DIR } from '@tade/core'\nreadFileSync(join(DIR, name))\n", files),
    ).toEqual(['packages/core/src/pages/'])
  })

  it('what it asks git to list or search here, and not in a repository it made', () => {
    const ROOT = "const ROOT = fileURLToPath(new URL('../../..', import.meta.url))\n"
    const text = 'const textOf = (path: string) => readFileSync(join(ROOT, path))\n'
    const listing = (...args: string[]) =>
      readsOf(`${ROOT}${text}execFileSync('git', ${JSON.stringify(args)}, { cwd: ROOT })`)
    expect(listing('ls-files', '-z', '--', 'packages/a/src')).toEqual(['packages/a/src/'])
    expect(listing('ls-files', '*.ts', '*.md')).toEqual(['*.md', '*.ts'])
    expect(listing('ls-files', '-z')).toEqual([''])
    expect(listing('grep', '-l', '-e', 'rule', '--', 'packages')).toEqual(['packages/'])
    // Through a function of the test's own.
    expect(
      readsOf(
        `${ROOT}const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT })\ngit('ls-files', '--', 'packages/b')`,
      ),
    ).toEqual(['packages/b/'])
    expect(
      readsOf("const made = repo()\nmade.git('ls-files')\ngit(made.root, ['ls-files'])"),
    ).toEqual([])
  })

  it('everything, where nothing more is known than that it starts at the root', () => {
    expect(
      readsOf(
        "const ROOT = fileURLToPath(new URL('../../..', import.meta.url))\nfor (const one of named()) readFileSync(join(ROOT, one))",
      ),
    ).toEqual([''])
  })

  it('nothing for a path only compared, handed to a process as where to run, or outside the repository', () => {
    const ROOT = "const ROOT = fileURLToPath(new URL('../../..', import.meta.url))\n"
    expect(readsOf(`${ROOT}spawnSync('node', [], { cwd: ROOT })`)).toEqual([])
    expect(readsOf(`${ROOT}relative(ROOT, file)`)).toEqual([])
    expect(readsOf(`${ROOT}symlinkSync(join(ROOT, 'node_modules'), there)`)).toEqual([])
    expect(readsOf("readFileSync(join(import.meta.dirname, '../../../../x.ts'))")).toEqual([])
    expect(readsOf("readFileSync(join(home, 'config.yaml'))")).toEqual([])
  })

  it('a function that calls itself is worked out once, and does not hang', () => {
    expect(
      readsOf(
        "const up = (at: string): string => up(join(at, '..', up(at)))\nreadFileSync(up(import.meta.dirname))",
      ),
    ).toEqual(['packages/a/', 'packages/a/test/'])
  })

  it('a place holds a file, all of a folder, or what a pattern of git takes', () => {
    expect(holds('a/one.ts', 'a/one.ts')).toBe(true)
    expect(holds('a/', 'a/b/one.ts')).toBe(true)
    expect(holds('a/', 'ab/one.ts')).toBe(false)
    expect(holds('a/one.ts', 'a/one.tsx')).toBe(false)
    expect(holds('', 'anything')).toBe(true)
    expect(holds('*.ts', 'a/b/one.ts')).toBe(true)
    expect(holds('*.ts', 'a/b/one.md')).toBe(false)
    // One with more to it is taken to hold.
    expect(holds(':(glob)packages/**', 'README.md')).toBe(true)
  })

  const ROOT = fileURLToPath(new URL('..', import.meta.url))
  const tests = (config.test?.include ?? [])
    .flatMap((pattern) => globSync(pattern, { cwd: ROOT, exclude: ['**/node_modules/**'] }))
    .sort()

  it('in this repository: the tests that let broken code be committed are picked', () => {
    // Only where the answers are: this runs on every change, and the whole suite is seconds to read.
    const asked = tests.filter((test) => /^(test|packages\/(web|telemetry)\/test)\//.test(test))
    const picked = testsReading(new Graph(workspaceAt(ROOT)), asked, ['packages/web/src/new.ts'])
    for (const test of [
      'packages/web/test/protocol.test.ts',
      'packages/web/test/separation.test.ts',
      'packages/web/test/guard.test.ts',
      'test/own-files.test.ts',
      'test/swallowed.test.ts',
      'test/masked.test.ts',
      'test/mocked-git.test.ts',
      'test/no-gui.test.ts',
      'test/source.test.ts',
      'test/spawns.test.ts',
    ])
      expect(picked).toContain(test)
    // And not the suite: a test that reads another package is not one of them.
    expect(picked).not.toContain('packages/telemetry/test/leak.test.ts')
    expect(picked.length).toBeLessThan(60)
  })

  it('in this repository: no test reads a file here by a path that does not say where it starts', () => {
    const unsaid =
      /\b(?:readFileSync|readFile|readdirSync|readdir|globSync)\(\s*(?:join\(|resolve\()?\s*(?:process\.cwd\(\)|['"`](?:packages|test|scripts|\.github|\.githooks|\.claude)\/)/
    const found = tests.filter((test) => unsaid.test(readFileSync(join(ROOT, test), 'utf8')))
    expect(found, 'read it from `import.meta`, which `pnpm test:related` can follow').toEqual([])
  })
})
