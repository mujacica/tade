import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { headActs, press, standing } from '../src/assets/next/acts.js'
import { everyRow } from '../src/assets/next/folds.js'
import { pressOn } from '../src/assets/next/work-acts.js'
import { applyCopy, applySnapshot, emptyStore } from '../src/assets/store.js'
import { TROUBLES } from '../src/assets/trouble.js'
import { copyFrame } from '../src/copies.ts'
import { PROTOCOL_VERSION } from '../src/protocol.ts'
import { projector } from '../src/reading.ts'
import { deskCopies, deskInput } from './desk-world.ts'
import { fakeTade, noTade } from './fake-tade.ts'
import { NOW, reach } from './fixtures.ts'

afterEach(() => noTade())

// What the Desk offers to press, and what a press sends: over rows the machine
// really projects, so a verb it never offers is never drawn here.

const DEVICE = { device: 'dev_7f3a9c21' }
/** Tade's own answers that do not know whether it happened. */
const UNKNOWN = ['unsure', 'broke']

function rowNamed(name: string) {
  const store = emptyStore()
  applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
  for (const { machine, snapshot } of deskCopies()) {
    applyCopy(store, copyFrame({ v: PROTOCOL_VERSION, machine, kind: 'whole', snapshot }).data)
  }
  const row = everyRow(store).find((one) => one.name === name)
  if (row === undefined) throw new Error(`no row ${name}`)
  return row
}

/** What a press sent, and what the page said of it. */
async function pressed(name: string, verb: string, typed = {}, status = 200, command?: unknown) {
  const sent: { path: string; body: Record<string, unknown> }[] = []
  const ctx = {
    ask: async (_method: string, path: string, body: Record<string, unknown>) => {
      sent.push({ path, body })
      const error = status === 200 ? {} : { error: 'gone' }
      return { status, body: { ok: status === 200, said: 'said by the machine', ...error } }
    },
    revOf: () => 7,
    sentence: () => 'said by the machine',
  }
  const row = rowNamed(name)
  const { task } = row
  const asked =
    command === undefined || task === null
      ? row
      : { ...row, task: { ...task, approval: { ...task.approval, command } } }
  const came = await press(ctx, asked, verb, typed)
  return { sent, came }
}

describe('what may be pressed', () => {
  it('is what the row says can be done, in one order', () => {
    const acts = headActs(rowNamed('webhook-retries'), DEVICE)
    expect(acts.map((one) => one.word)).toEqual(['Done', 'Set aside', 'Stop'])
  })

  it('asks twice before what cannot be taken back, and only there', () => {
    const acts = headActs(rowNamed('webhook-retries'), DEVICE)
    expect(acts.filter((one) => one.sure === true).map((one) => one.verb)).toEqual(['done', 'stop'])
  })

  it('is nothing for a device that may not act', () => {
    const row = rowNamed('webhook-retries')
    for (const session of [null, { ...DEVICE, clear: true }]) {
      expect(headActs(row, session)).toEqual([])
      expect(standing(row, 'answer', session).kind).toBe('off')
    }
  })

  it('starts and pauses queued work through the queue', () => {
    const row = rowNamed('rate-limit-headers')
    const words = (state: unknown) =>
      headActs({ ...row, queued: { ...row.queued, state } }, DEVICE).map((one) => one.word)
    expect(words({ kind: 'waiting', on: [] })).toContain('Start when there is room')
    expect(words({ kind: 'waiting', on: [] })).toContain('Pause in queue')
    expect(words({ kind: 'paused' })).toContain('Resume in queue')
    expect(words({ kind: 'paused' })).not.toContain('Start when there is room')
  })

  it('is less on another machine with no Tade to ask, and says why', () => {
    const row = rowNamed('tax-rounding')
    expect(headActs(row, DEVICE).map((one) => one.verb)).toEqual(['park', 'stop'])
    expect(standing(row, 'steer', DEVICE)).toEqual({
      kind: 'no',
      why: 'Talking to Tade is turned off for this device, so this cannot be asked from here',
    })
    expect(standing({ ...row, up: false }, 'stop', DEVICE).why).toBe('cellar is not answering')
  })

  it('on another machine, offers what it takes only at its own screen through Tade', async () => {
    const tade = fakeTade()
    const row = rowNamed('tax-rounding')
    expect(standing(row, 'steer', DEVICE)).toMatchObject({
      kind: 'yes',
      via: 'tade',
      why: 'cellar takes it at its own screen, so it goes to Tade',
    })
    const sent: unknown[] = []
    const ctx = {
      ask: async (...asked: unknown[]) => sent.push(asked),
      revOf: () => 7,
      sentence: () => 'It said no',
    }
    const came = await press(ctx, row, 'steer', { said: 'use the second way' })
    expect(sent).toEqual([])
    expect(came).toMatchObject({ ok: true, handed: 'k1' })
    expect(tade.sent).toEqual([
      `From the Desk, on cellar, in ${row.project}: Tell ${row.id}: “use the second way”. cellar takes this only at its own screen, so please carry it there and tell me what came of it.`,
    ])
    // What that machine's outbox takes still goes there, never through Tade.
    await press(ctx, row, 'stop', {})
    expect(tade.sent).toHaveLength(1)
  })
})

