import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { headActs, press, standing } from '../src/assets/next/acts.js'
import { everyRow } from '../src/assets/next/folds.js'
import { applyCopy, applySnapshot, emptyStore } from '../src/assets/store.js'
import { copyFrame } from '../src/copies.ts'
import { PROTOCOL_VERSION } from '../src/protocol.ts'
import { projector } from '../src/reading.ts'
import { deskCopies, deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

// What the Desk offers to press, and what a press sends: over rows the machine
// really projects, so a verb it never offers is never drawn here.

const DEVICE = { device: 'dev_7f3a9c21' }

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
      return { status, body: { ok: status === 200, said: 'said by the machine' } }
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

  it('is less on another machine, and says why', () => {
    const row = rowNamed('tax-rounding')
    expect(headActs(row, DEVICE).map((one) => one.verb)).toEqual(['park', 'stop'])
    expect(standing(row, 'steer', DEVICE)).toEqual({
      kind: 'no',
      why: 'cellar takes that at its own screen, or ask Tade',
    })
    expect(standing({ ...row, up: false }, 'stop', DEVICE).why).toBe('cellar is not answering')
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
    // The queue's own presses go their own way, and an answer is not one of them.
    expect(holding(/\/api\/act\//)).toEqual([
      'acts.js',
      'plain-screen.js',
      'tree-say.js',
      'work-acts.js',
    ])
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
