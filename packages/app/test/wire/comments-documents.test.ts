import { describe, expect, it } from 'vitest'
import type { AbleFacts } from '../../src/away.ts'
import { forDocument } from '../../src/comments.ts'
import { type AppState, initialState } from '../../src/model.ts'
import { type FilePanel, filePanel } from '../../src/panels/file/state.ts'
import { Comments, reviewOf, type Shown, sendRefused } from '../../src/wire/comments.ts'
import type { Wiring } from '../../src/wire/context.ts'
import {
  agentDoor,
  type DoorSaid,
  doorWorld,
  heardLine,
  refusedOver,
  wouldReopen,
} from './agent-door.ts'

// Comments on the passages of a document a task produced, in the window: kept
// by that document and apart from its task's change, and sent to the task that
// wrote it as one message quoting each passage — whoever the box was on.

const PATH = '/home/t/.tade/projects/app/documents/plan/plan.md'
const DOC: Shown = {
  task: 'app/plan',
  path: PATH,
  diff: null,
  document: { task: 'app/plan', name: 'plan.md' },
}

/** Its agent running, as most of these are: told, never opened. */
const RUNNING = () =>
  doorWorld({ running: new Set(['app/plan']), worktrees: new Set(['app/plan']) })

/** The window as `Comments` reaches it, with a file open and what its agent was told. */
function windowWith(
  shown: Shown | null,
  refuse: Error | null = null,
  world = RUNNING(),
  facts: Partial<AbleFacts> = {},
) {
  let state: AppState = { ...initialState(), panel: filePanel(PATH, null, true) }
  const said: DoorSaid[] = []
  const door = agentDoor(world, said)
  const asked: string[] = []
  const wire = {
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    draw: () => {},
    now: () => 0,
  } as unknown as Wiring
  const comments = new Comments(wire, {
    shown: () => shown,
    ask: async (words) => {
      asked.push(words)
      return ''
    },
    listening: () => true,
    remember: () => {},
    // The door that opens a stopped agent again (`Agents.tellReopening`), by its own rules.
    tell: async (task, message) => {
      if (refuse !== null) throw refuse
      return door.tellReopening(task, message, null)
    },
    reopens: (task) => wouldReopen(world, task),
    // Send all's own answer, over the same journal and what the row says beside it.
    refused: refusedOver(world, facts),
  })
  /** The box written on a passage, kept as a press keeps it. */
  async function keep(text: string, line: number, words: string) {
    const panel: FilePanel = {
      ...filePanel(PATH),
      asking: {
        kind: 'comment',
        box: { line, side: 'new', git: line, text, words, to: 'tade' },
      },
    }
    await comments.submit(panel, 'comment')
  }
  return {
    comments,
    keep,
    /** What its agent was told, opened again or not. */
    get steered() {
      return said.map(({ task, message }) => ({ task, message }))
    },
    said,
    asked,
    state: () => state,
  }
}

