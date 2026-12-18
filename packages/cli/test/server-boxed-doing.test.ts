import type { LaneDoing } from '@tade/protocol/node'
import { expect, it } from 'vitest'
import { boxedDoing } from '../src/server-tade.ts'

// What a node told of a boxed agent is read before anything believes it: what
// it left running past its turn is carried as its node said it, and a kind this
// Tade does not know — a newer node's — is none it can say, never nothing running.
// What an older node says is up in its lane (`inLane`) is taken and ignored.

const told: LaneDoing = {
  task: 'demo/one',
  run: 'r_00000001',
  startedAt: 1,
  turn: 'idle',
  inLane: null,
  did: [],
  ends: [],
}

it('carries what a boxed agent left running as its node told it', () => {
  const background = [
    { kind: 'command', id: 'b1', until: null },
    { kind: 'wakeup', id: 'w1', until: 9_000 },
  ]
  expect(boxedDoing({ ...told, background }).background).toEqual(background)
})

it('says nothing where its node said nothing, or a kind it does not know', () => {
  expect('background' in boxedDoing(told)).toBe(false)
  const unknown = [{ kind: 'séance', id: 's1', until: null }]
  expect('background' in boxedDoing({ ...told, background: unknown })).toBe(false)
})

it('takes what an older node says is up in its lane, and reads none of it', () => {
  const older = { ...told, inLane: { id: 'q1', kind: 'question', says: 'Which?', pressable: true } }
  expect(boxedDoing(older)).toEqual(boxedDoing({ ...told, inLane: null }))
  expect('inLane' in boxedDoing(older)).toBe(false)
})
