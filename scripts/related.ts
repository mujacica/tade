import { execFileSync, spawn } from 'node:child_process'
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import config from '../vitest.config.ts'
import { FLOOR, packageOf } from './coverage-floors.ts'
import { gate, packageSources, REPORT_NAME } from './coverage-report.ts'
import { gently } from './gently.ts'
import { EVERYTHING, STANDS_ASIDE, standsAside, TOOK_RECORD, tookOf } from './related-aside.ts'
import { Graph, workspaceAt } from './related-graph.ts'
import { testsReading } from './related-reads.ts'

// The tests and package coverage a change touches.
//
//   pnpm test:related                  what is not committed here: changed, added, untracked
//   pnpm test:related <path>…          the tests those paths touch
//   pnpm test:related --since <ref>    what changed since <ref>, committed or not
//   node scripts/related.ts --before-push
//                                      what this branch changed, which is what `pnpm check` ends
//                                      with: standing aside is no failure there, because CI runs
//                                      the whole suite on what is pushed, and it is said
//
// Which tests is the import graph's answer (`related-graph.ts`): a test file
// runs when it imports a changed file, however far down. And a test that reads
// a changed file as text, or the folder it is in, runs too, worked out from the
// test itself (`related-reads.ts`). Never a model's and never a judge's — a judge may only ever add caution, and choosing what not to
// run is the opposite of that. The same change always picks the same tests.
//
// It used to be `vitest related`, and that ran the whole suite for most
// changes: it reads the graph by file, so a test taking one name from a
// package's `index.ts` reached every file the package has; and it runs every
// test when anything `globalSetup` reaches changed, which through
// `test/one-suite.ts` was 140 files of core. 15 of 21 runs took over 100 s and
// most ran all 11,900 tests. The graph here follows a re-export only for the
// names asked of it, and `globalSetup` is read as what it is below.
//
// Coverage needs the touched package's tests, not just the tests for one
// changed file: the floor covers every source file in that package. Tests in
// other packages can contribute (e.g. a port's conformance tests); include
// those the graph reaches too, but measure only the changed packages.
//
// It is still the quick look, **never** the suite: a related pass is recorded
// as its own check (`related`) and no rollup ever counts it as `tests`. Where the
// full checks are batched (`checks.full`) the window runs the suite once a
// batch, on HEAD, and anything leaving the machine needs it green either way.
//
// What the graph cannot see is said rather than guessed at:
//
//  - A file every test runs under — the vitest config, its setup files and
//    what they import, a manifest, the lockfile, a tsconfig, the temp root
//    `globalSetup` gives every test — touches every test. That, and a change
//    that reaches more than half the suite — its files, or the time they took
//    when they last ran — is the full checks' question, so
//    nothing runs: the script says why and exits 77 (`related-aside.ts`),
//    which Tade records as the related tests standing aside, never passing.
//  - The rest of what `globalSetup` imports decides whether a run waits for the
//    machine, never what a test finds: a change there runs the tests that
//    import it, `one-suite.test.ts` among them, and a `globalSetup` broken by
//    it fails every run that loads it, loudly.
//  - A deleted module has nothing left to import, so nothing in the graph
//    leads to it. A test that still imports it runs (and fails), and `tsc`
//    fails on any other import of it, which is the commit hook's.
//  - A file the code under test reads by itself — a page the server serves — is
//    not named by the test, so changing it runs no test for that reason.

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** The text of a file of the repository, or undefined where it cannot be read. */
function readHere(file: string): string | undefined {
  try {
    return readFileSync(join(ROOT, file), 'utf8')
  } catch {
    return undefined
  }
}

/**
 * What each test took when it last ran: vitest's results cache here, or the
 * committed record where there is none (`tookOf`); unreadable or absent read
 * as none.
 */
function tookHere(): Map<string, number> {
  const texts = globSync('node_modules/.vite/vitest/*/results.json', { cwd: ROOT }).flatMap(
    (file) => readHere(file) ?? [],
  )
  return tookOf(texts, readHere(TOOK_RECORD))
}

