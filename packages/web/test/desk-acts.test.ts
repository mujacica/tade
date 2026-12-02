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
async function pressed(name: string, verb: string, typed = {}, status = 200) {
  const sent: { path: string; body: Record<string, unknown> }[] = []
  const ctx = {
    ask: async (_method: string, path: string, body: Record<string, unknown>) => {
      sent.push({ path, body })
      return { status, body: { ok: status === 200, said: 'said by the machine' } }
    },
    revOf: () => 7,
    sentence: () => 'said by the machine',
  }
  const came = await press(ctx, rowNamed(name), verb, typed)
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
    expect(standing(row, 'answer', DEVICE)).toEqual({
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
    const { sent, came } = await pressed('tax-rounding', 'answer', { allow: true })
    expect(sent).toEqual([])
    expect(came.ok).toBe(false)
  })

  it('says it was refused where it was', async () => {
    const { came } = await pressed('webhook-retries', 'stop', {}, 409)
    expect(came.ok).toBe(false)
    expect(came.said).not.toBe('')
  })
})
