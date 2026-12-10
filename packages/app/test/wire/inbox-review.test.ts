import { ConfigSchema, type TadeEvent } from '@tade/core'
import { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type AppState, initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Intake } from '../../src/wire/intake.ts'

// A review opening writes no journal line: status sees the pull request on the
// forge and hands back a new world. The inbox refolded only on the lines it
// folds, so the answer that names a review waited for whatever line came next —
// often the task finishing, which says `Finished` and never `Up for review`.

const opened: Workbench[] = []

afterEach(async () => {
  for (const one of opened.splice(0)) await one.close().catch(() => {})
})

/** One status look's world: the tasks of one project, each with the review it has, if any. */
function world(prs: Record<string, { url: string; state: 'open' | 'merged' | 'closed' } | null>) {
  const tasks = Object.entries(prs).map(([id, pr]) => ({ id, git: pr ? { pr } : {} }))
  return { projects: [{ tasks }] }
}

/** An `Intake` over a window whose status and journal the test moves by hand. */
async function watching() {
  const home = tmp('tade-inbox-review-')
  const client = await Workbench.open({ home })
  opened.push(client)
  const live = {
    events: [{ type: 'usage', seq: 1 }] as unknown as TadeEvent[],
    inboxLines: [] as TadeEvent[],
    world: null as unknown,
    watchedOf: () => undefined,
  }
  let state: AppState = initialState()
  let folds = 0
  const wire = {
    opts: { client, config: ConfigSchema.parse({}) },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live,
    now: () => Date.now(),
    // The fold draws once when it has rebuilt the floor: one draw, one fold.
    draw: () => {
      folds++
    },
    note: () => {},
  } as unknown as Wiring
  const intake = new Intake(wire)
  /** Look, and wait for whatever fold that started to finish. */
  const look = async (): Promise<number> => {
    const before = folds
    intake.look()
    await vi.waitFor(() => expect((intake as unknown as { folding: unknown }).folding).toBeNull())
    return folds - before
  }
  /** What the window said: a fold that failed says so here, and draws too. */
  const said = () => state.transcript.entries.length
  /** Status's panes, as each look rebuilds them: a task and the state it derived. */
  const panes = (states: Record<string, string>) => {
    state = {
      ...state,
      panes: Object.entries(states).map(([task, one]) => ({ task, state: one })),
    } as unknown as AppState
  }
  return { live, look, said, panes }
}

describe('a review opening refolds the inbox', () => {
  it('refolds when status first reports a review, and not again for the same one', async () => {
    const { live, look, said } = await watching()
    expect(await look()).toBe(1) // the first look folds whatever there is
    live.world = world({ 'app/fix': null })
    expect(await look()).toBe(0) // a new look with no review is nothing to say
    live.world = world({ 'app/fix': { url: 'https://github.com/o/r/pull/7', state: 'open' } })
    expect(await look()).toBe(1) // no line was written, and it still refolds
    expect(await look()).toBe(0)
    live.world = world({ 'app/fix': { url: 'https://github.com/o/r/pull/7', state: 'open' } })
    expect(await look()).toBe(0) // a later look reporting the same review is not news
    expect(said()).toBe(0)
  })

  it('refolds when a second task’s review opens, and when one closes', async () => {
    const { live, look } = await watching()
    live.world = world({ a: { url: 'https://github.com/o/r/pull/1', state: 'open' }, b: null })
    await look()
    live.world = world({
      a: { url: 'https://github.com/o/r/pull/1', state: 'open' },
      b: { url: 'https://github.com/o/r/pull/2', state: 'open' },
    })
    expect(await look()).toBe(1)
    live.world = world({
      a: { url: 'https://github.com/o/r/pull/1', state: 'closed' },
      b: { url: 'https://github.com/o/r/pull/2', state: 'open' },
    })
    expect(await look()).toBe(1)
  })

  it('refolds when a task’s derived state becomes review, which writes no line either', async () => {
    const { look, panes } = await watching()
    panes({ 'app/fix': 'working' })
    await look()
    panes({ 'app/fix': 'blocked' })
    expect(await look()).toBe(0) // no other state changes what is said back
    panes({ 'app/fix': 'review' })
    expect(await look()).toBe(1) // `Up for review.` is due now, not on the next line
    panes({ 'app/fix': 'review' })
    expect(await look()).toBe(0) // the same state on a new look is not news
  })

  it('still refolds on a line the inbox folds, with no review moving', async () => {
    const { live, look } = await watching()
    await look()
    live.events = [...live.events, { type: 'task_done', seq: 2 } as unknown as TadeEvent]
    expect(await look()).toBe(1)
    live.events = [...live.events, { type: 'usage', seq: 3 } as unknown as TadeEvent]
    expect(await look()).toBe(0)
  })
})
