import { join } from 'node:path'
import { type TadeEvent, taskDocumentsDir } from '@tade/core'
import { type AnnotateCall, Moved, NotOffered, NotThere, noFacts, taskRev } from '@tade/web'
import { beforeEach, describe, expect, it } from 'vitest'
import { forDocument } from '../../src/comments.ts'
import { annotateActing } from '../../src/wire/web-annotate.ts'
import { documentsHeld } from '../../src/wire/web-documents.ts'

// Send all on a document's pane: every comment on its passages said to the
// task that wrote it as one message, by `comments.ts`, and only about the
// writing the page showed.

const HOME = '/home/somebody/.tade'
const TASK = 'app/plan'
const FROM = { how: 'remote', device: '00112233445566aa' } as const
const PATH = join(taskDocumentsDir(HOME, TASK), 'plan.md')

let lines: TadeEvent[]
let told: { task: string; message: string }[]
let facts = { ...noFacts(), agents: 1 }
let how: 'now' | 'next-turn' | null
let refuse: Error | null
/** What the door that opens a stopped agent again answers, and what it was asked. */
let opens: 'told' | 'reopened' | 'untold' | 'nowhere' | 'busy'
let reopened: { task: string; message: string; by: string | null }[]
let lane: { id: string; alive: boolean }[]

beforeEach(() => {
  lines = []
  told = []
  facts = { ...noFacts(), agents: 1 }
  how = 'now'
  refuse = null
  opens = 'reopened'
  reopened = []
  lane = [{ id: `${TASK}/agent`, alive: true }]
})

function say(type: string, detail: Record<string, unknown>, task = TASK) {
  const at = new Date(Date.parse('2026-12-01T10:00:00Z') + lines.length * 1_000).toISOString()
  lines.push({ seq: lines.length, ts: at, type, task, detail } as unknown as TadeEvent)
}

const acting = () =>
  annotateActing({
    seen: (task) => (task === TASK ? facts : null),
    steering: () =>
      how === null ? { how, why: 'it takes no message while it works' } : { how, why: '' },
    tade: {
      async steerAgent(task, message) {
        if (refuse !== null) throw refuse
        told.push({ task, message })
      },
      lanes: () => lane,
      events: async () => [],
    },
    lifecycle: {
      agents: () =>
        ({
          async tellReopening(task: string, message: string, by: string | null) {
            reopened.push({ task, message, by })
            return opens
          },
        }) as never,
    },
    work: {
      home: HOME,
      log: { read: async () => [...lines], append: async () => undefined },
    },
  })
const writing = () => Date.parse(documentsHeld(lines).at(-1)?.at ?? '') || 0
const call = (over: Partial<AnnotateCall> = {}): AnnotateCall => ({
  task: TASK,
  was: taskRev(facts),
  name: 'plan.md',
  written: writing(),
  passages: [
    { passage: 'Use SQLite for the index.', words: '  Why not Postgres?\n  Say.' },
    { passage: 'Two weeks.\n\nMaybe three.', words: 'Too long' },
  ],
  ...over,
})

describe('comments on a document sent from its pane', () => {
  it('go to the task that wrote it as one message, each passage quoted and the words as typed', async () => {
    say('document_ready', { produces: PATH })
    const sent = call()
    const got = await acting().annotate(sent, FROM)
    expect(got).toEqual({ did: true, rev: taskRev(facts), said: 'sent its agent 2 comments' })
    expect(told).toHaveLength(1)
    expect(told[0]?.task).toBe(TASK)
    const message = told[0]?.message ?? ''
    expect(message).toContain('your document plan.md commented on 2 passages of it on Tade’s Desk')
    expect(message).toContain('> Use SQLite for the index.\n\n  Why not Postgres?\n  Say.')
    // A blank line inside a passage does not end its quote.
    expect(message).toContain('> Two weeks.\n>\n> Maybe three.\n\nToo long')
    // And it is `comments.ts`'s message, the window's own Send's, and nothing else.
    expect(message).toBe(forDocument(sent.passages, 'plan.md', 'desk'))
  })

  it('are refused for a writing other than the one the page showed, and a document not there', async () => {
    say('document_ready', { produces: PATH })
    const old = call()
    say('document_ready', { produces: PATH })
    await expect(acting().annotate(old, FROM)).rejects.toThrow('written again')
    await expect(acting().annotate(call({ name: 'other.md' }), FROM)).rejects.toBeInstanceOf(
      NotThere,
    )
    say('document_ready', { produces: PATH, missing: true })
    await expect(acting().annotate(call(), FROM)).rejects.toBeInstanceOf(NotOffered)
    expect(told).toEqual([])
  })

  it('are refused where a message would be, and said where the agent went', async () => {
    say('document_ready', { produces: PATH })
    await expect(acting().annotate(call({ was: 'old' }), FROM)).rejects.toBeInstanceOf(Moved)
    await expect(acting().annotate(call({ task: 'app/other' }), FROM)).rejects.toBeInstanceOf(
      NotThere,
    )
    how = null
    await expect(acting().annotate(call(), FROM)).rejects.toThrow('takes no message')
    how = 'next-turn'
    expect(
      (await acting().annotate(call({ passages: call().passages.slice(0, 1) }), FROM)).said,
    ).toBe('sent its agent 1 comment, next-turn')
    refuse = new Error('the agent stopped')
    await expect(acting().annotate(call(), FROM)).rejects.toBeInstanceOf(Moved)
    // Running, and its harness takes no message: nothing is opened either.
    how = null
    await expect(acting().annotate(call(), FROM)).rejects.toThrow('takes no message')
    expect(told).toHaveLength(1)
    expect(reopened).toEqual([])
  })

  it('open a stopped agent again where it left off with them as its message, never one never told', async () => {
    say('document_ready', { produces: PATH })
    // Finished, its lane gone: what `agents === 0` was refused for before.
    facts = { ...facts, agents: 0, finished: true, lane: 'stopped', starts: 1 }
    lane = [{ id: `${TASK}/agent`, alive: false }]
    how = null
    const sent = call()
    const got = await acting().annotate(sent, FROM)
    expect(got.said).toBe('opened its agent where it left off, and sent it 2 comments')
    expect(reopened).toEqual([
      {
        task: TASK,
        message: forDocument(sent.passages, 'plan.md', 'desk'),
        by: `device ${FROM.device}`,
      },
    ])
    // Nothing went past the door: it is what steers, once the agent is open.
    expect(told).toEqual([])
    // One never told anything is not started by comments, and nothing goes.
    opens = 'untold'
    await expect(acting().annotate(call(), FROM)).rejects.toThrow('never told anything')
    opens = 'nowhere'
    await expect(acting().annotate(call(), FROM)).rejects.toBeInstanceOf(NotThere)
    opens = 'busy'
    await expect(acting().annotate(call(), FROM)).rejects.toBeInstanceOf(Moved)
    // Running by the time it got there: the door told it, and says so plainly.
    opens = 'told'
    expect((await acting().annotate(call(), FROM)).said).toBe('sent its agent 2 comments')
  })
})
