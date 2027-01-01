import { join } from 'node:path'
import {
  approvedFrom,
  type EventInput,
  type TadeEvent,
  taskDocumentsDir,
  waitingDocuments,
} from '@tade/core'
import { type DecideCall, documentRev, noFacts } from '@tade/web'
import { beforeEach, describe, expect, it } from 'vitest'
import { decideActing } from '../../src/wire/web-decide.ts'
import { documentsHeld } from '../../src/wire/web-documents.ts'

// What a page decides about a document: written down once, as the person's, by
// the door the orchestrator's triage goes through, and only about what was read.

const HOME = '/home/somebody/.tade'
const TASK = 'app/plan'
const FROM = { how: 'remote', device: '00112233445566aa' } as const
const PATH = join(taskDocumentsDir(HOME, TASK), 'plan.md')

let lines: TadeEvent[]
let told: string[]
let agents: number
let how: 'now' | null
let fails: string | null

beforeEach(() => {
  lines = []
  told = []
  agents = 1
  how = 'now'
  fails = null
})

function say(type: string, detail: Record<string, unknown>, task = TASK) {
  const at = new Date(Date.parse('2026-12-01T10:00:00Z') + lines.length * 1_000).toISOString()
  lines.push({ seq: lines.length, ts: at, type, task, detail } as unknown as TadeEvent)
}

const deps = () => ({
  now: () => Date.parse('2026-12-02T10:00:00Z'),
  seen: (task: string) => (task === TASK ? { ...noFacts(), agents } : null),
  steering: () =>
    how === null
      ? { how, why: 'it takes no message while it works', offers: {} }
      : { how, why: '', offers: {} },
  tade: {
    steerAgent: async (_: string, words: string) => {
      if (fails !== null) throw new Error(fails)
      told.push(words)
    },
  },
  work: {
    home: HOME,
    log: {
      read: async () => [...lines],
      append: async (input: EventInput) => say(input.type, input.detail ?? {}, input.task ?? TASK),
    },
  },
})
const acting = () => decideActing(deps() as unknown as Parameters<typeof decideActing>[0])
const doc = () => documentsHeld(lines).at(-1)
const rev = () => {
  const one = doc()
  return one ? documentRev({ at: Date.parse(one.at), decided: one.triaged }) : 'none'
}
const decide = (over: Partial<DecideCall> = {}) =>
  acting().decide(
    {
      project: 'app',
      was: rev(),
      task: TASK,
      name: 'plan.md',
      decision: 'approve',
      said: '',
      ...over,
    },
    FROM,
  )
const ready = (more = {}) => say('document_ready', { produces: PATH, ...more })
const written = () => lines.filter((one) => one.type === 'document_triaged')

const answers = () => lines.filter((one) => one.type === 'document_answered')

describe('approving one', () => {
  it('is the person’s own, written once, and is what work that waits for it waits for', async () => {
    ready({ asked: 'A or B?' })
    const came = await decide({ said: '  B, please ' })
    expect(written().map((one) => [one.task, one.detail])).toEqual([
      [
        TASK,
        {
          path: PATH,
          by: 'person',
          decided: 'B, please',
          approved: true,
          said: 'B, please',
          via: 'inbox',
        },
      ],
    ])
    expect(approvedFrom(lines).has(TASK)).toBe(true)
    expect(waitingDocuments(documentsHeld(lines), Date.now())).toEqual([])
    // Tade is told by the line itself (`inboxAnswerTold`); nothing here steers anybody.
    expect(told).toEqual([])
    expect(came).toEqual({ did: true, rev: rev(), said: 'Approved, and Tade was told.' })
  })

  it('needs no words, whether or not its agent is there to hear', async () => {
    ready()
    say('task_done', { produces: PATH })
    agents = 0
    expect(await decide()).toMatchObject({ did: true })
    expect(written()[0]?.detail).toMatchObject({ decided: 'Approved', approved: true })
    expect(told).toEqual([])
  })

  it('may follow a decision that was not one, and never another approval', async () => {
    ready()
    await decide({ decision: 'nothing' })
    await decide()
    expect(written()).toHaveLength(2)
    // Pressed again it is answered, never refused, so it leaves the screen it was pressed on.
    const already = {
      did: false,
      rev: rev(),
      said: 'Already decided on 1 December: it was approved.',
    }
    expect(await decide()).toEqual(already)
    expect(await decide({ decision: 'nothing' })).toEqual(already)
    expect(written()).toHaveLength(2)
  })
})