function git(args: readonly string[]): string {
  return execFileSync('git', [...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64_000_000 })
}

/** Uncommitted paths, both sides of a rename, and the untracked ones: `-z`, so any name survives. */
function uncommitted(): string[] {
  const out: string[] = []
  const fields = git(['status', '--porcelain=v2', '-z', '-uall']).split('\0')
  for (let i = 0; i < fields.length; i++) {
    const record = fields[i] ?? ''
    if (record.startsWith('? ')) out.push(record.slice(2))
    else if (record.startsWith('1 ')) out.push(record.split(' ').slice(8).join(' '))
    else if (record.startsWith('2 ')) {
      out.push(record.split(' ').slice(9).join(' '))
      // A rename's original path is the next field.
      out.push(fields[++i] ?? '')
    } else if (record.startsWith('u ')) out.push(record.split(' ').slice(10).join(' '))
  }
  return out.filter(Boolean)
}

/** Everything that differs from `ref`, committed or not. */
function since(ref: string): string[] {
  const committed = git(['diff', '--name-only', '--no-renames', '-z', ref])
    .split('\0')
    .filter(Boolean)
  return [...new Set([...committed, ...uncommitted()])]
}

/** Where this branch left `main`, or HEAD where there is no `origin/main` to have left. */
function branched(): string {
  try {
    return git(['merge-base', 'HEAD', 'origin/main']).trim()
  } catch {
    process.stdout.write('There is no origin/main here, so only what is not committed is read.\n')
    return 'HEAD'
  }
}

const args = process.argv.slice(2)
const beforePush = args.includes('--before-push')
/** End as a run that stood aside, its reason already the last thing said. */
const asideCode = beforePush ? 0 : STANDS_ASIDE
const at = args.indexOf('--since')
const ref = beforePush ? branched() : at >= 0 ? args[at + 1] : undefined
if (at >= 0 && !ref) {
  process.stderr.write('--since needs a ref: pnpm test:related --since HEAD~3\n')
  process.exit(2)
}
// Paths as whoever typed them meant them: from where they stood, which a
// package script is not (`INIT_CWD` is), and then from the repository root.
const typedIn = process.env.INIT_CWD ?? process.cwd()
const named = args
  .filter((arg, i) => !arg.startsWith('--') && (at < 0 || i !== at + 1))
  .map((arg) => relative(ROOT, resolve(typedIn, arg)))
const paths = [...new Set(named.length > 0 ? named : ref ? since(ref) : uncommitted())].sort()

if (paths.length === 0) {
  process.stdout.write('Nothing has changed here, so no test is related to a change.\n')
  process.exit(0)
}

const all = paths.find((path) => EVERYTHING.some((rule) => rule.test(path)))
const gone = paths.filter((path) => !existsSync(join(ROOT, path)))
const tests = (config.test?.include ?? [])
  .flatMap((pattern) => globSync(pattern, { cwd: ROOT, exclude: ['**/node_modules/**'] }))
  .sort()
const setups = [config.test?.setupFiles ?? []]
  .flat()
  .map((file) => relative(ROOT, resolve(ROOT, file)))
const packages = new Set<string>()
const covering = new Set<string>()
let related: readonly string[] = tests
let found = ''
if (all === undefined) {
  const changed = new Set(paths)
  // The batch's failure replay names unchanged test files: run those as
  // before, without turning each one into a package coverage run.
  const testOwners = Object.keys(FLOOR).filter((pkg) =>
    paths.some((path) => path.startsWith(`${pkg}/test/`)),
  )
  const changedTests = named.length > 0 && !ref && testOwners.length > 0 ? uncommitted() : paths
  for (const pkg of testOwners)
    if (changedTests.some((path) => changed.has(path) && path.startsWith(`${pkg}/test/`)))
      packages.add(pkg)
  for (const path of paths) {
    const pkg = packageOf(path)
    if (pkg !== null) packages.add(pkg)
  }
  const prefixes = [...packages].map((pkg) => ({ src: `${pkg}/src/`, test: `${pkg}/test/` }))
  const graph = new Graph(workspaceAt(ROOT))
  const touches = (files: ReadonlySet<string>) => [...files].some((file) => changed.has(file))
  const setupChanged = setups.some((file) => touches(graph.reach(file)))
  const importing = new Set<string>()
  for (const test of tests) {
    const reached = graph.reach(test)
    if (setupChanged || touches(reached)) importing.add(test)
    if (
      prefixes.length > 0 &&
      (prefixes.some(({ test: prefix }) => test.startsWith(prefix)) ||
        [...reached].some((file) => prefixes.some(({ src }) => file.startsWith(src))))
    ) {
      covering.add(test)
    }
  }
  const rest = tests.filter((test) => !importing.has(test))
  const reading = new Set(testsReading(graph, rest, paths))
  related = tests.filter((test) => importing.has(test) || reading.has(test))
  found = `${importing.size} of ${tests.length} test files import what changed, and ${reading.size} more read it or its folder as text.`
}

