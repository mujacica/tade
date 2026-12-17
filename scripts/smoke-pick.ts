import { EVERYTHING } from './related-aside.ts'
import { type Graph, testsReaching } from './related-graph.ts'
import { testsReading } from './related-reads.ts'

// Which of the smoke tests a commit runs (`smoke.ts`).
//
// The smoke set is the domain (`packages/core/test`) and the tests that hold
// this repository to its own word, and the commit hook used to run all of it
// on every commit. `core` grew from 36 test files on 2026-10-01 to 105 by
// 2026-12-16, and the set to 117 files and 2,200 tests: 13 s on an idle
// machine, and 100–660 s with several agents committing at once, because
// every file is a worker that has to start, and under load each start took
// about 3 s. A commit waiting that long loses the race for HEAD to whoever
// committed meanwhile.
//
// So in a commit only the smoke tests that can see the change run: the ones
// that import a committed file, however far down, and the ones that read one
// as text — the same graph `test:related` uses (`related-graph.ts`,
// `related-reads.ts`), where not knowing only ever reads as more. The tests
// that hold the repository to its word ask git for every file it has, so they
// run on nearly every commit; a domain test runs when the domain it imports
// changed. A path every test runs under — a manifest, the lockfile, the vitest
// config — runs the whole set, as it always did.
//
// What is left out of a commit is not dropped: `pnpm test:smoke` by hand runs
// all of it, and the full checks — the batch on HEAD and CI — run every test.

/** What a commit's smoke run is: the tests, and why that many when it is not a pick. */
export interface SmokePick {
  tests: readonly string[]
  /** Why every smoke test runs, or none; absent where the graph picked them. */
  why?: string
}

/**
 * The smoke tests among `tests` that `changed` reaches. `changed` is null where
 * nothing says what is being committed, and then every test runs. The graph is
 * built only when it is asked: a manifest in the commit runs everything anyway.
 */
export function pickSmoke(opts: {
  tests: readonly string[]
  changed: readonly string[] | null
  graph: () => Graph
  /** The files every test runs under (vitest's `setupFiles`). */
  setups: readonly string[]
}): SmokePick {
  const { tests, changed } = opts
  if (changed === null) return { tests, why: 'nothing says what is being committed' }
  if (changed.length === 0) return { tests: [], why: 'nothing is being committed' }
  const all = changed.find((path) => EVERYTHING.some((rule) => rule.test(path)))
  if (all !== undefined) return { tests, why: `${all} is something every test runs under` }
  const graph = opts.graph()
  const importing = new Set(testsReaching(graph, tests, changed, opts.setups))
  const reading = new Set(
    testsReading(
      graph,
      tests.filter((test) => !importing.has(test)),
      changed,
    ),
  )
  return { tests: tests.filter((test) => importing.has(test) || reading.has(test)) }
}
