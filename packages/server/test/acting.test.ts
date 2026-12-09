import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EventInput, TadeEvent } from '@tade/core/events'
import { taskDir } from '@tade/core/home'
import { NO_PROOFS } from '@tade/protocol/serve'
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
})