const selection = { all, related, named: paths, tests, took: tookHere() }
const aside = standsAside(selection)
const said = [
  aside
    ? ''
    : `${paths.length} changed ${paths.length === 1 ? 'path' : 'paths'}; the tests that import or read ${paths.length === 1 ? 'it' : 'them'} run.`,
  gone.length > 0
    ? `${gone.length} ${gone.length === 1 ? 'is' : 'are'} gone (${gone.slice(0, 3).join(', ')}${gone.length > 3 ? ', …' : ''}): a test that still imports ${gone.length === 1 ? 'it' : 'one'} runs, and any other import of ${gone.length === 1 ? 'it' : 'them'} is the type checker's to catch — the commit hook runs it.`
    : '',
  aside ? '' : 'Everything else is the full suite’s.',
]
const told = said.filter(Boolean)
if (told.length > 0) process.stdout.write(`${told.join('\n')}\n\n`)
if (found) process.stdout.write(`${found}\n\n`)
if (aside) {
  // Said last, as one line: it is what Tade records as why (`asideSaid`).
  process.stdout.write(`${aside}\n`)
  if (beforePush)
    process.stdout.write(
      'No test ran here. Run the few closest by name (pnpm exec vitest run <file>).\n',
    )
  process.exit(asideCode)
}
const expanded = [...new Set([...related, ...covering])]
const coverageAside = standsAside({ ...selection, related: expanded }, true)
// Keep the usual related tests even if covering a widely used package would
// take most of the suite. Do not record that as a passed coverage check.
const scoped = packages.size > 0 && coverageAside === null
const selected = scoped ? expanded : related

const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url))
const reportDir = scoped ? mkdtempSync(join(tmpdir(), 'tade-related-coverage-')) : undefined
try {
  // Absolute paths, because vitest reads each as a part of a path to match.
  const run = ['run', ...selected.map((test) => join(ROOT, test))]
  if (reportDir) {
    process.stdout.write(
      `Coverage for ${[...packages].join(', ')} (${selected.length} test files).\n\n`,
    )
    run.push(
      '--coverage.enabled',
      `--coverage.reportsDirectory=${reportDir}`,
      ...[...packages].map((pkg) => `--coverage.include=${packageSources(pkg)}`),
    )
    // Still account for uncovered source. Never call `vitest run` without a
    // filter just because no test was selected.
    if (selected.length === 0) run.push('--passWithNoTests', join(reportDir, 'no-tests'))
  }
  if (selected.length > 0 || reportDir) {
    const code = await new Promise<number>((done, fail) => {
      const launch = gently({ command: process.execPath, args: [vitest, ...run] })
      const suite = spawn(launch.command, launch.args, { cwd: ROOT, stdio: 'inherit' })
      suite.on('error', fail)
      suite.on('close', (code) => done(code ?? 1))
    })
    process.exitCode =
      code || (reportDir ? gate(ROOT, join(reportDir, REPORT_NAME), true, packages) : 0)
  }
  if (coverageAside && !process.exitCode) {
    process.stdout.write(`${coverageAside}\n`)
    process.exitCode = asideCode
  }
} finally {
  if (reportDir) rmSync(reportDir, { recursive: true, force: true })
}
