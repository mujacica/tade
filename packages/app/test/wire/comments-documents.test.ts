import { describe, expect, it } from 'vitest'
import { forDocument } from '../../src/comments.ts'
import { type AppState, initialState } from '../../src/model.ts'
import { type FilePanel, filePanel } from '../../src/panels/file/state.ts'
import { Comments, reviewOf, type Shown } from '../../src/wire/comments.ts'
import type { Wiring } from '../../src/wire/context.ts'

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

type Came = 'told' | 'reopened' | 'untold' | 'nowhere' | 'busy'

/** The window as `Comments` reaches it, with a file open and what its agent was told. */
function windowWith(shown: Shown | null, refuse: Error | null = null, came: Came = 'told') {
  let state: AppState = { ...initialState(), panel: filePanel(PATH, null, true) }
  const steered: { task: string; message: string }[] = []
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
    // The door that opens a stopped agent again (`Agents.tellReopening`), as it answers.
    tell: async (task, message) => {
      if (refuse !== null) throw refuse
      if (came === 'told' || came === 'reopened') steered.push({ task, message })
      return came
    },
    reopens: (task, verb) => came === 'reopened' && task === 'app/plan' && verb === 'annotate',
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
  return { comments, keep, steered, asked, state: () => state }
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

  it('open a stopped agent that was told before again, and say so before and after', async () => {
    const w = windowWith(DOC, null, 'reopened')
    await w.keep('Use SQLite for the index.', 3, 'Why?')
    // Send says it opens it, before it is pressed.
    expect(w.comments.panel()?.comments).toMatchObject({ total: 1, reopens: true })
    await w.comments.send(reviewOf(DOC))
    expect(w.steered).toHaveLength(1)
    expect(w.comments.count(reviewOf(DOC))).toBe(0)
    expect(JSON.stringify(w.state())).toContain('opened again where it left off')
  })

  it('keep them for an agent that was never told anything, which comments do not start', async () => {
    const w = windowWith(DOC, null, 'untold')
    await w.keep('Use SQLite for the index.', 3, 'Why?')
    expect(w.comments.panel()?.comments).not.toHaveProperty('reopens')
    await w.comments.send(reviewOf(DOC))
    expect(w.steered).toEqual([])
    expect(w.comments.count(reviewOf(DOC))).toBe(1)
    expect(JSON.stringify(w.state())).toContain('never told anything')
  })
})
