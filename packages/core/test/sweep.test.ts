import { describe, expect, it } from 'vitest'
import type { EventType, TadeEvent } from '../src/events.ts'
import {
  diskLowSays,
  documentFoldersToPrune,
  doneWorktreeKept,
  finishedTasks,
  PRUNE_FROM_BYTES,
  pastKeeping,
  pruneOf,
  SAVED_YOUNGEST_MS,
  sweptSays,
  transcriptsToSettle,
} from '../src/sweep.ts'

// What the disk sweep may take, as rules. The file work is the workbench's
// (`packages/workbench/test/sweep.test.ts`, with real files); these are the
// decisions, and above all what each may never take.

const DAY = 86_400_000
const START = Date.UTC(2026, 9, 1)

let seq = 0
function event(
  type: EventType,
  task: string,
  day: number,
  detail: Record<string, unknown> = {},
): TadeEvent {
  seq++
  return {
    seq,
    ts: new Date(START + day * DAY).toISOString(),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }
}

const KEEP = 30 * DAY
const doc = '/home/projects/shop/documents/research/report.md'

describe('which documents folders lose their pictures', () => {
  const finished = [
    event('run_started', 'shop/research', 0),
    event('task_done', 'shop/research', 1, { produces: doc, bytes: 4000 }),
  ]

  it('never one nobody decided about, however old', () => {
    expect(documentFoldersToPrune(finished, START + 400 * DAY, KEEP)).toEqual([])
  })

  it('one decided about longer ago than documents are kept, with nothing queued off it running', () => {
    const decided = [
      ...finished,
      event('document_triaged', 'shop/research', 2, {
        path: doc,
        by: 'person',
        decided: 'done with it',
      }),
    ]
    expect(documentFoldersToPrune(decided, START + 10 * DAY, KEEP)).toEqual([])
    const [one] = documentFoldersToPrune(decided, START + 40 * DAY, KEEP)
    expect(one?.task).toBe('shop/research')
    expect(one?.because).toContain('decided about over 30 days ago')
  })

  it('not while work queued off it is still running, nor while its own agent is at it again', () => {
    const decided = [
      ...finished,
      event('document_triaged', 'shop/research', 2, {
        path: doc,
        by: 'person',
        decided: 'build it',
      }),
    ]
    const queued = [
      ...decided,
      event('task_created', 'shop/build', 3, { after: ['shop/research'] }),
    ]
    expect(documentFoldersToPrune(queued, START + 40 * DAY, KEEP)).toEqual([])
    const built = [
      ...queued,
      event('run_started', 'shop/build', 4),
      event('task_done', 'shop/build', 5),
    ]
    expect(documentFoldersToPrune(built, START + 40 * DAY, KEEP)).toHaveLength(1)
    const again = [...built, event('run_started', 'shop/research', 6)]
    expect(documentFoldersToPrune(again, START + 40 * DAY, KEEP)).toEqual([])
  })

  it('one whose document a person deleted long enough ago, since that is deciding too', () => {
    const deleted = [
      ...finished,
      event('document_deleted', 'shop/research', 3, {
        path: doc,
        by: 'person',
        explained: 'not needed',
      }),
    ]
    expect(documentFoldersToPrune(deleted, START + 20 * DAY, KEEP)).toEqual([])
    expect(documentFoldersToPrune(deleted, START + 40 * DAY, KEEP)).toHaveLength(1)
  })

  it('not where one of its two documents is still undecided', () => {
    const other = '/home/projects/shop/documents/research/second.md'
    const two = [
      ...finished,
      event('document_ready', 'shop/research', 1, { produces: other }),
      event('document_triaged', 'shop/research', 2, { path: doc, by: 'person', decided: 'fine' }),
    ]
    expect(documentFoldersToPrune(two, START + 90 * DAY, KEEP)).toEqual([])
  })
})

describe('which conversations are archived', () => {
  it('a task removed longer ago than they are kept, and not one removed lately', () => {
    const events = [
      event('task_created', 'shop/old', 0),
      event('task_removed', 'shop/old', 1),
      event('task_created', 'shop/new', 0),
      event('task_removed', 'shop/new', 50),
    ]
    const settle = transcriptsToSettle(events, START + 60 * DAY, KEEP, ['shop'])
    expect(settle.map((one) => one.task)).toEqual(['shop/old'])
    expect(settle[0]?.because).toBe('it was removed 59 days ago')
  })

  it('never the orchestrator’s, though it is named like a task of a project, nor a chat’s', () => {
    const events = [
      event('run_started', 'tade/orchestrator', 0),
      event('run_started', 'tade/orchestrator/3', 0),
      event('task_removed', 'tade/orchestrator/2', 0),
      event('run_started', 'chats/5', 0),
    ]
    expect(transcriptsToSettle(events, START + 400 * DAY, KEEP, [])).toEqual([])
  })

  it('every task of a closed project once nothing has happened in it for as long', () => {
    const events = [event('task_done', 'gone/one', 0), event('task_done', 'shop/open', 0)]
    expect(transcriptsToSettle(events, START + 10 * DAY, KEEP, ['shop'])).toEqual([])
    const [one, ...rest] = transcriptsToSettle(events, START + 40 * DAY, KEEP, ['shop'])
    expect(rest).toEqual([])
    expect(one).toEqual({
      task: 'gone/one',
      because: 'its project gone is closed, and nothing has happened in it for 40 days',
    })
  })

  it('not a task made again after it was removed', () => {
    const events = [event('task_removed', 'shop/again', 0), event('task_created', 'shop/again', 1)]
    expect(transcriptsToSettle(events, START + 90 * DAY, KEEP, ['shop'])).toEqual([])
  })
})

