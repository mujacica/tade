import { describe, expect, it } from 'vitest'
import {
  ConfigSchema,
  type Contains,
  formerMergeStem,
  type MergeKnown,
  mergeHad,
  mergeMessage,
  mergeProposal,
  mergeSlugStem,
  mergeStems,
  mergesKnown,
  movesAsOne,
  openMerge,
  parseConfig,
  type SyncFacts,
  syncedNews,
  syncFor,
  syncToldSays,
  syncVerdict,
  type TadeEvent,
  targetOf,
  withMove,
  withoutMove,
} from '../src/index.ts'

// Keeping a branch in step with origin (`sync.ts`): the target, and the six
// rules over one look — each refusal naming its reason, and every path in the
// way named.

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const C = 'c'.repeat(40)
const D = 'd'.repeat(40)

/** A history: A, then B on it, then C on B; D on A beside them. */
const contains: Contains = (older, newer) => {
  const parents: Record<string, string[]> = { [A]: [], [B]: [A], [C]: [B], [D]: [A] }
  const seen = new Set<string>()
  const walk = (at: string): boolean => {
    if (at === older) return true
    if (seen.has(at)) return false
    seen.add(at)
    return (parents[at] ?? []).some(walk)
  }
  return walk(newer)
}

const facts = (over: Partial<SyncFacts> = {}): SyncFacts => ({
  project: 'app',
  branch: 'main',
  at: { kind: 'checkout', dir: '/src/app' },
  head: A,
  target: { kind: 'one', sha: C },
  forward: true,
  fork: null,
  ahead: 0,
  behind: 2,
  incoming: [
    { path: 'src/one.ts', added: false },
    { path: 'src/new.ts', added: true },
  ],
  dirty: [],
  staged: [],
  inTheWay: [],
  committing: false,
  ...over,
})

describe('the target', () => {
  it('is origin’s branch where it has commits this one has not', () => {
    expect(targetOf(A, C, contains)).toEqual({ kind: 'one', sha: C })
    // Parted is still a target: rule 2 is what says it cannot be fast-forwarded to.
    expect(targetOf(B, D, contains)).toEqual({ kind: 'one', sha: D })
  })

  it('is none where origin is already in this branch, or has not got it', () => {
    expect(targetOf(C, B, contains)).toMatchObject({
      kind: 'none',
      why: 'it has everything origin has',
    })
    expect(targetOf(C, null, contains)).toMatchObject({
      kind: 'none',
      why: 'origin has not got this branch',
    })
  })
})

describe('the rules', () => {
  it('moves a clean fast-forward in the checkout', () => {
    expect(syncVerdict(facts(), 'origin')).toEqual({
      kind: 'move',
      target: C,
      behind: 2,
      byRef: false,
    })
  })

  it('moves only the ref where nothing has the branch checked out, whatever is dirty', () => {
    expect(
      syncVerdict(facts({ at: { kind: 'nowhere' }, dirty: ['src/one.ts'] }), 'origin'),
    ).toMatchObject({ kind: 'move', byRef: true })
  })

  it('refuses, naming the path, where a file the move changes is uncommitted here', () => {
    const verdict = syncVerdict(facts({ dirty: ['src/one.ts', 'notes.txt'] }), 'origin')
    expect(verdict).toMatchObject({ kind: 'refused', paths: ['src/one.ts'] })
    expect(verdict.kind === 'refused' && verdict.why).toContain('src/one.ts')
    expect(verdict.kind === 'refused' && verdict.why).toContain("origin's main changes 1 file")
    // A dirty file the move does not touch is nobody's business.
    expect(syncVerdict(facts({ dirty: ['notes.txt'] }), 'origin').kind).toBe('move')
  })

  it('refuses where a file the move adds is already on disk, untracked or ignored', () => {
    const verdict = syncVerdict(facts({ inTheWay: ['src/new.ts'] }), 'origin')
    expect(verdict).toMatchObject({ kind: 'refused', paths: ['src/new.ts'] })
  })

  it('names every path in the way, up to twenty, and counts the rest', () => {
    const many = Array.from({ length: 23 }, (_, i) => `f${i}.ts`)
    const verdict = syncVerdict(
      facts({ incoming: many.map((path) => ({ path, added: false })), dirty: many }),
      'origin',
    )
    expect(verdict.kind === 'refused' && verdict.paths).toHaveLength(23)
    expect(verdict.kind === 'refused' && verdict.why).toContain('f19.ts and 3 more')
  })

  it('waits while somebody is mid-commit: the index lock, or anything staged', () => {
    expect(syncVerdict(facts({ committing: true }), 'origin')).toMatchObject({ kind: 'wait' })
    const staged = syncVerdict(facts({ staged: ['other.ts'], dirty: ['other.ts'] }), 'origin')
    expect(staged.kind).toBe('wait')
    expect(staged.kind === 'wait' && staged.why).toContain('other.ts')
  })

  it('proposes rather than merges where the branch here has commits origin lacks', () => {
    expect(
      syncVerdict(facts({ forward: false, ahead: 1, behind: 2, fork: A }), 'origin'),
    ).toMatchObject({
      kind: 'diverged',
      target: C,
      fork: A,
      ahead: 1,
      behind: 2,
    })
  })

  it('leaves a branch checked out in an agent’s worktree to that agent', () => {
    expect(
      syncVerdict(facts({ at: { kind: 'worktree', dir: '/w', task: 'app/fix' } }), 'origin'),
    ).toMatchObject({ kind: 'still', why: expect.stringContaining("app/fix's worktree") })
  })

  it('asks rather than moves where the project says ask, once every other rule has passed', () => {
    const asked = syncVerdict(facts(), 'ask')
    expect(asked).toMatchObject({ kind: 'ask', target: C })
    expect(asked.kind === 'ask' && asked.why).toContain('projects.app.sync is ask')
    expect(syncVerdict(facts({ at: { kind: 'nowhere' } }), 'ask').kind).toBe('ask')
    expect(syncVerdict(facts({ dirty: ['src/one.ts'] }), 'ask').kind).toBe('refused')
    expect(syncVerdict(facts(), 'off')).toMatchObject({ kind: 'still' })
  })
})

