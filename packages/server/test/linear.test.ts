import type { TadeEvent } from '@tade/core/events'
import type { ConversationRef } from '@tade/integrations-core'
import { until } from '@tade/integrations-core/conformance'
import { FakeLinear, ORG, PERSON, STRANGER } from '@tade/integrations-linear/fake'
import type { ConversationId } from '@tade/protocol/frames'
import type { LaneDoing } from '@tade/protocol/node'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { Acted } from '../src/acting.ts'
import { INTEGRATION_ENV, integrationsFrom } from '../src/integrations.ts'
import { Server } from '../src/server.ts'
import { QUIET_MARGIN_MS, type Review, Surfaces } from '../src/surfaces.ts'

// Linear agent sessions, two-way (design §8.2), through the server: a
// delegation or a mention verified at the server's one door and heard as the
// owner's turn, answered in the session; a task made in it keeping the session
// — its plan as the session's plan, its issue moved to started, its agent's
// question asked with Linear's options, its pull request linked, Stop, and its
// end said. Against the fake Linear, never a real workspace or token.

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

const PERSON_ID = `linear:${ORG}:${PERSON}`

/** The owner's Tade, as far as a surface sees it: each thing the person says is a turn that answers. */
function ownersTade(s: Server, turn: (text: string) => Promise<string | null>) {
  const held = s.turns.hold('u_1', async () => true)
  const conversation = 'orchestrator:u_1' as ConversationId
  let chain = Promise.resolve()
  const unheard = s.conversations.onSaid((event, text) => {
    if (event.detail.conversation !== conversation) return
    const surface = String(event.detail.surface)
    chain = chain.then(async () => {
      held.moved(true)
      await until('the turn written', () => s.turns.inFlight(conversation) !== null)
      const answer = await turn(text)
      if (answer !== null)
        await s.conversations.reply(conversation, answer, {
          author: 'orchestrator:u_1',
          for: 'u_1',
          surface,
        })
      held.moved(false)
    })
  })
  open.push({
    close: async () => {
      unheard()
      await chain
      await held.release()
    },
  })
}

const lines = (s: Server, type: TadeEvent['type']) => s.journal.read({ types: [type] })