describe('which finished tasks’ worktrees go', () => {
  it('a task whose latest word is task_done, not one started, made or removed again since', () => {
    const events = [
      event('task_done', 'shop/done', 1),
      event('task_done', 'shop/again', 1),
      event('run_started', 'shop/again', 2),
      event('task_done', 'shop/removed', 1),
      event('task_removed', 'shop/removed', 2),
      event('run_started', 'shop/working', 1),
      event('task_removed', 'shop/remade', 1),
      event('task_done', 'shop/remade', 2),
    ]
    expect([...finishedTasks(events)].sort()).toEqual(['shop/done', 'shop/remade'])
    // Brought back by Tade after a restart, it is as finished as it was.
    const back = event('run_started', 'shop/done', 3, { back: true })
    expect(finishedTasks([...events, back]).has('shop/done')).toBe(true)
    const settled = (how: string) => event('gate_settled', 'shop/done', 3, { how })
    expect(finishedTasks([...events, settled('overruled')]).has('shop/done')).toBe(true)
    expect(finishedTasks([...events, settled('sent back')]).has('shop/done')).toBe(false)
  })

  it('only with nothing in it that is not in the base, and says why one is kept', () => {
    const look = { branch: 'tade/fix', dirty: 0, merged: true, base: 'main' }
    expect(doneWorktreeKept(look)).toBeNull()
    expect(doneWorktreeKept({ ...look, merged: false })).toBe('tade/fix is not merged into main')
    expect(doneWorktreeKept({ ...look, dirty: 1 })).toBe('it has 1 change not committed')
    expect(doneWorktreeKept({ ...look, dirty: 3, merged: false })).toBe(
      'it has 3 changes not committed',
    )
    expect(doneWorktreeKept({ ...look, branch: null })).toBe('it is not on a branch')
    expect(doneWorktreeKept(null, 'git status timed out')).toBe(
      'git could not look at it: git status timed out',
    )
  })
})

describe('a folder kept to an age and a count', () => {
  const now = START + 100 * DAY
  const entry = (name: string, ago: number) => ({ path: name, touched: now - ago })

  it('takes what is older than the keep, whatever the count', () => {
    const go = pastKeeping([entry('a', 31 * DAY), entry('b', 2 * DAY)], now, KEEP, 20)
    expect(go.map((one) => one.path)).toEqual(['a'])
  })

  it('past the count takes the oldest, but never one saved within a day', () => {
    const entries = [
      entry('new1', 1000),
      entry('new2', 2000),
      entry('mid', 3 * DAY),
      entry('old', 5 * DAY),
    ]
    expect(pastKeeping(entries, now, KEEP, 2).map((one) => one.path)).toEqual(['mid', 'old'])
    const burst = [entry('a', 10), entry('b', 20), entry('c', SAVED_YOUNGEST_MS - 1)]
    expect(pastKeeping(burst, now, KEEP, 1)).toEqual([])
  })
})

describe('pruning one documents folder', () => {
  const big = PRUNE_FROM_BYTES * 10

  it('keeps the text and the picture the text names, and takes the films and other pictures', () => {
    const files = [
      { path: 'report.md', bytes: big },
      { path: 'shots/a.png', bytes: big },
      { path: 'shots/b.png', bytes: big },
      { path: 'film.mp4', bytes: big * 100 },
      { path: 'tiny.png', bytes: 100 },
    ]
    const { kept, take } = pruneOf(files, ['See ![](shots/b.png) for the screen.'])
    expect(kept).toBe('shots/b.png')
    expect(take.map((one) => one.path).sort()).toEqual(['film.mp4', 'shots/a.png'])
  })

  it('keeps the first picture by name where the text names none', () => {
    const files = [
      { path: 'z.png', bytes: big },
      { path: 'a.jpg', bytes: big },
    ]
    expect(pruneOf(files, ['nothing named']).kept).toBe('a.jpg')
  })
})

describe('what is said', () => {
  it('what a sweep took, by kind, and nothing where it took nothing', () => {
    expect(sweptSays({}, true)).toBeNull()
    expect(
      sweptSays(
        { scratch: { count: 2, bytes: 2 * 1024 ** 3 }, saved: { count: 1, bytes: 1024 } },
        true,
      ),
    ).toBe(
      'Tade cleaned up 2.0 GiB: 2 agents’ temporary folders (2.0 GiB), 1 saved patches (1.0 KiB).',
    )
  })

  it('a low disk: what is free, what Tade could clean, and what is a person’s', () => {
    const says = diskLowSays({
      path: '/Users/me/.tade',
      free: 10 * 1024 ** 3,
      size: 1000 * 1024 ** 3,
      top: [
        { path: '/Users/me/.tade/projects/a/documents', bytes: 5 * 1024 ** 3, whose: 'person' },
        { path: '/Users/me/.tade/projects/a/batch', bytes: 1024 ** 3, whose: 'tade' },
      ],
      could: 'Tade could clean up 1.0 GiB: 1 batch trees (1.0 GiB).',
    })
    expect(says).toContain('10 GiB free of 1000 GiB (1%)')
    expect(says).toContain('Tade could clean up 1.0 GiB')
    expect(says).toMatch(/What Tade keeps there[^\n]*\n {2}\/Users\/me\/\.tade\/projects\/a\/batch/)
    expect(says).toMatch(
      /What needs a person[^\n]*\n {2}\/Users\/me\/\.tade\/projects\/a\/documents/,
    )
    expect(says).toContain('delete nothing of theirs yourself')
  })
})
