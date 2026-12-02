import { type Answer, type Held, LinkError, type RemoteLink } from '@tade/remotes-core'
import { makeScriptedLink, type ScriptedRemote } from '@tade/remotes-scripted'
import { type AnswerThere, mintOwner } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { answerableIn, answersThereFor } from '../../src/wire/answer-there.ts'
import {
  answerThere,
  closeAll,
  DEVICE,
  machine,
  paired,
  projectionOf,
  waitFor,
} from './away-harness.ts'
import { until } from './harness.ts'

// The window's half of a command answered on another machine: what is sent
// over the link, that one press has one key however often it is asked, and
// what is said of it — done, not done, or not known.

const closing: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close()
  await closeAll()
})

const ANSWER: AnswerThere = {
  machine: 'vps',
  task: 'tade/door',
  was: 'p0.areq_1',
  approval: 'req_1',
  allow: true,
  key: 'one-press-one-key-0001',
  device: '0123456789abcdef',
}

type Sent = { path: string; body: Record<string, unknown> }
/** A link whose answers are the ones given, in order, and what was sent over it. */
function link(...answers: (Answer | LinkError)[]) {
  const sent: Sent[] = []
  let rev = 4
  const held = () => [
    { remote: 'vps', projection: { tasks: [], fresh: { rev: rev++ } } } as unknown as Held,
  ]
  const one = {
    request: async (_machine: string, path: string, body: Record<string, unknown>) => {
      sent.push({ path, body })
      const next = answers.shift() ?? new LinkError('failed', 'it hung')
      if (next instanceof LinkError) throw next
      return next
    },
  } as unknown as RemoteLink
  const within = (ms: number) =>
    answersThereFor({
      reach: (name) => (name === 'vps' ? { link: one, live: true } : null),
      held,
      here: () => 'hub',
      within: ms,
    })
  // `there` has no time for a second try; `long` has.
  return { there: within(50), long: within(10_000), sent }
}
const said = (status: number, body: Record<string, unknown>): Answer => ({ status, body }) as Answer

describe('one answer sent to another machine', () => {
  it('is that machine’s own answer, with the approval’s id, the key and who pressed', async () => {
    const { there, sent } = link(said(200, { did: true, rev: 'r', said: 'allowed Bash' }))
    expect(await there.send(ANSWER)).toEqual({ came: 'done', said: 'vps: allowed Bash' })
    expect(sent).toEqual([
      {
        path: '/api/act/answer',
        body: {
          task: 'tade/door',
          was: 'p0.areq_1',
          key: ANSWER.key,
          rev: 4,
          approval: 'req_1',
          allow: true,
          pressed: { machine: 'hub', device: '0123456789abcdef' },
        },
      },
    ])
  })

  it('is not done where that machine refused it, in its own words', async () => {
    const table: [Answer, string][] = [
      [said(409, { error: 'gone', said: 'something changed' }), 'vps: something changed'],
      [said(403, { error: 'locked', said: 'acting is off' }), 'vps: acting is off'],
      [said(400, { error: 'malformed', said: 'x' }), 'vps did not take it. Update Tade there.'],
      [said(200, { did: false, said: 'nothing to do' }), 'vps: nothing to do'],
    ]
    for (const [answer, words] of table) {
      const { there, sent } = link(answer)
      expect(await there.send(ANSWER)).toEqual({ came: 'not', said: words })
      expect(sent).toHaveLength(1)
    }
    const { there } = link(said(404, { error: 'no_such' }))
    expect((await there.send(ANSWER)).came).toBe('not')
  })

  it('is not done where nothing can have left here', async () => {
    const { there } = link(new LinkError('failed', 'no link', false))
    expect(await there.send(ANSWER)).toEqual({
      came: 'not',
      said: 'no link, so nothing was done there.',
    })
  })

  it('is not known where it may have arrived, and says so', async () => {
    const first = [
      new LinkError('failed', 'it hung'),
      said(502, {}),
      said(409, { error: 'unsure' }),
    ]
    for (const one of first) {
      const { there } = link(one)
      expect(await there.send(ANSWER)).toEqual({
        came: 'unknown',
        said: 'vps has not said what came of it. It may have been done there, so it is not sent again.',
      })
    }
  })

  it('asks about a lost one with the same key, and never calls it refused at the door', async () => {
    const lost = new LinkError('failed', 'cut')
    const held = link(lost, said(200, { did: true, said: 'allowed Bash' }))
    expect(await held.long.send(ANSWER)).toMatchObject({ came: 'done' })
    expect(held.sent.map((one) => one.body.key)).toEqual([ANSWER.key, ANSWER.key])
    // Its own revision is read again each time, so an old picture is not refused for ever.
    expect(held.sent[0]?.body.rev).not.toBe(held.sent[1]?.body.rev)
    const away = link(lost, said(401, { error: 'unpaired' }))
    expect(await away.long.send(ANSWER)).toMatchObject({ came: 'unknown' })
  })
})