describe('the setting', () => {
  it('is origin unless the project says otherwise, and refuses anything else', () => {
    const config = ConfigSchema.parse({ projects: { app: { root: '/src/app' } } })
    expect(syncFor(config, 'app')).toBe('origin')
    const asked = parseConfig('projects:\n  app:\n    root: /src/app\n    sync: ask\n')
    expect(asked.ok && syncFor(asked.config, 'app')).toBe('ask')
    expect(asked.ok && asked.warnings).toEqual([])
    const wrong = parseConfig('projects:\n  app:\n    root: /src/app\n    sync: always\n')
    expect(wrong.ok).toBe(false)
    expect(!wrong.ok && wrong.issues[0]?.path).toBe('projects.app.sync')
  })

  it('reads ff and merge, which reached other machines too, as origin, and says so', () => {
    for (const was of ['ff', 'merge']) {
      const r = parseConfig(`projects:\n  app:\n    root: /src/app\n    sync: ${was}\n`)
      expect(r.ok).toBe(true)
      if (!r.ok) continue
      expect(syncFor(r.config, 'app')).toBe('origin')
      expect(r.warnings).toEqual([
        expect.stringMatching(
          new RegExp(`^projects\\.app\\.sync: ${was} is read as origin: .*origin only`),
        ),
      ])
    }
  })
})

