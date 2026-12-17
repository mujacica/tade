import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Graph, workspaceAt } from '../scripts/related-graph.ts'
import { pickSmoke } from '../scripts/smoke-pick.ts'
import { tmp } from './fixtures/mkrepo.ts'

// What the commit hook's smoke run is (`scripts/smoke-pick.ts`): the smoke
// tests the commit can reach, every one where something every test runs under
// is in it or nothing says what is in it, and none where nothing is.

const FILES = {
  'packages/core/package.json': JSON.stringify({
    name: '@tade/core',
    exports: { '.': './src/index.ts' },
  }),
  'packages/core/src/index.ts': "export * from './state.ts'\nexport * from './config.ts'\n",
  'packages/core/src/state.ts': 'export const state = () => 1\n',
  'packages/core/src/config.ts': 'export const config = () => 2\n',
  'packages/core/test/state.test.ts': "import { state } from '../src/state.ts'\nstate()\n",
  'packages/core/test/config.test.ts': "import { config } from '@tade/core'\nconfig()\n",
  // A test that holds the repository to its word reads files as text.
  'test/guide.test.ts':
    "import { readFileSync } from 'node:fs'\nreadFileSync(new URL('../AGENTS.md', import.meta.url))\n",
  'AGENTS.md': '# guide\n',
}
const TESTS = [
  'packages/core/test/config.test.ts',
  'packages/core/test/state.test.ts',
  'test/guide.test.ts',
]

function graph(): Graph {
  const root = tmp('tade-smoke-')
  for (const [path, source] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), source)
  }
  return new Graph(workspaceAt(root))
}

const pick = (changed: readonly string[] | null, build: () => Graph = graph) =>
  pickSmoke({ tests: TESTS, changed, graph: build, setups: [] })

describe('a commit’s smoke run', () => {
  it('is the smoke tests that import what is committed, however far down', () => {
    expect(pick(['packages/core/src/state.ts'])).toEqual({
      tests: ['packages/core/test/state.test.ts'],
    })
    // Through the package's own barrel too.
    expect(pick(['packages/core/src/config.ts']).tests).toEqual([
      'packages/core/test/config.test.ts',
    ])
  })

  it('is the ones that read a committed file as text', () => {
    expect(pick(['AGENTS.md']).tests).toEqual(['test/guide.test.ts'])
  })

  it('is a committed test itself', () => {
    expect(pick(['test/guide.test.ts']).tests).toEqual(['test/guide.test.ts'])
  })

  it('is every one when something every test runs under is in the commit, and says which', () => {
    const never = () => {
      throw new Error('the graph was built for a commit that runs everything')
    }
    for (const path of ['package.json', 'packages/core/package.json', 'vitest.config.ts']) {
      const all = pick(['packages/core/src/state.ts', path], never)
      expect(all.tests).toEqual(TESTS)
      expect(all.why).toContain(path)
    }
  })

  it('is every one when nothing says what is being committed, and none when nothing is', () => {
    expect(pick(null).tests).toEqual(TESTS)
    expect(pick(null).why).toBeDefined()
    expect(pick([])).toEqual({ tests: [], why: 'nothing is being committed' })
  })

  it('is none for a change no smoke test can see', () => {
    expect(pick(['packages/app/src/view.ts'])).toEqual({ tests: [] })
  })
})