describe('which machines', () => {
  it('are the ones this machine holds a link to, as it stands', () => {
    const { there } = link()
    expect(there.at('vps')).toEqual({ live: true, tasks: [] })
    expect(there.at('laptop')).toBeNull()
  })

  it('are marked for the page only where the link is up and this one’s own', () => {
    const row = (name: string, way: 'to' | 'from') => ({
      name,
      way,
      state: 'up' as const,
      since: 1,
    })
    const { there } = link()
    expect(
      answerableIn([row('vps', 'to'), row('vps', 'from'), row('laptop', 'from')], there).map(
        (one) => one.answers,
      ),
    ).toEqual([true, undefined, undefined])
    const down = { at: () => ({ live: false, tasks: [] }) }
    expect(answerableIn([row('vps', 'to')], down)[0]?.answers).toBeUndefined()
  })
})

/** Two real windows: a hub with a phone paired, linked as owner to a machine whose agent waits. */
async function two() {
  const far = await machine()
  await far.away.open()
  far.running(far.task)
  far.waiting(far.task, 'req_1', 'Bash')
  await far.refresh()
  const session = await mintOwner(far.home, { port: far.port, label: 'hub', from: '' }, Date.now())
  let up = true
  const remote: ScriptedRemote = {
    get port() {
      return up ? far.port : 1
    },
    pair: () => Promise.reject(new Error('paired already')),
    revoke: async () => {},
  }
  const link = makeScriptedLink({ home: far.home, remotes: new Map([['vps', remote]]) })
  closing.push(() => link.shutdown())
  link.open({ name: 'vps', address: 'vps', tade: 'tade', session })
  const heldOf = () => link.held('vps')
  await until('the link to come up', () => {
    link.beat(Date.now())
    return heldOf()?.link.kind === 'live' && heldOf()?.projection !== null
  })
  const hub = await machine({
    machines: {
      heard: () => {},
      rows: () => [{ name: 'vps', way: 'to', state: 'up', since: Date.now() }],
      host: () => null,
    },
    answersThere: answersThereFor({
      reach: (name) =>
        name === 'vps' ? { link, live: up && heldOf()?.link.kind === 'live' } : null,
      held: () => [heldOf()].filter((one) => one !== null),
      here: () => 'hub',
      within: 4_000,
    }),
  })
  await paired(hub.home, hub.port)
  await hub.away.open()
  await hub.refresh()
  const row = () => heldOf()?.projection?.tasks.find((one) => one.id === far.task)
  let made = 0
  const body = (over: Record<string, unknown> = {}) => {
    made += 1
    return {
      machine: 'vps',
      answer: {
        task: far.task,
        was: row()?.rev ?? '',
        key: `desk${String(made).padStart(10, '0')}`,
        rev: 0,
        approval: 'req_1',
        allow: true,
        ...over,
      },
    }
  }
  return {
    far,
    hub,
    body,
    owner: session.device,
    cut: () => {
      up = false
    },
  }
}

describe('two machines', () => {
  it('allows the command there, once, and its journal says who answered and from where', async () => {
    const { far, hub, body, owner } = await two()
    const one = body()
    const answer = await answerThere(hub.port, one)
    expect(answer).toMatchObject({ status: 200, body: { came: 'done', said: 'vps: allowed Bash' } })
    expect((await answerThere(hub.port, one)).body.came).toBe('done')
    expect(far.decided).toEqual([{ run: far.task, requestId: 'req_1', allow: true }])
    const there = (await waitFor(far.client, 'web_did')).at(-1)
    expect(there?.task).toBe(far.task)
    expect(there?.detail).toMatchObject({
      device: owner,
      tool: 'answer',
      state: 'allowed',
      why: 'done',
      via: `device ${DEVICE} on hub`,
    })
    // And here, beside it, with no task of this machine's on the line.
    const here = (await waitFor(hub.client, 'web_did'))[0]
    expect(here?.task).toBeNull()
    expect(here?.detail).toMatchObject({ device: DEVICE, machine: 'vps', about: far.task })
  })

  it('refuses it there where the approval is not the one it holds, and tells the agent nothing', async () => {
    const { far, hub, body } = await two()
    const stale = body()
    far.answered('req_1')
    far.waiting(far.task, 'req_2')
    far.decided.length = 0
    // The hub still holds the old row, so it sends it, and that machine says no.
    const answer = await answerThere(hub.port, stale)
    expect(answer.body.came).toBe('not')
    expect(far.decided).toEqual([])
  })

  it('denies it there with who denied it, for the agent to read', async () => {
    const { far, hub, body, owner } = await two()
    await answerThere(hub.port, body({ allow: false }))
    expect(far.decided[0]).toMatchObject({
      allow: false,
      reason: `denied from device ${owner}, for device ${DEVICE} on hub`,
    })
  })

  it('sends nothing where the link is down', async () => {
    const { far, hub, body, cut } = await two()
    cut()
    expect((await answerThere(hub.port, body())).body).toEqual({
      came: 'not',
      said: 'vps is not linked now, so nothing was sent.',
    })
    expect(far.decided).toEqual([])
  })
})

describe('what the page is offered', () => {
  it('is the press on a linked machine, for the person’s own device and no other machine', async () => {
    const { hub, cut } = await two()
    const owner = await mintOwner(hub.home, { port: hub.port, label: 'mac', from: '' }, Date.now())
    await hub.refresh()
    const offered = (device: string) => projectionOf(hub, device).machines[0]?.answers
    expect(offered(DEVICE)).toBe(true)
    expect(offered(owner.device)).toBeUndefined()
    cut()
    await hub.refresh()
    expect(offered(DEVICE)).toBeUndefined()
  })
})