describe('a press', () => {
  it('allows or denies the one approval that was on the screen', async () => {
    const { sent, came } = await pressed('webhook-retries', 'answer', { allow: true })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.path).toBe('/api/act/answer')
    expect(sent[0]?.body).toMatchObject({ approval: 'req_webhook-retries', allow: true, rev: 7 })
    expect(came.ok).toBe(true)
    const no = await pressed('webhook-retries', 'answer', { allow: false })
    expect(no.sent[0]?.body.allow).toBe(false)
    // Nothing said is never yes.
    expect((await pressed('webhook-retries', 'answer')).sent[0]?.body.allow).toBe(false)
  })

  it('goes to another machine through this one’s door', async () => {
    const { sent } = await pressed('tax-rounding', 'stop')
    expect(sent[0]?.path).toBe('/api/there/press')
    expect(sent[0]?.body).toMatchObject({ machine: 'cellar', verb: 'stop' })
  })

  it('sends nothing to another machine that it does not take from here', async () => {
    const { sent, came } = await pressed('tax-rounding', 'steer', { said: 'use round half even' })
    expect(sent).toEqual([])
    expect(came.ok).toBe(false)
  })

  it('says it was refused where it was', async () => {
    const { came } = await pressed('webhook-retries', 'stop', {}, 409)
    expect(came.ok).toBe(false)
    expect(came.said).not.toBe('')
  })
})

