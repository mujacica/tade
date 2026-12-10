import type { Envelope } from '@tade/integrations-core'
import { IntegrationRefused } from '@tade/integrations-core'
import { until } from '@tade/integrations-core/conformance'
import { checkDelivery } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { RETRIES } from '../src/api.ts'
import { sessionEnvelope } from '../src/events.ts'
import {
  CLIENT_ID,
  CLIENT_SECRET,
  FakeLinear,
  linearFarEnd,
  ORG,
  PERSON,
  STRANGER,
} from '../src/fake.ts'
import {
  LinearIntegration,
  linearAgentInstallUrl,
  linearAgentMakeUrl,
  linearAgentManifest,
} from '../src/index.ts'

// What Linear does that the shared suite cannot say (design §8.2): a delegation
// with no words, the issue as what the words are about, the app's token traded
// again, a rate limit waited out, the issue moved to started once, the plan in
// Linear's own words, a picked option heard as the press it is, and the app
// made from a manifest and installed as the app. Against the fake Linear, never
// a real workspace or token.

const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close()
})

/** The fake, listened to through the door: every envelope it delivers, in order. */
async function linear() {
  const far = await linearFarEnd({ webhook: (delivery) => checkDelivery('linear', delivery) })
  closing.push(() => far.close())
  const heard: Envelope[] = []
  await far.listen((one) => heard.push(one))
  return { ...far, heard }
}