describe('what is said', () => {
  it('tells an agent HEAD moved, from what to what, and which files', () => {
    const told = syncToldSays({
      branch: 'main',
      was: A,
      now: C,
      files: ['src/one.ts', 'src/new.ts'],
    })
    expect(told).toContain(`HEAD moved from ${A.slice(0, 7)} to ${C.slice(0, 7)}`)
    expect(told).toContain("origin's main")
    expect(told).toContain('src/one.ts, src/new.ts')
    expect(told).toContain('Read a file again before you edit it')
  })

  it('tells the orchestrator who was told', () => {
    expect(
      syncedNews({
        project: 'app',
        branch: 'main',
        was: A,
        now: C,
        files: 2,
        told: ['app/fix', 'app/docs'],
        later: [],
        byRef: false,
      }),
    ).toBe(
      `app's main was fast-forwarded from ${A.slice(0, 7)} to ${C.slice(0, 7)}, to origin's main (2 files changed); app/fix and app/docs were told to read again before editing.`,
    )
  })

  it('tells the orchestrator who was not woken and hears later, counting past a few', () => {
    const news = (told: string[], later: string[]) =>
      syncedNews({
        project: 'app',
        branch: 'main',
        was: A,
        now: C,
        files: 1,
        told,
        later,
        byRef: false,
      })
    expect(news(['app/fix'], ['app/idle'])).toContain(
      'app/fix was told to read again before editing; app/idle was not woken, and hears it with the next thing it is told.',
    )
    expect(news(['app/fix'], ['app/a', 'app/b'])).toContain(
      '; app/a and app/b were not woken, and hear it with the next thing they are told.',
    )
    expect(news([], ['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toContain(
      '; a, b, c, d, e and 2 more were not woken, and hear it',
    )
  })

  it('makes moves an agent was told none of into one, each file once', () => {
    const one = movesAsOne(
      { branch: 'main', was: A, now: B, files: ['a.ts', 'b.ts'] },
      { branch: 'main', was: B, now: C, files: ['b.ts', 'c.ts'] },
    )
    expect(one).toEqual({ branch: 'main', was: A, now: C, files: ['a.ts', 'b.ts', 'c.ts'] })
  })

  it('puts a held move above the words, and takes it off again', () => {
    const move = { branch: 'main', was: A, now: C, files: ['a.ts'] }
    const said = withMove(move, 'B')
    expect(said).toContain(syncToldSays(move))
    expect(said.endsWith('\n\nB')).toBe(true)
    expect(withoutMove(said)).toBe('B')
    expect(withoutMove('fix the totals')).toBe('fix the totals')
  })

  it('names a merge proposal by its branch and target alone, in a usable task name', () => {
    const made = mergeProposal({
      project: 'app',
      branch: 'release/1.0',
      head: A,
      target: C,
      ahead: 1,
      behind: 2,
      pushes: true,
    })
    expect(made.slug).toBe(`merge-release-1-0-${C.slice(0, 7)}`)
    expect(made.slug.startsWith(`${mergeSlugStem('release/1.0')}-`)).toBe(true)
    expect(formerMergeStem('release/1.0')).toBe('merge-origin-release-1-0')
    expect(made.prompt).toContain('Tade only ever fast-forwards')
    expect(made.context).toContain('git merge origin/release/1.0')
  })

  it('merges and pushes onto the branch, never a review, whatever push says', () => {
    const made = mergeProposal({
      project: 'app',
      branch: 'main',
      head: A,
      target: C,
      ahead: 3,
      behind: 2,
      pushes: true,
    })
    // On the branch here first: a push of the worktree's own commit is refused (`main-push.ts`).
    expect(made.prompt).toContain('git merge --ff-only')
    expect(made.prompt).toContain('`git push origin main`')
    expect(made.prompt).not.toMatch(/git push origin \S+:main/)
    expect(made.prompt).toContain(`git merge --no-ff -m "${mergeMessage('main')}" origin/main`)
    expect(mergeMessage('main')).toBe("Merge origin's main into main")
    expect(made.prompt).toContain('Never open a review or a pull request')
    expect(made.prompt).toContain('never force-push')

    // A person's `never` is kept: the merge is made and handed over, not pushed.
    const held = mergeProposal({
      project: 'app',
      branch: 'main',
      head: A,
      target: C,
      ahead: 1,
      behind: 1,
      pushes: false,
    })
    expect(held.prompt).toContain('push nothing')
    expect(held.prompt).toContain('`git push origin main`, for the person to run')
    expect(held.prompt).not.toMatch(/git push origin \S+:main/)
  })
})

describe('which merges were proposed', () => {
  let seq = 0
  const line = (type: string, task: string | null, detail: Record<string, unknown> = {}) =>
    ({
      seq: seq++,
      ts: '2026-12-10T09:00:00.000Z',
      type,
      urgency: 'notable',
      task,
      lane: null,
      run: null,
      detail,
    }) as TadeEvent
  const of = { project: 'app', branch: 'main', stems: mergeStems('main', formerMergeStem('main')) }
  const proposed = (task: string, over: Record<string, unknown> = {}) =>
    line('project_sync_held', null, {
      project: 'app',
      branch: 'main',
      held: 'diverged',
      proposal: task,
      source: 'origin',
      target: C,
      fork: A,
      ...over,
    })

  it('reads one proposed, and what became of it', () => {
    const made = [
      line('task_created', 'app/merge-main-ccccccc'),
      proposed('app/merge-main-ccccccc'),
    ]
    const open = mergesKnown(made, of)
    expect(open).toEqual([
      { task: 'app/merge-main-ccccccc', fork: A, target: C, state: 'open' },
    ] satisfies MergeKnown[])
    expect(openMerge(open)?.task).toBe('app/merge-main-ccccccc')
    const done = mergesKnown([...made, line('task_done', 'app/merge-main-ccccccc')], of)
    expect(done[0]?.state).toBe('finished')
    expect(openMerge(done)).toBeNull()
    const gone = mergesKnown([...made, line('task_removed', 'app/merge-main-ccccccc')], of)
    expect(gone[0]?.state).toBe('removed')
  })

  it('counts one moved to another machine, before machine links went, as gone from here', () => {
    const made = [proposed('app/merge-main-ccccccc'), line('task_moved', 'app/merge-main-ccccccc')]
    expect(openMerge(mergesKnown(made, of))).toBeNull()
  })

  it('counts one under its old name as open, and none for another machine’s branch', () => {
    expect(
      openMerge(mergesKnown([line('task_created', 'app/merge-origin-main-x')], of))?.task,
    ).toBe('app/merge-origin-main-x')
    expect(mergesKnown([proposed('app/merge-main-ddddddd', { source: 'vps' })], of)).toEqual([])
  })

  it('knows the merge of this very parting by its fork, whatever either side committed since', () => {
    const known = mergesKnown(
      [proposed('app/merge-main-ccccccc'), line('task_removed', 'app/merge-main-ccccccc')],
      of,
    )
    expect(mergeHad(known, { fork: A, target: D })?.task).toBe('app/merge-main-ccccccc')
    expect(mergeHad(known, { fork: B, target: D })).toBeNull()
  })
})