describe('closing it, with nothing to do', () => {
  it('is written down once as the person’s, approves nothing, and steers nobody', async () => {
    ready()
    expect(await decide({ decision: 'nothing' })).toMatchObject({
      said: 'Closed: nothing to do, and Tade was told.',
    })
    expect(written()[0]?.detail).toEqual({
      path: PATH,
      by: 'person',
      decided: 'Closed: nothing to do',
      via: 'inbox',
    })
    expect(approvedFrom(lines).size).toBe(0)
    expect(told).toEqual([])
  })

  it('is all that can be said of one with no file', async () => {
    say('document_ready', { produces: PATH, missing: true })
    await expect(decide()).rejects.toThrow('no file')
    await expect(decide({ decision: 'answer', said: 'x' })).rejects.toThrow('no file')
    expect(await decide({ decision: 'nothing' })).toMatchObject({ did: true })
  })
})

describe('answering it in words', () => {
  it('decides it as the person’s, in their words, and leaves the Inbox with nothing more to do', async () => {
    ready({ asked: 'A or B?' })
    expect(await decide({ decision: 'answer', said: ' The second one. ' })).toMatchObject({
      did: true,
      said: 'Decided, in your words: Tade tells its agent or queues what follows.',
    })
    expect(written().map((one) => one.detail)).toEqual([
      {
        path: PATH,
        by: 'person',
        decided: 'The second one.',
        said: 'The second one.',
        via: 'inbox',
        answered: true,
      },
    ])
    // Tade carries it out, told by the line itself; its agent is not told from here.
    expect(answers()).toEqual([])
    expect(told).toEqual([])
    expect(waitingDocuments(documentsHeld(lines), Date.now())).toEqual([])
  })

  it('is decided whether or not its agent is running, and only once', async () => {
    ready()
    agents = 0
    how = null
    await decide({ decision: 'answer', said: 'B' })
    expect(await decide({ decision: 'answer', said: 'C' })).toMatchObject({
      did: false,
      said: 'Already decided on 1 December. Your words were not added: say them to Tade if they change anything.',
    })
    expect(await decide({ decision: 'nothing' })).toMatchObject({
      did: false,
      said: 'Already decided on 1 December.',
    })
    expect(written()).toHaveLength(1)
  })
})

describe('what was read', () => {
  it('is what is decided about: written or decided since, it is refused with what is true', async () => {
    ready()
    const was = rev()
    ready()
    await expect(decide({ was })).rejects.toMatchObject({
      name: 'Moved',
      rev: rev(),
      told: expect.stringMatching(/^It was written again on 1 December, .*read it, then decide\.$/),
    })
    await decide({ decision: 'nothing' })
    await expect(decide({ was: 'd0.u' })).rejects.toMatchObject({ name: 'Moved', rev: rev() })
    expect(written()).toHaveLength(1)
  })

  it('is a document of that task, or there is nothing there', async () => {
    ready()
    for (const over of [{ name: 'other.md' }, { name: PATH }, { task: 'app/other' }]) {
      await expect(decide(over), JSON.stringify(over)).rejects.toMatchObject({ name: 'NotThere' })
    }
  })

  it('is decided about once, however many presses arrive together', async () => {
    ready()
    const one = acting()
    const call = {
      project: 'app',
      was: rev(),
      task: TASK,
      name: 'plan.md',
      decision: 'nothing',
      said: '',
    } as const
    const came = await Promise.allSettled([one.decide(call, FROM), one.decide(call, FROM)])
    expect(came.map((each) => each.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(written()).toHaveLength(1)
  })
})
