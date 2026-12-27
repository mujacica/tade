import { withChoices } from './choice.ts'
import type { Reading } from './ci.ts'
import { readWorkflows } from './ci.ts'
import { HOOK_ID, readHooks } from './hooks.ts'
import type { Check, ProjectRef } from './port.ts'
import { type RelatedReading, readRelated } from './related.ts'

// What a project checks, read out of what it already says.
//
// There is no manifest and there is deliberately no way to write one. A
// project says what it checks in two places already — the hook that runs
// before a commit, and the workflows that run on every change — and a third
// list in `.tade/checks.yaml` was a list somebody had to keep in step with
// both. Tade generated CI from it, which made the drift a test could catch and
// the duplication a person still had to maintain.
//
// So, in order:
//
//   1. the commit hook — what this project holds a *commit* to, here (hooks.ts)
//   2. CI's change-triggered workflows — what it holds a *push* to (ci.ts)
//   3. `projects.<name>.test_command` — one line in Tade's own config, for a
//      project that has neither
//   4. nothing, and `unknown` stands, which is true
//
// Beside any of the first three, the tests a change touches where the project
// says how to run them (related.ts): `related`, never required and never part
// of a full run, so it can only ever add a quicker look and never stand in for
// the suite.
//
// And then what somebody said about running each of them *here* (choice.ts),
// which is the one thing the reading cannot know: it reads a repository, and
// whether this machine should be running a check is a decision about this
// machine. Applied here rather than at each caller, so the window, the CLI,
// the state machine and the runner can never come to four answers.
//
// The escape hatch for a project whose CI cannot be read is deliberately a
// config key and not a file in that repository: a file Tade writes into
// somebody's repo so that Tade can read it back is the duplication being
// removed here. A project with nothing readable has no checks, its agents are
// told so in as many words, and nothing pretends otherwise — because a check
// nobody could read is not a check Tade may invent.

/** Where a project's checks came from, for the sentence that says so. */
export type ChecksSource = 'CI' | 'hook' | 'CI and hook' | 'test command' | 'none'

export interface ChecksRead {
  checks: readonly Check[]
  source: ChecksSource
  /** The files they were read from, as a person reads it; null where there were none. */
  from: string | null
  /** What was not read, in sentences a person can act on. */
  problems: readonly string[]
}

const DEFAULT_MINUTES = 10

const NONE: ChecksRead = { checks: [], source: 'none', from: null, problems: [] }

/**
 * A project's checks, from what it already says. Reads files and nothing else:
 * no processes, no network, safe to call from a draw-adjacent poll or from the
 * CLI with the window closed.
 */
export async function readChecks(project: ProjectRef): Promise<ChecksRead> {
  const [hook, ci, related] = await Promise.all([
    readHooks(project.root),
    readWorkflows(project.root),
    readRelated(project.root),
  ])
  const read = withRelated(
    joined(hook, ci) ?? (project.test ? fromCommand(project.test) : NONE),
    related,
  )
  const chosen = project.chosen ?? {}
  // Nothing to apply is the common case and is handed straight back, so a
  // project nobody has answered about is byte-for-byte what it always was.
  if (Object.keys(chosen).length === 0) return read
  return { ...read, checks: withChoices(read.checks, chosen) }
}

/**
 * The related check after the rest, under an id of its own. Only beside checks
 * it is a quicker look at: a project that checks nothing has no suite for it
 * to be the short end of.
 */
function withRelated(read: ChecksRead, related: RelatedReading): ChecksRead {
  const { check } = related
  if (read.checks.length === 0) return read
  const problems = [...read.problems, ...related.unread]
  if (!check) return related.unread.length > 0 ? { ...read, problems } : read
  const taken = new Set(read.checks.map((one) => one.id))
  let id = check.id
  for (let n = 2; taken.has(id); n++) id = `${check.id}-${n}`
  // A related run is the hook and this, and a tree the hook already failed has
  // its answer: the tests behind it are up to forty minutes of the checkout
  // held for nothing. Only where the hook ran — one off, or not in this run,
  // is never a need that failed (`run.ts`, `inOrder`).
  const needs = taken.has(HOOK_ID) ? { needs: [...(check.needs ?? []), HOOK_ID] } : {}
  return { ...read, checks: [...read.checks, { ...check, id, ...needs }], problems }
}

/** Where a check comes from: the commit hook, the related tests, CI, or the one config line. */
export type CheckKind = 'hook' | 'related' | 'ci' | 'command'

/**
 * Where a check comes from, out of what the reading wrote on it — never its
 * name, which a CI step may share with the hook (`joined` gives that one a
 * name of its own): the related run says so, the hook is read from a hook
 * file under `HOOK_ID`, the config's one line names `test_command`, and
 * everything else was read out of the project's CI.
 */
export function checkKind(check: Pick<Check, 'id' | 'related' | 'from'>): CheckKind {
  if (check.related === true) return 'related'
  if (check.from === 'test_command') return 'command'
  if (check.id === HOOK_ID && check.from !== undefined && !check.from.includes(' › ')) return 'hook'
  return 'ci'
}

/** The one line in Tade's own config, for a project whose CI and hook say nothing. */
function fromCommand(test: string): ChecksRead {
  return {
    checks: [
      {
        id: 'tests',
        title: 'Tests',
        run: test,
        alone: true,
        minutes: DEFAULT_MINUTES,
        required: true,
        from: 'test_command',
      },
    ],
    source: 'test command',
    from: null,
    problems: [],
  }
}

/**
 * The hook and CI as one list: the hook first, because it is the cheap gate and
 * a run that fails in four seconds should fail in four seconds.
 *
 * Null where neither had anything at all — which is not the same as a project
 * whose workflows hold no checks Tade may run, and reads differently to
 * whoever is told: that one keeps its sentences.
 */
function joined(hook: Reading | null, ci: Reading | null): ChecksRead | null {
  if (!hook && !ci) return null
  const checks: Check[] = [...(hook?.checks ?? [])]
  const taken = new Set(checks.map((check) => check.id))
  for (const check of ci?.checks ?? []) {
    // A CI step named after the hook keeps a name of its own: two rows with one
    // id is two things the window draws as one.
    let id = check.id
    for (let n = 2; taken.has(id); n++) id = `${check.id}-${n}`
    taken.add(id)
    checks.push(id === check.id ? check : { ...check, id })
  }
  const from = [...(hook?.from ?? []), ...(ci?.from ?? [])]
  const problems = [...(hook?.unread ?? []), ...(ci?.unread ?? [])]
  if (checks.length === 0 && problems.length === 0) return null
  return {
    checks,
    source: hook && ci?.checks.length ? 'CI and hook' : hook ? 'hook' : 'CI',
    from: from.length > 0 ? from.join(' and ') : null,
    problems,
  }
}
