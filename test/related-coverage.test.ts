import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync, symlinkSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { mkrepo } from './fixtures/mkrepo.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const pkg = 'packages/mcp/core'
const untouched = 'packages/mcp/http'

function fixture() {
  const repo = mkrepo()
  const files = [
    new URL('../scripts/related.ts', import.meta.url),
    new URL('../scripts/related-aside.ts', import.meta.url),
    new URL('../scripts/related-graph.ts', import.meta.url),
    new URL('../scripts/related-reads.ts', import.meta.url),
    new URL('../scripts/coverage-floors.ts', import.meta.url),
    new URL('../scripts/coverage-report.ts', import.meta.url),
    new URL('../scripts/gently.ts', import.meta.url),
    new URL('../packages/checks/core/src/related.ts', import.meta.url),
    new URL('../packages/core/src/priority.ts', import.meta.url),
    new URL('../packages/core/src/give-way.ts', import.meta.url),
    new URL('../packages/core/src/which.ts', import.meta.url),
    new URL('../packages/checks/core/src/outcome.ts', import.meta.url),
  ]
  repo.commit('a checkout with a related check', {
    ...Object.fromEntries(
      files.map((file) => [relative(ROOT, fileURLToPath(file)), readFileSync(file, 'utf8')]),
    ),
    'package.json': '{"type":"module"}',
    'vitest.config.ts': `export default { cacheDir: './.cache', test: {
      include: ['packages/*/*/test/**/*.test.ts', 'test/**/*.test.ts'],
      globalSetup: ['./check-include.ts'],
      coverage: { provider: 'v8', include: ['packages/*/*/src/**/*.ts'], reporter: ['json'] },
    } }`,
    'check-include.ts': `export default ({ vitest }) => {
      const coverage = vitest.config.coverage
      if (coverage.enabled && JSON.stringify(coverage.include) !== '["${pkg}/src/**/*.ts"]') {
        throw new Error('Only the touched package should be instrumented: ' + JSON.stringify(coverage.include))
      }
    }`,
    [`${pkg}/src/one.ts`]: 'export const one = 1\n',
    [`${pkg}/src/two.ts`]: 'export const two = 2\n',
    [`${pkg}/test/one.test.ts`]: `
      import { expect, it } from 'vitest'
      import { one } from '../src/one.ts'
      it('knows one', () => expect(one).toBe(1))`,
    'test/cross-package.test.ts': `
      import { expect, it } from 'vitest'
      import { two } from '../${pkg}/src/two.ts'
      it('knows two', () => expect(two).toBe(2))`,
    [`${untouched}/src/index.ts`]: 'export const untouched = 0\n',
    [`${untouched}/test/untouched.test.ts`]: "throw new Error('Unrelated tests must not run')",
    'test/unrelated.test.ts': "throw new Error('Unrelated tests must not run')",
  })
  symlinkSync(join(ROOT, 'node_modules'), join(repo.root, 'node_modules'), 'dir')
  const run = (...paths: string[]) => {
    const got = spawnSync(process.execPath, ['scripts/related.ts', ...paths], {
      cwd: repo.root,
      env: { ...process.env, INIT_CWD: repo.root },
      encoding: 'utf8',
      timeout: 60_000,
    })
    if (got.error) throw got.error
    return { status: got.status, text: got.stdout + got.stderr }
  }
  return { repo, run }
}

describe('package coverage before committing', () => {
  it('checks the whole touched package, including new source no test imports', () => {
    const { repo, run } = fixture()
    const added = `${pkg}/src/new.ts`
    repo.write({ [added]: 'export const never = 0\n' })
    const red = run(added)
    expect(red.status, red.text).toBe(1)
    expect(red.text).toContain(`${pkg} covers 66.7% of its lines, under its floor of 97`)
    expect(red.text).not.toContain(untouched)
    expect(red.text).not.toContain('Unrelated tests must not run')

    rmSync(join(repo.root, added))
    const test = `${pkg}/test/one.test.ts`
    repo.write({
      [test]: `${readFileSync(join(repo.root, test), 'utf8')}\n// a test-only change\n`,
    })
    const green = run(test)
    expect(green.status, green.text).toBe(0)
    // The root test exercises a different file of this package. Without it,
    // the local check would fail even though the package still meets its floor.
    expect(green.text).toContain('the floor met in 1 package')
    expect(green.text).not.toContain(untouched)
  })
})
