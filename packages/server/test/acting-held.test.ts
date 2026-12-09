import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EventInput, TadeEvent } from '@tade/core/events'
import { taskDir } from '@tade/core/home'
import { Moved, NotOffered, NotThere, type WebActing } from '@tade/web'
import { expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { NOT_ON_THE_SERVER_YET, ServerActs, serverTaskRev } from '../src/acting.ts'

// A user's own Tade holding the server (`@tade/cli`'s `server-tade.ts`): while
// it does, their devices' verbs are its acting half's — the same verbs the away
// view runs over the agents, the queue and the checks — and only theirs; let
// go, and the server answers in words again. The receipts stay the server's, so
// a press sent twice runs once whoever runs it.

const me = { user: 'u_1', device: '0123456789abcdef' }
const somebody = { user: 'u_2', device: 'fedcba9876543210' }

it('hands a user’s verbs to their own Tade while it holds the server, and nobody else’s', async () => {
  const home = tmp('tade-server-held-')
  const dir = taskDir(home, 'pay/fix')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'task.yaml'),
    'id: pay/fix\nproject: pay\nintent_spoken: fix it\ncreated: 2026-12-09T08:00:00.000Z\nparked: false\n',
  )
  const lines: EventInput[] = []
  const append = async (line: EventInput) => {
    lines.push(line)
    return { ...line, seq: lines.length } as unknown as TadeEvent
  }
  const acts = await ServerActs.open({ home, epoch: 'e1', append, tell: () => {} })
  const ran: Array<[string, unknown]> = []
  // The acting half, as the heart's answers it: every verb a call, recorded.
  const yours = new Proxy({} as WebActing, {
    get: (_, verb: string) =>
      verb === 'unlocked'
        ? () => true
        : async (call: unknown) => {
            ran.push([verb, call])
            return { did: true, rev: 'r2', said: `${verb} done by your Tade` }
          },
  })
  const was = (await serverTaskRev(home, 'pay/fix'))!
  const stop = (key: string) => ({ task: 'pay/fix', was, key, rev: 0, confirm: true })

  const letGo = acts.hold('u_1', yours)
  const held = await acts.act(me, 'stop', stop('k0000000000000001'))
  expect(held.outcome).toMatchObject({ did: true, said: 'stop done by your Tade' })
  // The same press again is answered from its receipt, and runs nothing twice.
  await acts.act(me, 'stop', stop('k0000000000000001'))
  expect(ran.map(([verb]) => verb)).toEqual(['stop'])
  // Somebody else's device never reaches the Tade that is not theirs.
  const theirs = await acts.act(somebody, 'stop', stop('k0000000000000002'))
  expect(theirs.outcome).toMatchObject({ did: false, said: NOT_ON_THE_SERVER_YET })
  expect(ran).toHaveLength(1)

  letGo()
  const after = await acts.act(me, 'stop', stop('k0000000000000003'))
  expect(after.outcome).toMatchObject({ did: false, said: NOT_ON_THE_SERVER_YET })
  expect(ran).toHaveLength(1)
})

it('answers a press its Tade refuses as moved or not there, once per key, as the away view does', async () => {
  const home = tmp('tade-server-held-')
  const lines: EventInput[] = []
  const append = async (line: EventInput) => {
    lines.push(line)
    return { ...line, seq: lines.length } as unknown as TadeEvent
  }
  const acts = await ServerActs.open({ home, epoch: 'e1', append, tell: () => {} })
  let refuse: Error = new Moved('nightly was paused since that screen was drawn', 's1.n1')
  let ran = 0
  const yours = new Proxy({} as WebActing, {
    get: (_, verb: string) =>
      verb === 'unlocked'
        ? () => true
        : async () => {
            ran += 1
            throw refuse
          },
  })
  acts.hold('u_1', yours)
  const clock = (key: string) => ({
    project: 'pay',
    was: 's0.n0',
    clock: 'nightly',
    change: 'pause',
    key,
    rev: 0,
  })
  const moved = await acts.act(me, 'clock', clock('k0000000000000011'))
  expect(moved).toMatchObject({
    refused: null,
    outcome: { did: false, rev: 's1.n1', said: 'nightly was paused since that screen was drawn' },
  })
  // Kept by its key: asked again, the same answer, and nothing runs twice.
  expect(await acts.act(me, 'clock', clock('k0000000000000011'))).toMatchObject({
    again: true,
    outcome: moved.outcome,
  })
  expect(ran).toBe(1)
  refuse = new NotThere('pay has no schedule called nightly')
  expect((await acts.act(me, 'clock', clock('k0000000000000012'))).outcome).toMatchObject({
    did: false,
    rev: 'gone',
  })
  // What its Tade cannot do is said in its own words, not as a fault.
  refuse = new NotOffered('its checks are running already')
  expect((await acts.act(me, 'clock', clock('k0000000000000013'))).refused).toBe(
    'its checks are running already',
  )
})
