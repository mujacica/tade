import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { isBelow } from '../packages/core/src/paths.ts'
import {
  FLOOR,
  LOADED,
  type Measured,
  MOVES,
  measure,
  packageOf,
  readCoverage,
  SLACK,
  UNSEEN,
} from '../scripts/coverage-floors.ts'

// The coverage gate, held to its own cases.
//
// A gate fails by quietly doing nothing, and this one runs after a two-minute
// suite where nobody is watching it — so every rule in it gets a reading that
// should fire it and a reading that should not. The readings are made up on
// purpose: a test that ran the real suite to check the gate would take two
// minutes to say something these say in a millisecond, and could only ever
// assert what today's coverage happens to be.
//
// The half that cannot be made up is the tables against the repository — a
// floor for a package that is gone, an exclusion for a file that moved — and
// that is `git ls-files` and nothing else. It runs in `test:smoke`, so a table
// that has outlived its files is said at the commit rather than after the
// suite.

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Repo-relative paths of every `.ts` file git tracks under `packages/`. */
function tracked(): Set<string> {
  return new Set(
    execFileSync('git', ['ls-files', '-z', '--', 'packages'], { cwd: ROOT, encoding: 'utf8' })
      .split('\0')
      .filter((path) => path.endsWith('.ts')),
  )
}

/** A reading of one file: `at(path, 90)` is 90 of 100 lines, and no function ran. */
const at = (path: string, covered: number, lines = 100, called = 0): Measured => ({
  path,
  lines,
  covered,
  called,
})

/** A reading where every package sits exactly on its floor, and nothing else. */
function onTheFloor(): Measured[] {
  return Object.entries(FLOOR).map(([pkg, floor]) => at(`${pkg}/src/index.ts`, floor))
}

/**
 * Every excluded file, read as the instrument really reads it: nothing ran, or
 * for one a worker loads, a line and exactly what loading it runs.
 */
const excluded = (): Measured[] =>
  Object.keys(UNSEEN).map((path) =>
    path in LOADED ? at(path, 1, 10, LOADED[path]) : at(path, 0, 10),
  )

/** A file LOADED counts, whose loading runs at least one of its functions. */
const [registered, registers] = Object.entries(LOADED).find(([, loads]) => loads > 0)!

/** The excluded files with one of them read as `reading` instead. */
const excludedWith = (reading: Measured): Measured[] => [
  ...onTheFloor(),
  ...excluded().filter((file) => file.path !== reading.path),
  reading,
]

const problemsOf = (measured: Measured[]): string[] =>
  readCoverage([...measured, ...excluded()], tracked()).problems

describe('which package a file belongs to', () => {
  it('reads it off the src/ the file is under, nested or not', () => {
    expect(packageOf('packages/core/src/state.ts')).toBe('packages/core')
    expect(packageOf('packages/app/src/view/lane.ts')).toBe('packages/app')
    expect(packageOf('packages/drivers/pty/src/index.ts')).toBe('packages/drivers/pty')
    expect(packageOf('packages/mcp/core/src/naming.ts')).toBe('packages/mcp/core')
  })

  it('claims nothing that is not a package source', () => {
    // A test file, a script and a config are none of anybody's coverage: the
    // report should never hold them, and if it does they are not counted in.
    expect(packageOf('packages/core/test/state.test.ts')).toBeNull()
    expect(packageOf('scripts/coverage.ts')).toBeNull()
    expect(packageOf('vitest.config.ts')).toBeNull()
  })
})

describe('counting lines', () => {
  it('counts a line once however many statements start on it', () => {
    const [file] = measure(
      {
        '/repo/packages/core/src/a.ts': {
          statementMap: {
            0: { start: { line: 1 } },
            1: { start: { line: 1 } },
            2: { start: { line: 2 } },
          },
          s: { 0: 3, 1: 0, 2: 0 },
          f: {},
        },
      },
      '/repo/',
    )
    // Line 1 ran (one of its two statements did), line 2 did not.
    expect(file).toEqual({ path: 'packages/core/src/a.ts', lines: 2, covered: 1, called: 0 })
  })

  it('counts the functions that ran, and not how often', () => {
    const [file] = measure(
      { '/repo/packages/core/src/a.ts': { statementMap: {}, s: {}, f: { 0: 2, 1: 0, 2: 1 } } },
      '/repo/',
    )
    expect(file?.called).toBe(2)
  })

  it('spells paths the way the tables do', () => {
    const [file] = measure(
      { '/repo/packages/core/src/a.ts': { statementMap: {}, s: {}, f: {} } },
      '/repo/',
    )
    expect(file?.path).toBe('packages/core/src/a.ts')
  })
})

