import { execFileSync, spawn } from 'node:child_process'
import { globSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import config from '../vitest.config.ts'
import { Graph, workspaceAt } from './related-graph.ts'
import { pickSmoke } from './smoke-pick.ts'

// The smoke tests: `pnpm test:smoke`, and the commit hook's last step.
//
//   node scripts/smoke.ts <path>…                  every smoke test under those paths
//   TADE_SMOKE_COMMITTED=1 node scripts/smoke.ts …  only the ones what is being committed reaches
//
// The set is named in package.json, so it is in one place. The commit hook
// sets TADE_SMOKE_COMMITTED in the tree it wrote out of the commit's index,
// whose HEAD is this repository's: there, what differs between the index and
// HEAD is exactly what is being committed. `smoke-pick.ts` says why a commit
// runs only part of the set, and where the rest is still run.

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Each named path as the test files vitest would run for it: a file, or every test file under a folder. */
function testsIn(named: readonly string[]): string[] {
  const files = named.flatMap((path) =>
    statSync(join(ROOT, path)).isDirectory()
      ? globSync(`${path}/**/*.test.ts`, { cwd: ROOT, exclude: ['**/node_modules/**'] })
      : [path],
  )
  return [...new Set(files)].sort()
}

/** What is being committed: every path the index has differently from HEAD, or null where there is no HEAD. */
function committed(): string[] | null {
  try {
    execFileSync('git', ['rev-parse', '-q', '--verify', 'HEAD'], { cwd: ROOT, stdio: 'ignore' })
  } catch {
    return null
  }
  const out = execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '--no-renames', '-z', 'HEAD'],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64_000_000,
    },
  )
  return out.split('\0').filter(Boolean)
}

const named = process.argv.slice(2)
if (named.length === 0) {
  process.stderr.write('usage: node scripts/smoke.ts <test file or folder>…\n')
  process.exit(2)
}

let run: readonly string[] = named
if (process.env.TADE_SMOKE_COMMITTED) {
  const tests = testsIn(named)
  const setups = [config.test?.setupFiles ?? []]
    .flat()
    .map((file) => relative(ROOT, resolve(ROOT, file)))
  const pick = pickSmoke({
    tests,
    changed: committed(),
    graph: () => new Graph(workspaceAt(ROOT)),
    setups,
  })
  const left = tests.length - pick.tests.length
  process.stdout.write(
    pick.why !== undefined
      ? `${pick.tests.length} of ${tests.length} smoke test files run: ${pick.why}.\n`
      : `${pick.tests.length} of ${tests.length} smoke test files import or read what is being committed, and run. ` +
          `The other ${left} are pnpm test:smoke's and the full checks'.\n`,
  )
  if (pick.tests.length === 0) process.exit(0)
  // Absolute, because vitest matches each as a part of a path.
  run = pick.tests.map((test) => join(ROOT, test))
}

const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url))
const suite = spawn(process.execPath, [vitest, 'run', ...run], { cwd: ROOT, stdio: 'inherit' })
suite.on('exit', (code, signal) => process.exit(signal === null ? (code ?? 1) : 1))