describe('comments on a document, in the window', () => {
  it('are kept by the document, not by its task’s change, and offer only that task', () => {
    expect(reviewOf(DOC)).not.toBe(reviewOf({ task: 'app/plan' }))
    const w = windowWith(DOC)
    expect(w.comments.inputs()).toMatchObject({
      passages: true,
      drafted: 0,
      commentTo: [{ to: { agent: 'app/plan' }, label: 'app/plan' }],
    })
    expect(w.comments.panel()?.comments).toMatchObject({ passages: true, total: 0 })
  })

  it('go to the task that wrote it as one message quoting each passage, whoever the box said', async () => {
    const w = windowWith(DOC)
    await w.keep('Use SQLite for the index.', 3, 'Why not Postgres?')
    await w.keep('It is fast.\nVery.', 4, '  Measured how?')
    expect(w.comments.inputs()).toMatchObject({ drafted: 2 })
    expect(w.comments.count(reviewOf(DOC))).toBe(2)
    await w.comments.submit(filePanel(PATH), 'send')
    expect(w.asked).toEqual([])
    expect(w.steered).toEqual([
      {
        task: 'app/plan',
        message: forDocument(
          [
            { passage: 'Use SQLite for the index.', line: 3, words: 'Why not Postgres?' },
            { passage: 'It is fast.\nVery.', line: 4, words: '  Measured how?' },
          ],
          'plan.md',
        ),
      },
    ])
    expect(w.comments.count(reviewOf(DOC))).toBe(0)
  })

  it('stay kept where the agent could not be told, and say why', async () => {
    const w = windowWith(DOC, new Error('no agent running on app/plan'))
    await w.keep('Use SQLite for the index.', 3, 'Why?')
    await w.comments.send(reviewOf(DOC))
    expect(w.comments.count(reviewOf(DOC))).toBe(1)
    expect(JSON.stringify(w.state())).toContain('no agent running on app/plan')
  })

  /** Its agent stopped, somewhere to work, and the journal as `heard` says. */
  const stopped = (...heard: ReturnType<typeof heardLine>[]) =>
    doorWorld({ heard, worktrees: new Set(['app/plan']) })

  it('open a stopped agent that was told before again, and say so before and after', async () => {
    const w = windowWith(
      DOC,
      null,
      stopped(heardLine('run_started', 'app/plan', { adapter: 'durable', told: true })),
    )
    await w.keep('Use SQLite for the index.', 3, 'Why?')
    // Send says it opens it, before it is pressed.
    expect(w.comments.panel()?.comments).toMatchObject({ total: 1, reopens: true })
    await w.comments.send(reviewOf(DOC))
    expect(w.said.map((one) => one.came)).toEqual(['reopened'])
    expect(w.comments.count(reviewOf(DOC))).toBe(0)
    expect(JSON.stringify(w.state())).toContain('opened again where it left off')
  })

  it('keep them for an agent that was never told anything, which comments do not start', async () => {
    // Started with nothing said, and stopped: no prompt and no turn is not told.
    const w = windowWith(DOC, null, stopped(heardLine('run_started', 'app/plan', {})))
    await w.keep('Use SQLite for the index.', 3, 'Why?')
    expect(w.comments.panel()?.comments).not.toHaveProperty('reopens')
    await w.comments.send(reviewOf(DOC))
    expect(w.steered).toEqual([])
    expect(w.comments.count(reviewOf(DOC))).toBe(1)
    expect(JSON.stringify(w.state())).toContain('never told anything')
  })

  // What Send all refuses (`reopens`), the window's Send refuses too: the door
  // alone would open both, since each agent was told before.
  for (const [what, over, says] of [
    ['queued work, whose own Start now starts it', { queue: 'waiting' }, 'it is queued work'],
    [
      'a request from outside nobody approved',
      { origin: 'intake', parked: true },
      'it came from outside this machine',
    ],
  ] as const) {
    it(`keep them for ${what}, and never open its agent`, async () => {
      const told = heardLine('run_started', 'app/plan', { adapter: 'durable', told: true })
      const w = windowWith(DOC, null, stopped(told), over)
      await w.keep('Use SQLite for the index.', 3, 'Why?')
      await w.comments.send(reviewOf(DOC))
      expect(w.said).toEqual([])
      expect(w.comments.count(reviewOf(DOC))).toBe(1)
      expect(JSON.stringify(w.state())).toContain(says)
    })
  }

  it('go nowhere Tade lists no row for, since nothing can say they may', () => {
    expect(sendRefused([], 'app/gone', 'annotate')).toBe('Tade does not list app/gone now')
  })

  it('keep them where the window does not know where it works, or it is being opened', async () => {
    const world = stopped(heardLine('turn_started', 'app/plan'))
    world.worktrees.clear()
    const nowhere = windowWith(DOC, null, world)
    await nowhere.keep('Use SQLite for the index.', 3, 'Why?')
    expect(nowhere.comments.panel()?.comments).not.toHaveProperty('reopens')
    await nowhere.comments.send(reviewOf(DOC))
    expect(nowhere.comments.count(reviewOf(DOC))).toBe(1)
    expect(JSON.stringify(nowhere.state())).toContain('where it works is not known')
    const busy = stopped(heardLine('turn_started', 'app/plan'))
    busy.opening.add('app/plan')
    const opening = windowWith(DOC, null, busy)
    await opening.keep('Use SQLite for the index.', 3, 'Why?')
    await opening.comments.send(reviewOf(DOC))
    expect(opening.comments.count(reviewOf(DOC))).toBe(1)
    expect(JSON.stringify(opening.state())).toContain('being opened already')
    expect([...nowhere.said, ...opening.said]).toEqual([])
  })
})