describe('Linear over the door', () => {
  it('hears a delegation the door verified as the owner’s turn, about its issue, and answers in the session', async () => {
    const fake = await new FakeLinear().start()
    open.push({ close: () => fake.close() })
    const s = await Server.open({
      home: tmp('tade-linear-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    open.push(s)
    ownersTade(s, async (text) => `Read: ${text.split('\n')[0]}`)
    s.holdHooks({
      secret: (source) => (source === 'linear' ? fake.signing : null),
      match: async () => [],
      wake: () => {},
    })
    fake.webhook = `http://127.0.0.1:${s.port}/hooks/linear`
    await s.surfaces.add(fake.integration())

    // Nobody linked: a proposal for the owner, asked in the session, and nothing runs.
    const stranger = await fake.mention('deploy everything', STRANGER)
    const theirs: ConversationRef = {
      integration: 'linear',
      place: stranger.issue.id,
      thread: stranger.id,
    }
    await until('the proposal', () => fake.shownIn(theirs).length === 1)
    expect(fake.shownIn(theirs)[0]?.text).toContain('asked for something here')
    expect(fake.shownIn(theirs)[0]?.text).toContain(
      `tade server people link linear ${ORG}:${STRANGER}`,
    )
    // Asked, so the owner answers it with a reply naming an option: Linear has no buttons.
    expect(fake.activitiesIn(theirs).at(-1)?.type).toBe('elicitation')
    expect(await lines(s, 'said')).toEqual([])

    await s.linkIdentity('u_1', PERSON_ID)
    const session = await fake.delegate('Refunds double-charge', 'Seen twice this week on retries.')
    const at: ConversationRef = {
      integration: 'linear',
      place: session.issue.id,
      thread: session.id,
    }
    await until('the answer', () =>
      fake.shownIn(at).some((one) => one.text.startsWith('Read: Linear issue ENG-')),
    )
    // Seen at once, in Linear's ten seconds: a thought gone with the answer.
    expect(fake.activitiesIn(at).map((one) => [one.type, one.ephemeral])).toEqual([
      ['thought', true],
      ['response', false],
    ])
    const [said] = await lines(s, 'said')
    expect(said?.detail).toMatchObject({
      conversation: 'orchestrator:u_1',
      surface: `linear:${session.issue.id}/${session.id}`,
    })
    expect(String(said?.detail.text)).toContain('Seen twice this week on retries.')
    // The same delivery again: said once.
    await fake.again()
    await s.surfaces.settled()
    expect(await lines(s, 'said')).toHaveLength(1)
  })
})

/** The surfaces over a server's conversations, with Linear, the acts, the agents and the forge scripted. */
async function session() {
  const fake = await new FakeLinear().start()
  open.push({ close: () => fake.close() })
  const s = await Server.open({
    home: tmp('tade-linear-'),
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
  })
  open.push(s)
  const acted: Array<{ verb: string; body: Record<string, unknown> }> = []
  const doings = new Set<(task: string, now: LaneDoing | null) => void>()
  let review: Review | null = null
  let ahead = 0
  const surfaces = new Surfaces({
    clock: () => Date.now() + ahead,
    append: (input) => s.append(input),
    subscribe: (listener, types) => s.journal.subscribe(listener, { types: [...types] }),
    conversations: s.conversations,
    turns: s.turns,
    act: async (_asker, verb, body): Promise<Acted> => {
      acted.push({ verb, body: body as Record<string, unknown> })
      return {
        outcome: { did: true, rev: 'r2', said: 'done' } as Acted['outcome'],
        again: false,
        refused: null,
      }
    },
    was: () => 'r1',
    people: () => s.users,
    doings: (listener) => {
      doings.add(listener)
      return () => doings.delete(listener)
    },
    lines: (types, task) => s.journal.range({ where: { types, task }, order: 'asc', limit: 100 }),
    origin: () => 'https://next.tade.example',
    reviewOf: async () => review,
    trouble: () => {},
  })
  surfaces.start()
  open.push(surfaces)
  ownersTade(s, async () => {
    await s.append({
      type: 'task_created',
      actor: 'orchestrator:u_1',
      for: 'u_1',
      task: 'pay/fix',
      detail: { intent_spoken: 'fix the double charge' },
    })
    return 'On it.'
  })
  await s.linkIdentity('u_1', PERSON_ID)
  const integration = fake.integration()
  await surfaces.add(integration)
  // Nothing listens: what the door would hand on once verified is read here as it would.
  const hear = async (made: Promise<unknown>) => {
    await made
    surfaces.heard(integration.read(JSON.stringify(fake.last)).envelopes)
  }
  const one = fake.mention('fix the double charge')
  await hear(one)
  const opened = await one
  const at: ConversationRef = { integration: 'linear', place: opened.issue.id, thread: opened.id }
  await until('the plan', () => fake.planIn(at) !== null)
  const tell = (now: Partial<LaneDoing>) => {
    for (const listener of doings)
      listener('pay/fix', {
        task: 'pay/fix',
        run: 'r',
        startedAt: 0,
        turn: 'running',
        inLane: null,
        did: [],
        ends: [],
        ...now,
      })
  }
  return {
    s,
    fake,
    surfaces,
    at,
    acted,
    tell,
    hear,
    found: (one: Review) => {
      review = one
    },
    /** Move the surfaces' clock on, as if this long went by with nothing said. */
    later: (ms: number) => {
      ahead += ms
    },
  }
}

describe('a task in a Linear session', () => {
  it('keeps its plan as the session’s, moves its issue to started, links its pull request, and says its end', async () => {
    const { s, fake, surfaces, at, tell, found } = await session()
    const plan = () => fake.planIn(at)?.map((one) => one.state)
    expect(plan()).toEqual(['doing', 'pending', 'pending'])
    expect(fake.planIn(at)?.[0]?.content).toBe('Start `pay/fix`')
    // The plan message is a thought, the answer a response: nothing is edited, so nothing doubles.
    await surfaces.settled()
    // The turn's answer comes on its own time, which `settled` does not wait for: wait on it.
    await until('the answer', () => fake.shownIn(at).some((one) => one.text === 'On it.'))
    const said = fake.shownIn(at).map((one) => one.text)
    expect(said.some((one) => one.startsWith('On it — `pay/fix` in pay.'))).toBe(true)
    expect(said).toContain('On it.')
    expect(fake.stateOf(at.place)).toBe('unstarted')

    await s.append({ type: 'box_started', actor: 'system', for: 'u_1', task: 'pay/fix' })
    await until('started', () => fake.stateOf(at.place) === 'started')
    await until('the plan working', () => plan()?.[1] === 'doing')
    expect(fake.sessions.get(at.thread)?.issue.stateId).toBe('state-doing')

    // A turn of its agent ends with a review open for its branch: linked, once.
    tell({ ends: [] })
    found({ url: 'https://github.com/o/pay/pull/7', title: 'Await the ledger write' })
    tell({ ends: [{ at: 1, status: 'ok' }] })
    await until('the link', () =>
      fake.linksIn(at).some((one) => one.url === 'https://github.com/o/pay/pull/7'),
    )
    expect(fake.linksIn(at).map((one) => one.label)).toEqual(['Open in Tade', 'Pull request'])
    await until('the plan naming it', () =>
      fake.planIn(at)?.[2]?.content.includes('https://github.com/o/pay/pull/7'),
    )

    await s.append({
      type: 'task_done',
      actor: 'agent:pay/fix',
      for: 'u_1',
      task: 'pay/fix',
      detail: { by: 'agent', summary: 'Awaited the ledger write.' },
    })
    await until('its end', () => fake.shownIn(at).some((one) => one.text.startsWith('✅')))
    const done = fake.activitiesIn(at).find((one) => one.body.startsWith('✅'))
    expect(done?.type).toBe('response')
    expect(done?.body).toContain('Pull request: https://github.com/o/pay/pull/7')
    expect(plan()).toEqual(['done', 'done', 'done'])
    expect(fake.progressIn(at)).toBe('idle')
    expect(fake.linksIn(at)).toHaveLength(2)
  })

  it('asks its agent’s question with Linear’s options, and the picked one answers it', async () => {
    const { fake, at, acted, tell, hear } = await session()
    tell({
      inLane: {
        id: 'q1',
        kind: 'question',
        says: 'Is the backoff 2 s or 5 s?',
        tool: null,
        questions: [
          {
            ask: 'Is the retry backoff in prod 2 s or 5 s?',
            header: null,
            many: false,
            options: [
              { label: '2 s', detail: null },
              { label: '5 s', detail: null },
            ],
          },
        ],
        pressable: true,
        why: null,
      },
    })
    await until('the question', () =>
      fake.activitiesIn(at).some((one) => one.type === 'elicitation'),
    )
    const asked = fake.activitiesIn(at).find((one) => one.type === 'elicitation')!
    expect(asked.body).toContain('pay/fix asks: Is the retry backoff in prod 2 s or 5 s?')
    expect(asked.options.map((one) => one.label)).toEqual(['2 s', '5 s'])
    await until('the plan waiting', () =>
      fake.planIn(at)?.[1]?.content.startsWith('Wait for your answer'),
    )
    expect(fake.progressIn(at)).toBe('idle')
    await hear(fake.choose(asked.id, 'pay/fix|q1|1'))
    await until('the answer', () => acted.length === 1)
    expect(acted[0]).toMatchObject({ verb: 'reply', body: { asked: 'q1', picks: [[1]] } })
    // Anything else said in the session is words to its agent.
    await hear(fake.prompt(at.thread, 'also look at the ledger'))
    await until('the steer', () => acted.length === 2)
    expect(acted[1]).toMatchObject({ verb: 'steer', body: { said: 'also look at the ledger' } })
  })

  it('stops on Linear’s Stop, and says so in the session, where an edit would show nowhere', async () => {
    const { fake, at, acted, hear } = await session()
    await hear(fake.pressStop(at.thread))
    await until('stopped', () => fake.shownIn(at).some((one) => one.text === '⏹ Stopped pay/fix.'))
    expect(acted.map((one) => one.verb)).toEqual(['stop'])
    expect(fake.activitiesIn(at).at(-1)?.type).toBe('response')
    expect(fake.planIn(at)?.map((one) => one.state)).toEqual(['done', 'dropped', 'dropped'])
  })
})

describe('a long quiet turn in a Linear session', () => {
  it('is said to be going before Linear would draw it stale, in passing, and only while its agent runs', async () => {
    const { s, fake, surfaces, at, tell, later } = await session()
    await s.append({ type: 'box_started', actor: 'system', for: 'u_1', task: 'pay/fix' })
    await until('the plan working', () => fake.planIn(at)?.[1]?.state === 'doing')
    await surfaces.settled()
    const thoughts = () => fake.activitiesIn(at).filter((one) => one.ephemeral)
    const before = thoughts().length
    const staleAfter = fake.integration().capabilities.staleAfter!
    expect(staleAfter).toBe(30 * 60_000)

    // Its agent's turn is not running: nothing is said to be going.
    tell({ turn: 'idle' })
    later(staleAfter - QUIET_MARGIN_MS)
    await surfaces.stillGoing()
    expect(thoughts()).toHaveLength(before)

    // Running, and quiet for all but the margin: one passing thought, once.
    tell({ turn: 'running' })
    await surfaces.stillGoing()
    await surfaces.stillGoing()
    expect(thoughts()).toHaveLength(before + 1)
    const going = thoughts().at(-1)!
    expect(going).toMatchObject({ type: 'thought', body: 'Still working on `pay/fix`.' })
    expect(fake.statusOf(fake.sessions.get(at.thread)!)).toBe('active')

    // Said again only once it has been quiet that long again.
    later(staleAfter - QUIET_MARGIN_MS - 60_000)
    await surfaces.stillGoing()
    expect(thoughts()).toHaveLength(before + 1)
    later(60_000)
    await surfaces.stillGoing()
    expect(thoughts()).toHaveLength(before + 2)

    // What is said next replaces it, so the session keeps none of them.
    await s.append({
      type: 'task_done',
      actor: 'agent:pay/fix',
      for: 'u_1',
      task: 'pay/fix',
      detail: { by: 'agent', summary: 'Done.' },
    })
    await until('its end', () => fake.shownIn(at).some((one) => one.text.startsWith('✅')))
    expect(fake.shownIn(at).some((one) => one.text.startsWith('Still working'))).toBe(false)
    later(staleAfter)
    await surfaces.stillGoing()
    expect(thoughts()).toHaveLength(before + 2)
  })
})

describe('Linear from the environment', () => {
  it('is made from the app’s token or its client credentials, and says what is missing', () => {
    const names = INTEGRATION_ENV.linear
    expect(integrationsFrom({ [names.token]: 'lin_oauth_x' }).made.map((one) => one.name)).toEqual([
      'linear',
    ])
    expect(
      integrationsFrom({ [names.clientId]: 'abc', [names.clientSecret]: 'def' }).made.map(
        (one) => one.name,
      ),
    ).toEqual(['linear'])
    expect(integrationsFrom({ [names.clientId]: 'abc' }).said).toEqual([
      `linear was not started: Linear’s app needs both ${names.clientId} and ${names.clientSecret}, or ${names.token}`,
    ])
    expect(integrationsFrom({}).made).toEqual([])
  })
})
