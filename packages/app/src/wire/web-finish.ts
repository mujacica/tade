import { overrideProblem, type TadeEvent } from '@tade/core'
import type { Caller } from '@tade/extensions-core'
import {
  byOf,
  type CheckCall,
  type CommentCall,
  checksRev,
  type From,
  inTime,
  type MergeCall,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  type OverruleCall,
  Unsure,
  type WebActing,
} from '@tade/web'
import {
  accountOf,
  mergesIn,
  type ReviewReads,
  revOf,
  sayRevOf,
  unmergedWhy,
} from './web-reviews.ts'
import { checksOf, type Tree, type TreesHeld, treeAt } from './web-trees.ts'

// The window's end of how work is finished from a page: its checks run, a red
// one overruled, a review merged, a comment written on one. Each goes through the door everybody's goes
// through — `checks_run` with its lock, its turn and its record; the journal
// line an override is read back from; `review_merge`, which asks the setting;
// `review_say` — and adds what a request from away needs: the re-check, the provenance and a
// sentence.
//
// | verb | read at the act |
// |---|---|
// | `check` | the tree's commit and how its checks stand, and that no run is asked for there already |
// | `overrule` | the same, and that something required is red |
// | `merge` | the review, from its forge, and the person's merge setting |
// | `comment` | the review, that conversation in it, and the account, from its forge |
//
// **Merging is a person's.** Nothing here merges for any other reason than a
// press on the review as it stands, the setting is read at the press, and the
// forge is told the commit that was read, so nothing pushed since goes with it.
//
// **A comment is asked for once, and only a press asks.** Where the forge did
// not say yes or no it is `Unsure`: nobody knows whether it is there, and
// nothing tries it again.

export type FinishActing = Pick<WebActing, 'check' | 'overrule' | 'merge' | 'comment'>

/** How long a press waits to hear that a run was refused, before it says it started. */
const REFUSED_MS = 1_500
/** How long a run waits for its turn, in seconds: what the window's own button waits. */
const TURN_S = 600
/** How long a press waits for the forge to take a comment, before it says nobody knows. */
const POSTED_MS = 30_000
/** The forge's own answers that say nothing was written (`Forge.say`). */
const NOT_POSTED: readonly unknown[] = ['auth', 'rate', 'missing', 'unsupported', 'refused']

export interface FinishDeps {
  held: Pick<TreesHeld, 'config' | 'home' | 'known' | 'live' | 'calls' | 'now' | 'asked'>
  reviews: ReviewReads
  /** One of the extensions' tools, as the person's own call. `progress` hears how it goes. */
  run(
    tool: string,
    input: Record<string, unknown>,
    caller: Caller,
    progress: (said: string) => void,
  ): Promise<unknown>
  append(event: {
    type: 'tool_call'
    task: string | null
    detail: TadeEvent['detail']
  }): Promise<unknown>
  /** Look again soon: a run was started in this task's tree. */
  hurry(task: string): void
  /** Something a press started went wrong after it was answered. */
  trouble(err: unknown): void
}

export function finishActing(deps: FinishDeps): FinishActing {
  const merging = new Set<string>()
  const writing = new Set<string>()
  return {
    check: (call) => check(deps, call),
    overrule: (call, from) => overrule(deps, call, from),
    async merge(call) {
      const key = `${call.project}#${call.review}`
      if (merging.has(key)) throw new Moved(`#${call.review} is being merged`, call.was)
      merging.add(key)
      try {
        return await merge(deps, call)
      } finally {
        merging.delete(key)
      }
    },
    comment: (call) => comment(deps, writing, call),
  }
}

/** The tree an act is about and how its checks stand now, or a refusal where that moved. */
async function standing(deps: FinishDeps, call: CheckCall) {
  const tree = await treeAt(deps.held, call)
  if (tree === null) throw new NotThere(`there is no tree of ${call.task || call.project} here`)
  const stood = await checksOf(deps.held, tree)
  if (stood.page.rev !== call.was) {
    throw new Moved('its checks have moved on since that screen was drawn', stood.page.rev)
  }
  return { tree, ...stood }
}

async function check(deps: FinishDeps, call: CheckCall): Promise<Outcome> {
  const { tree, page, records } = await standing(deps, call)
  const { asked } = deps.held
  if (page.running !== null || asked.going(records)) {
    throw new NotOffered('its checks are running already')
  }
  if (!page.checks.some((one) => one.skip === '')) throw new NotOffered('there is no check to run')
  asked.waits(records, 'It is starting.')
  let refused: unknown = null
  const { task, shared } = tree.head
  const run = deps
    .run('checks_run', { project: call.project, wait: TURN_S }, callerOf(tree), (said) =>
      asked.waits(records, said),
    )
    .then(() => asked.ended(records))
    .catch((err: unknown) => {
      refused = err
      asked.ended(records, err instanceof Error ? err.message : String(err))
      deps.trouble(err)
    })
  if (task !== '' && !shared) deps.hurry(task)
  // A run is minutes long, and a refusal comes at once: the press waits for that alone.
  await inTime(run, REFUSED_MS, undefined)
  const rev = checksRev({
    head: tree.head.head,
    state: page.state,
    running: refused === null,
    newest: 0,
  })
  if (refused !== null) return { did: false, rev, said: deps.held.asked.at(records).trouble }
  return { did: true, rev, said: 'Its checks take their turn, and are drawn here as they run.' }
}