describe('the floors', () => {
  it('says nothing when every package is on its floor', () => {
    expect(problemsOf(onTheFloor())).toEqual([])
  })

  it('names a package that slipped under, and says what to do', () => {
    const slipped = onTheFloor().map((file) =>
      file.path.startsWith('packages/core/') ? at(file.path, FLOOR['packages/core']! - 1) : file,
    )
    const [problem, ...rest] = problemsOf(slipped)
    expect(rest).toEqual([])
    expect(problem).toContain('packages/core covers 94.0% of its lines, under its floor of 95')
    expect(problem).toContain('a test that asserts')
    expect(problem).toContain('scripts/coverage-floors.ts')
  })

  it('cannot pass a package whose report left out some of its source', () => {
    const pkg = 'packages/mcp/core'
    const present = `${pkg}/src/present.ts`
    const missing = `${pkg}/src/missing.ts`
    const read = readCoverage([at(present, 100)], new Set([present, missing]), new Set([pkg]))
    expect(read.problems).toEqual([
      `The coverage report does not mention ${missing}; its package's floor cannot be checked.`,
    ])
  })

  it('asks a floor to follow the coverage up once the slack is too wide', () => {
    const climbed = onTheFloor().map((file) =>
      file.path.startsWith('packages/core/')
        ? at(file.path, FLOOR['packages/core']! + SLACK + 1)
        : file,
    )
    const [problem] = problemsOf(climbed)
    expect(problem).toContain('points of slack')
    expect(problem).toContain('Raise it to 99')
  })

  it('leaves exactly the slack it allows alone', () => {
    const climbed = onTheFloor().map((file) =>
      file.path.startsWith('packages/core/')
        ? at(file.path, FLOOR['packages/core']! + SLACK)
        : file,
    )
    expect(problemsOf(climbed)).toEqual([])
  })

  it('asks nothing of a package whose coverage depends on the machine', () => {
    // `harnesses/claude` reads fifteen points higher where Claude Code is
    // installed. The floor still holds; the slack rule would fire on half the
    // machines that run it and is skipped.
    const pkg = Object.keys(MOVES)[0]!
    const wide = onTheFloor().map((file) =>
      isBelow(file.path, pkg, 'posix') ? at(file.path, FLOOR[pkg]! + SLACK + 10) : file,
    )
    expect(problemsOf(wide)).toEqual([])
  })

  it('makes a new package a decision rather than a gap', () => {
    const [problem] = problemsOf([...onTheFloor(), at('packages/newthing/src/thing.ts', 88)])
    expect(problem).toContain('packages/newthing covers 88.0% of its lines and FLOOR does not name')
    expect(problem).toContain('at 87')
  })

  it('names a floor whose package the report never reached', () => {
    const [problem] = problemsOf(
      onTheFloor().filter((file) => !file.path.startsWith('packages/telemetry/')),
    )
    expect(problem).toContain('FLOOR names packages/telemetry')
    expect(problem).toContain('Delete its line')
  })
})

describe('what the instrument cannot see', () => {
  it('fails an excluded file the moment something runs it in process', () => {
    const path = Object.keys(UNSEEN)[0]!
    const measured = [...onTheFloor(), ...excluded().filter((file) => file.path !== path)]
    const [problem] = readCoverage([...measured, at(path, 4, 10, 1)], tracked()).problems
    expect(problem).toContain(`${path} is excluded as unmeasurable, and 4 of its 10 lines ran`)
    expect(problem).toContain('delete its line from UNSEEN')
    // A command that is new, and only loaded, is the other way out.
    expect(problem).toContain('give it a line in LOADED at 1')
  })

  it('lets a worker load a file LOADED counts, and run exactly what loading it runs', () => {
    // What `program.test.ts` does to every command: its top level and its
    // register function ran, and none of its handlers.
    expect(excluded().filter((file) => file.path in LOADED && file.covered > 0)).not.toEqual([])
    expect(readCoverage([...onTheFloor(), ...excluded()], tracked()).problems).toEqual([])
  })

  it('fails a loaded file the moment one of its handlers runs in process', () => {
    const ran = registers + 1
    const [problem, ...rest] = readCoverage(
      excludedWith(at(registered, 9, 48, ran)),
      tracked(),
    ).problems
    expect(rest).toEqual([])
    expect(problem).toContain(
      `${registered} is excluded as unmeasurable, and ${ran} of its functions`,
    )
    expect(problem).toContain('delete its lines from\nUNSEEN and LOADED')
    expect(problem).toContain(`its count in LOADED is ${ran}`)
  })

  it('asks a count above what loading runs to come down', () => {
    const ran = registers - 1
    const [problem] = readCoverage(excludedWith(at(registered, 9, 48, ran)), tracked()).problems
    expect(problem).toContain(`and LOADED says ${registers}`)
    expect(problem).toContain(`Lower it to ${ran}`)
  })

  it('names a loaded file that nothing loads any more', () => {
    const [problem] = readCoverage(excludedWith(at(registered, 0, 10)), tracked()).problems
    expect(problem).toContain(`LOADED says a worker loads ${registered}, and none of its lines ran`)
    expect(problem).toContain('delete its line from LOADED')
  })

  it('tells a file that moved from a file that is gone', () => {
    const path = Object.keys(UNSEEN)[0]!
    const short = [...onTheFloor(), ...excluded().filter((file) => file.path !== path)]
    // Still tracked: the report stopped reaching it, so `include` is the suspect.
    expect(readCoverage(short, tracked()).problems[0]).toContain('coverage report does not mention')
    // Not tracked any more: the line outlived its file.
    expect(readCoverage(short, new Set<string>()).problems[0]).toContain(
      'which this repository does not have',
    )
  })
})

describe('the tables against the repository', () => {
  it('excludes no file this repository does not have', () => {
    const known = tracked()
    expect(Object.keys(UNSEEN).filter((path) => !known.has(path))).toEqual([])
  })

  it('counts only files UNSEEN excludes', () => {
    expect(Object.keys(LOADED).filter((path) => !(path in UNSEEN))).toEqual([])
  })

  it('gives a floor to every package that has source', () => {
    const packages = new Set<string>()
    for (const path of tracked()) {
      const pkg = packageOf(path)
      if (pkg !== null) packages.add(pkg)
    }
    expect([...packages].filter((pkg) => !(pkg in FLOOR)).sort()).toEqual([])
    expect(
      Object.keys(FLOOR)
        .filter((pkg) => !packages.has(pkg))
        .sort(),
    ).toEqual([])
  })

  it('names, for every package whose coverage moves with the machine, why', () => {
    for (const [pkg, why] of Object.entries(MOVES)) {
      expect(pkg in FLOOR, pkg).toBe(true)
      expect(why).not.toBe('')
    }
  })
})
