import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

// The first Windows check is deliberately not part of main's gate. Its shape
// and its named test list are checked here on every OS; the workflow itself
// proves them on windows-latest when somebody starts it by hand.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const workflow = parse(readFileSync(join(root, '.github/workflows/windows.yml'), 'utf8')) as {
  on?: Record<string, unknown>
  jobs?: {
    check?: {
      'runs-on'?: string
      steps?: { run?: string }[]
    }
  }
}

const listed = (): string[] =>
  readFileSync(join(root, '.github/windows-tests.txt'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))

describe('the manual Windows workflow', () => {
  it('runs on windows-latest only when somebody dispatches it', () => {
    expect(workflow.on).toEqual({ workflow_dispatch: null })
    expect(workflow.jobs?.check?.['runs-on']).toBe('windows-latest')
  })

  it('installs, formats, types and runs the named files', () => {
    const runs = workflow.jobs?.check?.steps?.flatMap((step) => (step.run ? [step.run] : [])) ?? []
    expect(runs).toContain('pnpm install --frozen-lockfile')
    // The program the tests run, built before them.
    const built = runs.findIndex((run) => run.includes('cargo build --release --locked'))
    expect(built).toBeGreaterThan(-1)
    expect(built).toBeLessThan(runs.findIndex((run) => run.includes('pnpm exec vitest run')))
    // The folder carries that program too, and is run once it is made.
    const made = runs.findIndex((run) => run.includes('bundle.ts --platform win32-x64'))
    expect(made).toBeGreaterThan(built)
    expect(runs[made + 1]).toContain('test/windows-folder.test.ts')
    expect(runs).toContain('pnpm exec biome ci .')
    expect(runs).toContain('pnpm exec tsc -p tsconfig.json')
    expect(runs.some((run) => run.includes('pnpm exec vitest run @tests'))).toBe(true)
    expect(runs.some((run) => run.includes('.github/windows-tests.txt'))).toBe(true)
  })

  it('names existing test files, with no duplicate', () => {
    const tests = listed()
    expect(tests.length).toBeGreaterThan(0)
    expect(new Set(tests).size).toBe(tests.length)
    for (const path of tests) {
      expect(path.endsWith('.test.ts'), path).toBe(true)
      expect(existsSync(join(root, path)), path).toBe(true)
    }
  })

  it('checks out text as LF even when Git for Windows prefers CRLF', () => {
    expect(readFileSync(join(root, '.gitattributes'), 'utf8')).toMatch(/^\* text=auto eol=lf$/m)
  })
})