describe('an answer that is not Tade’s own', () => {
  const NOT_TADES: Record<string, Got> = {
    'no answer at all': { status: 0, body: null },
    'a 502 with a page in it': { status: 502, body: null },
    'a 502 with nothing in it': { status: 502, body: '' },
    'a 502 with words of its own': { status: 502, body: { error: 'Bad gateway', said: 'x' } },
    'a 503': { status: 503, body: null },
    'a 504': { status: 504, body: null },
    'a page where it is refused': { status: 403, body: null },
    'a yes that is somebody else’s page': { status: 200, body: null },
    'a yes that is not one of Tade’s': { status: 200, body: { ok: true } },
  }
  const ANSWERS = { status: 200, body: { did: true, said: 'stopping' } }
  const STALE = { status: 409, body: { error: 'stale', said: 'too old' } }

  type Got = { status: number; body: unknown }
  function door(...answers: Got[]) {
    const keys: unknown[] = []
    const ctx = {
      ask: async (_method: string, _path: string, body: Record<string, unknown>) => {
        keys.push(body.key)
        return answers.shift() ?? ANSWERS
      },
      revOf: () => keys.length,
      sentence: (answer: { body: { said?: string } | null }) => answer.body?.said ?? 'the page’s',
    }
    return { ctx, keys }
  }

  it('is not known to be a no: it may have been done, and it goes again only on a press', async () => {
    for (const name of ['webhook-retries', 'tax-rounding'])
      for (const [why, answer] of Object.entries(NOT_TADES)) {
        const { ctx, keys } = door(answer)
        const row = rowNamed(name)
        const came = await press(ctx, row, 'stop')
        expect(came, why).toMatchObject({ ok: false, lost: true })
        expect(came.said, why).toContain('may have been done already')
        expect(keys, why).toHaveLength(1)
        // The same press has the same key, and what was answered is another's.
        expect((await press(ctx, row, 'stop')).ok, why).toBe(name === 'webhook-retries')
        await press(ctx, row, 'park')
        expect(keys[1], why).toBe(keys[0])
        expect(keys[2], why).not.toBe(keys[0])
      }
  })

  it('is one of Tade’s where it refuses, whatever the status', async () => {
    for (const error of Object.keys(TROUBLES).filter((one) => !UNKNOWN.includes(one))) {
      const { ctx } = door({ status: 503, body: { error, said: 'no' } })
      const came = await press(ctx, rowNamed('webhook-retries'), 'stop')
      expect(came.ok, error).toBe(false)
      expect([came.lost, came.unsure], error).toEqual([undefined, undefined])
      expect(came.said, error).toContain('no')
    }
  })

  it('keeps its key while the machine refuses, until it says what came of it', async () => {
    const lost = { status: 502, body: null }
    const { ctx, keys } = door(lost, STALE, ANSWERS, ANSWERS)
    const row = rowNamed('webhook-retries')
    await press(ctx, row, 'stop')
    const no = await press(ctx, row, 'stop')
    expect(no).toEqual({ ok: false, lost: true, said: 'too old It may have been done before.' })
    expect((await press(ctx, row, 'stop')).ok).toBe(true)
    await press(ctx, row, 'stop')
    expect(new Set(keys.slice(0, 3)).size).toBe(1)
    expect(keys[3]).not.toBe(keys[0])
  })

  it('is told apart the same way for a whole project', async () => {
    const row = { name: 'app', desk: { queue: { rev: 'q1' } } }
    const host = { key: 'app', up: true, desk: row.desk, row, machine: '', project: 'app' }
    for (const [why, answer] of Object.entries(NOT_TADES)) {
      const { ctx, keys } = door(answer)
      const came = await pressOn(ctx, host, 'queues', { change: 'pause' })
      expect(came, why).toMatchObject({ ok: false, lost: true })
      await pressOn(ctx, host, 'queues', { change: 'pause' })
      expect(keys[1], why).toBe(keys[0])
    }
    const { ctx } = door(STALE)
    const came = await pressOn(ctx, host, 'queues', { change: 'pause' })
    expect(came).toEqual({ ok: false, said: 'too old' })
  })
})

describe('a command that is not shown whole', () => {
  const PARTS = {
    'cut short': { text: 'npm install und', notShown: 4 },
    'not sent': null,
    empty: { text: '', notShown: 0 },
  }

  it('is never allowed, whichever button or key asks', async () => {
    for (const [why, command] of Object.entries(PARTS)) {
      const { sent, came } = await pressed(
        'webhook-retries',
        'answer',
        { allow: true },
        200,
        command,
      )
      expect(sent, why).toEqual([])
      expect(came, why).toEqual({
        ok: false,
        said: 'Not all of it is shown here. Allow it at the machine.',
      })
    }
  })

  it('may still be denied', async () => {
    for (const command of Object.values(PARTS)) {
      const { sent } = await pressed('webhook-retries', 'answer', { allow: false }, 200, command)
      expect(sent[0]?.body.allow).toBe(false)
    }
  })

  // A list row has no press of its own, so the two-line cut has none beside it.
  it('has its presses in the pane alone, sent by the one press that asks', () => {
    const desk = join(import.meta.dirname, '..', 'src', 'assets', 'next')
    const files = readdirSync(desk).filter((name) => name.endsWith('.js'))
    const holding = (words: RegExp) =>
      files.filter((name) => words.test(readFileSync(join(desk, name), 'utf8')))
    expect(holding(/does\('answer'|Allow once/)).toEqual(['pane.js'])
    // Every other press is sent by `deliver`, but a comment's, which tells apart what came of it itself.
    expect(holding(/\/api\/act\//)).toEqual(['acts.js', 'tree-say.js'])
    expect(readFileSync(join(desk, 'plain-screen.js'), 'utf8')).not.toContain("answer'")
    expect(readFileSync(join(desk, 'work-acts.js'), 'utf8')).not.toContain("answer'")
    expect(readFileSync(join(desk, 'tree-say.js'), 'utf8')).not.toContain("answer'")
  })

  it('is cut in the list only where the row is a link, with no button on it', () => {
    const list = readFileSync(
      join(import.meta.dirname, '..', 'src', 'assets', 'next', 'list.js'),
      'utf8',
    )
    expect(list).toContain("'is-command'")
    expect(list).not.toMatch(/acts\.js|sureButton|pane\.allow/)
  })
})
