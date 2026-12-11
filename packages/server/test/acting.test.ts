import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EventInput, TadeEvent } from '@tade/core/events'
import { taskDir } from '@tade/core/home'
import { NO_PROOFS } from '@tade/protocol/serve'
import type { WebActing } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { NOT_ON_THE_SERVER_YET, ServerActs, serverTaskRev } from '../src/acting.ts'

// The acts a device may ask of the server, in process: park is the one that
// runs; every other verb is refused in words, and so is one that needs a
// passkey on the press where nothing sets its ceremony (`proving.ts`, held in
// `link.test.ts` over `tade/1`).

const me = { user: 'u_1', device: '0123456789abcdef' }
let n = 0
const key = () => `k${String(++n).padStart(16, '0')}`

async function acts(): Promise<{ home: string; acts: ServerActs; lines: EventInput[] }> {
  const home = tmp('tade-server-acts-')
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
  const opened = await ServerActs.open({ home, epoch: 'e1', append, tell: () => {} })
  return { home, acts: opened, lines }
}

describe('what a device may ask the server to do', () => {
  it('parks a task once, says so in the journal, and refuses a screen that is out of date', async () => {
    const { home, acts: server, lines } = await acts()
    const was = (await serverTaskRev(home, 'pay/fix'))!
    const parked = await server.act(me, 'park', {
      task: 'pay/fix',
      was,
      key: key(),
      rev: 0,
      parked: true,
    })
    expect(parked).toMatchObject({ refused: null, again: false, outcome: { did: true } })
    expect(lines).toEqual([
      expect.objectContaining({
        type: 'web_did',
        task: 'pay/fix',
        detail: expect.objectContaining({ verb: 'park', parked: true }),
      }),
    ])
    const stale = await server.act(me, 'park', {
      task: 'pay/fix',
      was,
      key: key(),
      rev: 0,
      parked: false,
    })
    expect(stale.outcome).toMatchObject({ did: false })
    const gone = await server.act(me, 'park', {
      task: 'pay/gone',
      was,
      key: key(),
      rev: 0,
      parked: true,
    })
    expect(gone.outcome).toMatchObject({ did: false })
  })

  it('refuses in words a verb it has not got, one it does not run yet, one that needs a passkey, and a reused key', async () => {
    const { home, acts: server } = await acts()
    const was = (await serverTaskRev(home, 'pay/fix'))!
    expect(await server.act(me, 'fly', {})).toMatchObject({ refused: 'there is no verb fly' })
    expect(await server.act(me, 'park', { nonsense: true })).toMatchObject({ refused: 'malformed' })
    const stop = await server.act(me, 'stop', {
      task: 'pay/fix',
      was,
      key: key(),
      rev: 0,
      confirm: true,
    })
    expect(stop.outcome).toMatchObject({ did: false, said: NOT_ON_THE_SERVER_YET })
    const comment = await server.act(me, 'comment', {
      project: 'pay',
      was,
      key: key(),
      rev: 0,
      review: 12,
      thread: 't1',
      as: 'a-reviewer',
      words: 'looks right',
    })
    // With nothing to set a ceremony, a verb that asks for the passkey is refused, never run without it.
    expect(comment.refused).toBe(NO_PROOFS)
    const once = key()
    await server.act(me, 'park', { task: 'pay/fix', was, key: once, rev: 0, parked: true })
    expect(
      await server.act(me, 'park', { task: 'pay/fix', was, key: once, rev: 0, parked: false }),
    ).toMatchObject({
      refused: 'that key was used for a different act',
    })
  })

  it('asks for the passkey on the very press of a verb the away view wants it fresh for', async () => {
    // A device's session is its key's bearer token, with no passkey use behind
    // it to be minutes old: so `set` and `update` (`fresh`) ask as `proof` ones do.
    const home = tmp('tade-server-acts-')
    const proved: string[] = []
    const prove = async (_asker: unknown, act: string, proof?: { ceremony: string }) => {
      proved.push(act)
      return proof?.ceremony === 'pressed' ? null : 'that one asks for your passkey'
    }
    const server = await ServerActs.open({
      home,
      epoch: 'e1',
      append: async (line) => ({ ...line, seq: 1 }) as unknown as TadeEvent,
      tell: () => {},
      prove,
    })
    const ran: string[] = []
    const acting = new Proxy({} as WebActing, {
      get: (_target, name) => async () => {
        ran.push(String(name))
        return { did: true, rev: 'r2', said: 'done' }
      },
    })
    server.hold(me.user, acting)
    const set = { machine: 'here', was: 'r1', rev: 0, setting: 'agents.commit', value: 'never' }
    const update = { machine: 'here', was: 'r1', rev: 0, what: 'check' }
    expect(await server.act(me, 'set', { ...set, key: key() })).toMatchObject({
      outcome: null,
      refused: 'that one asks for your passkey',
    })
    expect(await server.act(me, 'update', { ...update, key: key() })).toMatchObject({
      outcome: null,
      refused: 'that one asks for your passkey',
    })
    expect(ran).toEqual([])
    const done = await server.act(me, 'set', { ...set, key: key() }, { ceremony: 'pressed' })
    expect(done).toMatchObject({ refused: null, outcome: { did: true } })
    expect(ran).toEqual(['set'])
    expect(proved).toHaveLength(3)
    // A verb that wants neither is never asked for one.
    await server.act(me, 'park', { task: 'pay/fix', was: 'r1', key: key(), rev: 0, parked: true })
    expect(proved).toHaveLength(3)
  })
})