describe('a session, as Linear starts it', () => {
  it('is a delegation with no words, about its issue, as the person who delegated it', async () => {
    const { fake, heard } = await linear()
    await fake.delegate('Refunds double-charge', 'Seen twice this week on retries.')
    const [message] = await until('the delegation', () => (heard.length > 0 ? heard : null))
    expect(message).toMatchObject({
      kind: 'message',
      text: '',
      direct: true,
      author: { id: `${ORG}:${PERSON}` },
    })
    const about = message?.kind === 'message' ? message.about : undefined
    expect(about).toMatch(/^Linear issue ENG-\d+ Refunds double-charge — https:\/\/linear\.app\//)
    expect(about).toContain('<description>Seen twice this week on retries.</description>')
    expect(message?.at.place).toMatch(/^issue-/)
    expect(message?.at.thread).toMatch(/^session-/)
  })

  it('is a mention’s words, with the issue beside them as material', async () => {
    const { fake, heard } = await linear()
    await fake.mention('which service owns this endpoint?')
    const [message] = await until('the mention', () => (heard.length > 0 ? heard : null))
    expect(message).toMatchObject({ kind: 'message', text: 'which service owns this endpoint?' })
    expect(message?.kind === 'message' && message.about).toContain('<primary-directive-thread')
  })

  it('hears nothing from a session nobody is responsible for, from Tade itself, or that is not a session', () => {
    const base = {
      type: 'AgentSessionEvent',
      action: 'created',
      organizationId: ORG,
      appUserId: 'app',
      agentSession: { id: 's1', issueId: 'i1' },
    }
    expect(sessionEnvelope(base)).toBeNull()
    expect(sessionEnvelope({ ...base, agentSession: { id: 's1', creatorId: 'app' } })).toBeNull()
    expect(
      sessionEnvelope({
        ...base,
        action: 'prompted',
        agentActivity: { id: 'a1', userId: 'app', content: { type: 'prompt', body: 'x' } },
      }),
    ).toBeNull()
    expect(sessionEnvelope({ ...base, action: 'prompted' })).toBeNull()
    expect(
      sessionEnvelope({ ...base, action: 'deleted', agentSession: { id: 's1', creatorId: 'u' } }),
    ).toBeNull()
    expect(sessionEnvelope({ type: 'Issue', action: 'update', data: {} })).toBeNull()
    expect(sessionEnvelope({ ...base, organizationId: undefined })).toBeNull()
    // A session on no issue is its own place, and the issue's is not looked for.
    expect(
      sessionEnvelope({ ...base, agentSession: { id: 's2', creatorId: 'u' } })?.envelope.at,
    ).toEqual({ integration: 'linear', place: 's2', thread: 's2' })
    const integration = new LinearIntegration({ auth: { token: 'lin_oauth_x' } })
    expect(integration.read(JSON.stringify({ type: 'Comment', action: 'create' }))).toEqual({
      envelopes: [],
    })
    expect(() => integration.read('not json')).toThrow()
  })
})

describe('what Tade says there', () => {
  it('answers as a response, says how it goes as a thought, and keeps the plan as Linear’s', async () => {
    const { fake, heard, integration } = await linear()
    await fake.mention('fix the flaky refund test')
    const [message] = await until('the mention', () => (heard.length > 0 ? heard : null))
    const at = message!.at
    await integration.acknowledge(message!)
    await integration.say(
      at,
      { text: 'On it.', kind: 'progress', plan: [{ content: 'Start', state: 'doing' }] },
      'p',
    )
    await integration.say(at, { text: 'It is the ledger write.' }, 'r')
    const kinds = fake.activitiesIn(at).map((one) => [one.type, one.ephemeral])
    expect(kinds).toEqual([
      ['thought', true],
      ['thought', false],
      ['response', false],
    ])
    expect(fake.sessions.get(at.thread)?.plan).toEqual([{ content: 'Start', status: 'inProgress' }])
    expect(fake.progressIn(at)).toBe('idle')
    // A stop or a press is not a message, and is not acknowledged as one.
    await integration.acknowledge({ kind: 'stop', id: 'x', at, author: { id: 'y' } })
    expect(fake.activitiesIn(at)).toHaveLength(3)
  })

  it('hears a picked option as a press on its question, and anything else as words', async () => {
    const { fake, heard, integration } = await linear()
    await fake.mention('fix it')
    const [message] = await until('the mention', () => (heard.length > 0 ? heard : null))
    const at = message!.at
    const asked = await integration.ask(
      at,
      {
        text: 'Is the backoff 2 s or 5 s?',
        options: [
          { label: '2 s', value: 'pay/fix|q1|0' },
          { label: '5 s', value: 'pay/fix|q1|1' },
        ],
      },
      'q1',
    )
    expect(fake.activitiesIn(at).at(-1)).toMatchObject({ type: 'elicitation', signal: 'select' })
    expect(fake.progressIn(at)).toBe('idle')
    await fake.choose(asked.external, 'pay/fix|q1|1')
    const press = await until('the press', () => heard.find((one) => one.kind === 'press'))
    expect(press).toMatchObject({ action: 'answer', value: 'pay/fix|q1|1', on: asked.external })
    // Answered: the same words again are words, not a second press.
    await fake.prompt(at.thread, '5 s')
    await until('the words', () =>
      heard.some((one) => one.kind === 'message' && one.text === '5 s'),
    )
    // A question with no options is answered by a reply alone.
    await integration.ask(at, { text: 'Anything else?', options: [] }, 'q2')
    expect(fake.activitiesIn(at).at(-1)).toMatchObject({ type: 'elicitation', signal: null })
  })

  it('hears Stop as a stop, from whoever pressed it', async () => {
    const { fake, heard } = await linear()
    const session = await fake.mention('fix it')
    await fake.pressStop(session.id, STRANGER)
    const stop = await until('the stop', () => heard.find((one) => one.kind === 'stop'))
    expect(stop.author.id).toBe(`${ORG}:${STRANGER}`)
  })

  it('moves the issue to its team’s first started state when the work starts, once', async () => {
    const { fake, heard, integration } = await linear()
    await fake.mention('fix it')
    const [message] = await until('the mention', () => (heard.length > 0 ? heard : null))
    const at = message!.at
    await integration.status(at, 'idle')
    expect(fake.stateOf(at.place)).toBe('unstarted')
    await integration.status(at, 'working')
    expect(fake.sessions.get(at.thread)?.issue.stateId).toBe('state-doing')
    // Put back by somebody in Linear: Tade does not move it again.
    fake.move(at.place, 'state-todo')
    await integration.status(at, 'working')
    expect(fake.stateOf(at.place)).toBe('unstarted')
    // One already finished is left where it is.
    await fake.mention('and this one')
    const second = await until('the second', () => (heard.length > 1 ? heard[1] : null))
    fake.move(second.at.place, 'state-done')
    await integration.status(second.at, 'working')
    expect(fake.stateOf(second.at.place)).toBe('completed')
    // A session on no issue moves nothing.
    const calls = fake.calls.length
    await integration.status({ integration: 'linear', place: 's', thread: 's' }, 'working')
    expect(fake.calls).toHaveLength(calls)
  })
})

describe('the app’s token', () => {
  it('is minted from the client credentials once, and again when Linear stops taking it', async () => {
    const { fake, integration } = await linear()
    const api = (integration as LinearIntegration).api
    expect(await (integration as LinearIntegration).self()).toEqual({
      user: 'user-app-tade',
      organization: ORG,
    })
    await integration.who(`${ORG}:${PERSON}`)
    expect(api.minted).toBe(1)
    fake.expire()
    expect(await integration.who(`${ORG}:${PERSON}`)).toMatchObject({ name: 'amir' })
    expect(api.minted).toBe(2)
  })

  it('handed over as it is, is refused in Linear’s word when it is no good, and never minted', async () => {
    const fake = await new FakeLinear().start()
    closing.push(() => fake.close())
    const good = fake.integration({ token: fake.token() })
    expect(await good.who(`${ORG}:${PERSON}`)).toMatchObject({ id: `${ORG}:${PERSON}` })
    expect(await good.who(`another-org:${PERSON}`)).toBeNull()
    fake.expire()
    const refused = await good.who(`${ORG}:${PERSON}`).catch((cause: unknown) => cause)
    expect(refused).toBeInstanceOf(IntegrationRefused)
    expect((refused as IntegrationRefused).said).toBe('AUTHENTICATION_ERROR')
    expect(good.api.minted).toBe(0)
  })

  it('is refused in Linear’s word where the client credentials are wrong', async () => {
    const fake = await new FakeLinear().start()
    closing.push(() => fake.close())
    const wrong = fake.integration({ clientId: CLIENT_ID, clientSecret: 'not it' })
    const refused = await wrong.self().catch((cause: unknown) => cause)
    expect((refused as IntegrationRefused).said).toBe('invalid_client')
    expect(() => new LinearIntegration({ auth: { token: ' ' } })).toThrow(/empty/)
    expect(
      () => new LinearIntegration({ auth: { clientId: CLIENT_ID, clientSecret: '' } }),
    ).toThrow(/client secret/)
    await expect(wrong.connect()).rejects.toThrow(/no socket/)
    expect(CLIENT_SECRET).not.toBe('not it')
  })
})

describe('Linear’s rate limit', () => {
  async function limited() {
    const fake = await new FakeLinear().start()
    closing.push(() => fake.close())
    const waits: number[] = []
    const integration = new LinearIntegration({
      auth: { token: fake.token() },
      api: {
        graphql: `${fake.url}/graphql`,
        sleep: async (ms) => {
          waits.push(ms)
        },
      },
    })
    return { fake, integration, waits }
  }

  it('is waited out by its reset, as HTTP 400 and RATELIMITED', async () => {
    const { fake, integration, waits } = await limited()
    fake.limit(1)
    expect(await integration.self()).toMatchObject({ organization: ORG })
    expect(waits).toHaveLength(1)
    expect(integration.api.waited).toEqual(waits)
  })

  it('is a refusal past its tries, never a sleep nobody asked for', async () => {
    const { fake, integration, waits } = await limited()
    fake.limit(RETRIES + 1)
    const refused = await integration.self().catch((cause: unknown) => cause)
    expect((refused as IntegrationRefused).said).toBe('ratelimited')
    expect(waits).toHaveLength(RETRIES)
  })
})

describe('the app', () => {
  it('is made from a manifest that delivers agent session events to the door, and installed as the app', () => {
    const want = { name: 'Tade (next) on linear.app', home: 'https://next.tade.example/' }
    const manifest = linearAgentManifest(want)
    expect(manifest).toMatchObject({
      distribution: 'private',
      oauth: {
        client_name: 'Tade (next) on .app',
        redirect_uris: ['https://next.tade.example/'],
        grant_types: ['authorization_code', 'client_credentials'],
      },
      webhook: {
        url: 'https://next.tade.example/hooks/linear',
        resourceTypes: ['AgentSessionEvent'],
      },
    })
    expect(decodeURIComponent(linearAgentMakeUrl(want))).toContain('"AgentSessionEvent"')
    const install = new URL(linearAgentInstallUrl({ clientId: CLIENT_ID, home: want.home }))
    expect(install.searchParams.get('actor')).toBe('app')
    expect(install.searchParams.get('scope')).toBe('read,write,app:assignable,app:mentionable')
    expect(linearAgentManifest({ name: 'linear', home: 'https://x' }).oauth).toMatchObject({
      client_name: 'Tade',
    })
  })
})