/** Who asks: the task where the tree is its own, as the window's button does, and you otherwise. */
function callerOf({ root, head }: Tree): Caller {
  if (head.task === '' || head.shared) return { kind: 'you' }
  return { kind: 'agent', task: head.task, project: head.project, cwd: root, pressed: true }
}

async function overrule(deps: FinishDeps, call: OverruleCall, from: From): Promise<Outcome> {
  const { page } = await standing(deps, call)
  if (page.state !== 'fail') throw new NotOffered('nothing here is red, so nothing is overruled')
  const problem = overrideProblem({
    by: 'you',
    askedFor: call.task,
    scope: call.scope,
    task: call.task === '' ? null : call.task,
    reason: call.reason,
    forMs: call.hours * 3_600_000,
  })
  if (problem !== null) throw new NotOffered(problem)
  // The line `checks_override` makes, which is the record: the gate reads it back (`overridesFrom`).
  await deps.append({
    type: 'tool_call',
    task: call.task === '' ? null : call.task,
    detail: {
      tool: 'checks_override',
      caller: 'you',
      by: byOf(from),
      input: {
        scope: call.scope,
        reason: call.reason,
        project: call.project,
        ...(call.task === '' ? {} : { task: call.task }),
        ...(call.hours === 0 ? {} : { hours: call.hours }),
      },
    },
  })
  const lasts = call.hours === 0 ? 'The next push goes' : `Pushes for ${call.hours} hours go`
  return { did: true, rev: page.rev, said: `${lasts} through anyway. The check stays red.` }
}

async function merge(deps: FinishDeps, call: MergeCall): Promise<Outcome> {
  // The setting first: where it is off, nothing is even asked.
  if (!mergesIn(deps.held.config())) throw new NotOffered('merging is off')
  const one = await deps.reviews.detail(call.project, call.review, 0)
  const rev = revOf(one)
  if (rev !== call.was) {
    throw new Moved(`#${call.review} has moved on since that screen was drawn`, rev)
  }
  const why = unmergedWhy(one, mergesIn(deps.held.config()))
  if (why !== '') throw new NotOffered(why)
  try {
    await deps.run(
      'review_merge',
      { review: `#${call.review}`, project: call.project, head: one.head.sha },
      { kind: 'you' },
      () => {},
    )
  } catch (err) {
    // The forge said no, or could not be asked: its own words, and nothing is claimed.
    return { did: false, rev, said: err instanceof Error ? err.message : String(err) }
  } finally {
    deps.reviews.forget(call.project, call.review)
  }
  return { did: true, rev: `${rev}.merged`, said: `#${call.review} is merged.` }
}

async function comment(
  deps: FinishDeps,
  writing: Set<string>,
  call: CommentCall,
): Promise<Outcome> {
  const key = `${call.project}#${call.review}`
  if (writing.has(key)) throw new Moved(`a comment on #${call.review} is going out`, call.was)
  writing.add(key)
  let posting: Promise<Answer> | null = null
  try {
    const one = await deps.reviews.detail(call.project, call.review, 0).catch(words)
    // It could not be read, so nothing was asked of it.
    if (typeof one === 'string') return { did: false, rev: call.was, said: one }
    const as = accountOf(one)
    if ('why' in as) throw new NotOffered(as.why)
    // A conversation's id is the forge's own, and good for any review there.
    if (call.thread !== '' && !one.threads.some((each) => each.id === call.thread)) {
      throw new NotThere(`there is no such conversation on #${call.review}`)
    }
    const rev = sayRevOf(one, call.thread)
    if (rev !== call.was || as.login !== call.as) {
      throw new Moved(`#${call.review} has moved on since that screen was drawn`, rev)
    }
    posting = answerOf(
      deps.run(
        'review_say',
        {
          review: `#${call.review}`,
          project: call.project,
          body: call.words,
          as: as.login,
          ...(call.thread === '' ? {} : { thread: call.thread }),
        },
        { kind: 'you' },
        () => {},
      ),
    )
    const answer = await inTime(posting, POSTED_MS, { kind: 'unknown', said: 'it took too long' })
    if (answer.kind === 'unknown') {
      throw new Unsure(`whether the comment on #${call.review} is there: ${answer.said}`)
    }
    if (answer.kind === 'no') return { did: false, rev, said: answer.said }
    return { did: true, rev: `${rev}.said`, said: `Posted on #${call.review} as ${as.login}.` }
  } finally {
    // One still under way keeps the next from starting, however long it takes.
    void Promise.resolve(posting).then(() => {
      writing.delete(key)
      deps.reviews.forget(call.project, call.review)
    })
    deps.reviews.forget(call.project, call.review)
  }
}

/** What the forge made of it: yes, its own no, or nobody knows. */
type Answer = { kind: 'yes' } | { kind: 'no' | 'unknown'; said: string }

function answerOf(run: Promise<unknown>): Promise<Answer> {
  return run.then(
    () => ({ kind: 'yes' }),
    (err: unknown) => ({
      kind: NOT_POSTED.includes((err as { trouble?: unknown } | null)?.trouble) ? 'no' : 'unknown',
      said: words(err),
    }),
  )
}

const words = (err: unknown): string => (err instanceof Error ? err.message : String(err))
