import {
  IntegrationRefused,
  IntegrationUnreachable,
  refOf,
  surfaceOf,
} from '@tade/integrations-core'
import { until } from '@tade/integrations-core/conformance'
import { checkDelivery } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { SlackApi } from '../src/api.ts'
import { actionOf, eventEnvelope, pressEnvelope, withoutMention } from '../src/events.ts'
import {
  BOT_USER,
  CHANNEL,
  DM,
  FakeSlack,
  OUTSIDER,
  PERSON,
  STRANGER,
  slackFarEnd,
  slackSignature,
  TEAM,
} from '../src/fake.ts'
import { SlackIntegration } from '../src/index.ts'
import { BOT_EVENTS, manifestLink, slackManifest } from '../src/manifest.ts'
import { blocksOf, MESSAGE_MOST, SECTION_MOST, slackText, splitSlackText } from '../src/text.ts'

const fakes: FakeSlack[] = []
const closes: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of closes.splice(0)) await close()
  for (const fake of fakes.splice(0)) await fake.stop()
})

async function fakeSlack(): Promise<FakeSlack> {
  const fake = await new FakeSlack().start()
  fakes.push(fake)
  return fake
}

const self = { team: TEAM, user: BOT_USER }

describe('Slack’s Web API', () => {
  it('waits out a 429 by its Retry-After, and counts the wait', async () => {
    const fake = await fakeSlack()
    const slept: number[] = []
    const api = new SlackApi({ url: fake.api, sleep: async (ms) => void slept.push(ms) })
    fake.limit.set('auth.test', { times: 2, retryAfter: 1 })
    const body = await api.call('auth.test', fake.bot)
    expect(body.user_id).toBe(BOT_USER)
    expect(slept).toEqual([1000, 1000])
    expect(api.waited).toEqual([1000, 1000])
  })

  it('gives a 429 up as a refusal past its tries, or past the longest wait', async () => {
    const fake = await fakeSlack()
    const api = new SlackApi({ url: fake.api, sleep: async () => {} })
    fake.limit.set('auth.test', { times: 9, retryAfter: 1 })
    await expect(api.call('auth.test', fake.bot)).rejects.toMatchObject({ said: 'ratelimited' })
    fake.limit.set('auth.test', { times: 1, retryAfter: 600 })
    await expect(api.call('auth.test', fake.bot)).rejects.toMatchObject({ said: 'ratelimited' })
  })

  it('throws whatever Slack said no with, and a wrong token is a refusal too', async () => {
    const fake = await fakeSlack()
    const api = new SlackApi({ url: fake.api })
    await expect(api.call('auth.test', 'xoxb-nobody')).rejects.toMatchObject({
      said: 'invalid_auth',
    })
    await expect(api.call('apps.connections.open', fake.bot)).rejects.toMatchObject({
      said: 'not_allowed_token_type',
    })
    await expect(api.call('chat.postMessage', fake.app)).rejects.toMatchObject({
      said: 'not_allowed_token_type',
    })
    await expect(api.call('no.such.method', fake.bot)).rejects.toBeInstanceOf(IntegrationRefused)
  })

  it('says Slack could not be reached, rather than that it refused', async () => {
    const api = new SlackApi({
      url: 'http://127.0.0.1:1/api/',
      fetch: async () => {
        throw new Error('connect ECONNREFUSED')
      },
    })
    await expect(api.call('auth.test', 'xoxb-x')).rejects.toBeInstanceOf(IntegrationUnreachable)
    const html = new SlackApi({ fetch: async () => new Response('<html>', { status: 502 }) })
    await expect(html.call('auth.test', 'xoxb-x')).rejects.toThrow('HTTP 502 with no JSON')
    const bare = new SlackApi({ fetch: async () => Response.json({ ok: false }, { status: 500 }) })
    await expect(bare.call('auth.test', 'xoxb-x')).rejects.toMatchObject({ said: 'http_500' })
  })
})

describe('the Slack integration', () => {
  it('refuses tokens of the wrong kind, and hears Slack through the door without a socket', () => {
    expect(() => new SlackIntegration({ bot: 'xapp-1', app: 'xapp-2' })).toThrow('xoxb-')
    expect(() => new SlackIntegration({ bot: 'xoxb-1', app: 'xoxb-2' })).toThrow('xapp-')
    expect(new SlackIntegration({ bot: 'xoxb-1' }).capabilities.ingress).toBe('webhook')
    expect(new SlackIntegration({ bot: 'xoxb-1', app: 'xapp-1' }).capabilities.ingress).toBe(
      'socket',
    )
  })

  it('hears a mention in a channel once, though Slack sends it as two events', async () => {
    const fake = await fakeSlack()
    const heard: string[] = []
    const connection = await fake.integration().connect((one) => {
      if (one.kind === 'message') heard.push(`${one.text}|${one.direct}`)
    })
    closes.push(() => connection.close())
    const asked = fake.say(`<@${BOT_USER}> is main green?`)
    // Somebody else's conversation in the channel is never heard; a reply in a thread is.
    fake.say('lunch?')
    fake.say('it was red at noon', { thread: asked.ts, user: PERSON })
    await until('the reply', () => heard.length >= 2)
    expect(heard).toEqual(['is main green?|true', 'it was red at noon|false'])
  })

  it('acknowledges with 👀 where Slack keeps no session for the thread', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const message = fake.dm('hi')
    fake.refuseNext('a_session_cannot_be_here')
    await slack.acknowledge({
      kind: 'message',
      id: 'x',
      at: { integration: 'slack', place: DM, thread: message.ts },
      author: { id: `${TEAM}:${PERSON}` },
      text: 'hi',
      external: message.ts,
      direct: true,
    })
    expect(fake.messages.get(DM)?.[0]?.reactions).toEqual(['eyes'])
    // A stop has no message to put 👀 on: the refusal is the answer.
    fake.refuseNext('a_session_cannot_be_here')
    await expect(
      slack.acknowledge({
        kind: 'stop',
        id: 'y',
        at: { integration: 'slack', place: DM, thread: message.ts },
        author: { id: 'x' },
      }),
    ).rejects.toMatchObject({ said: 'a_session_cannot_be_here' })
  })

  it('says an outsider in a shared channel is from outside', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    expect(await slack.who(`${TEAM}:${OUTSIDER}`)).toEqual({
      id: `T0OTHERORG:${OUTSIDER}`,
      name: 'Out Sider',
      outside: true,
    })
    fake.refuseNext('unused')
    expect(await slack.who(PERSON)).toMatchObject({ id: `${TEAM}:${PERSON}`, outside: false })
  })

  it('keeps what a private card shows, and hears a press on it as Slack sends one from an ephemeral message', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const pressed: string[] = []
    const connection = await slack.connect((one) => {
      if (one.kind === 'press') pressed.push(`${one.author.id}|${one.value}|${one.at.place}`)
    })
    closes.push(() => connection.close())
    const at = { integration: 'slack', place: DM, thread: '' }
    await slack.say(
      at,
      {
        text: '*Link your Slack account to Tade.*',
        only: `${TEAM}:${STRANGER}`,
        buttons: [
          { action: 'link', label: 'Link your account', value: 'link', url: 'https://t.test/l' },
          { action: 'access', label: 'Request access', value: 'access:x' },
        ],
      },
      'card',
    )
    const [card] = fake.ephemerals
    // Drawn as Slack draws it: each button's own label, and the ts the card was posted at.
    expect(card?.buttons.map((one) => one.label)).toEqual(['Link your account', 'Request access'])
    expect(card?.ts).toMatch(/^\d+\.\d+$/)
    fake.pressEphemeral(card!, 'access:x')
    await until('the press', () => pressed.length > 0)
    expect(pressed).toEqual([`${TEAM}:${STRANGER}|access:x|${DM}`])
    expect(() => fake.pressEphemeral(card!, 'nothing')).toThrow('no button nothing')
  })

  it('says a guest of the workspace is outside, as somebody of another organisation is', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    fake.guests.add(STRANGER)
    expect(await slack.who(`${TEAM}:${STRANGER}`)).toMatchObject({ outside: true })
    expect(await slack.who(`${TEAM}:${PERSON}`)).toMatchObject({ outside: false })
  })

  it('says whether a channel is shared by asking Slack, keeps the answer until Slack says it changed, and throws where the app may not ask', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const connection = await slack.connect(() => {})
    closes.push(() => connection.close())
    const asked = () => fake.seen.filter((one) => one.method === 'conversations.info').length
    expect(await slack.shared(CHANNEL)).toBe(false)
    expect(await slack.shared(CHANNEL)).toBe(false)
    expect(asked()).toBe(1)
    // The app's own DM is never asked: nobody of another organisation is in it.
    expect(await slack.shared(DM)).toBe(false)
    expect(asked()).toBe(1)
    // Shared after it was asked: `channel_shared` makes the next press ask again.
    fake.share(CHANNEL)
    await until('asked again', async () => (await slack.shared(CHANNEL)) === true)
    fake.share(CHANNEL, false)
    await until('unshared', async () => (await slack.shared(CHANNEL)) === false)
    // An app made before `channels:read`: refused in Slack's word, never taken for not shared.
    fake.scopeless = true
    await expect(fake.integration().shared(CHANNEL)).rejects.toMatchObject({
      said: 'missing_scope',
    })
  })

  it('posts once though the answer to a post was lost, finding it in the thread by its key', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const at = { integration: 'slack', place: DM, thread: fake.dm('hi').ts }
    const reads = () => fake.seen.filter((one) => one.method === 'conversations.replies').length

    // Slack posted, and the answer never came: the try cannot tell, and says so.
    fake.loseNextAnswer('chat.postMessage')
    await expect(slack.say(at, { text: 'done' }, 'k1')).rejects.toBeInstanceOf(
      IntegrationUnreachable,
    )
    expect(fake.shownIn(at)).toHaveLength(1)
    // Tried again, it reads the thread back and answers with that post.
    const receipt = await slack.say(at, { text: 'done' }, 'k1')
    expect(fake.shownIn(at)).toHaveLength(1)
    expect(receipt.external).toBe(fake.shownIn(at)[0]?.external)
    expect(reads()).toBe(1)

    // Where the look finds nothing under the key, it posts.
    fake.loseNextAnswer('chat.postMessage')
    await expect(slack.say(at, { text: 'again' }, 'k2')).rejects.toBeInstanceOf(
      IntegrationUnreachable,
    )
    fake.messages.get(DM)?.pop()
    await slack.say(at, { text: 'again' }, 'k2')
    expect(fake.shownIn(at).map((one) => one.text)).toEqual(['done', 'again'])
    expect(reads()).toBe(2)

    // A refusal is Slack's answer that nothing was posted: no look first.
    fake.refuseNext('no_text')
    await expect(slack.say(at, { text: 'third' }, 'k3')).rejects.toMatchObject({ said: 'no_text' })
    await slack.say(at, { text: 'third' }, 'k3')
    expect(fake.shownIn(at)).toHaveLength(3)
    expect(reads()).toBe(2)
  })

  it('posts once across a restart, where the server says a key may be out: it reads back first', async () => {
    const fake = await fakeSlack()
    const at = { integration: 'slack', place: DM, thread: fake.dm('hi').ts }
    const reads = () => fake.seen.filter((one) => one.method === 'conversations.replies').length
    fake.loseNextAnswer('chat.postMessage')
    await expect(fake.integration().say(at, { text: 'done' }, 'k1')).rejects.toBeInstanceOf(
      IntegrationUnreachable,
    )
    expect(fake.shownIn(at)).toHaveLength(1)

    // A new integration, as a server that started again has: what it knew is gone.
    const after = fake.integration()
    after.mayHaveSaid('k1')
    const receipt = await after.say(at, { text: 'done' }, 'k1')
    expect(fake.shownIn(at)).toHaveLength(1)
    expect(receipt.external).toBe(fake.shownIn(at)[0]?.external)
    expect(reads()).toBe(1)

    // Not there under its key: it is said.
    after.mayHaveSaid('k2')
    await after.say(at, { text: 'again' }, 'k2')
    expect(fake.shownIn(at).map((one) => one.text)).toEqual(['done', 'again'])
    expect(reads()).toBe(2)
    // Said, the key is not looked for again.
    after.mayHaveSaid('k2')
    await after.say(at, { text: 'again' }, 'k2')
    expect(reads()).toBe(2)
  })

  it('tells one person in their own DM, once though the answer was lost, and throws an install without im:write', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const said = {
      text: 'Bea asked for something.',
      buttons: [{ action: 'answer', label: 'Take it on', value: 'p|yes' }],
    }
    const told = await slack.tell(`${TEAM}:${STRANGER}`, said, 't1')
    // Somebody else's DM is their own, never the person's.
    expect(told.at.place).not.toBe(DM)
    expect(told.at.thread).toBe(told.external)
    expect(fake.shownIn(told.at)).toEqual([
      { external: told.external, text: 'Bea asked for something.', edits: 0, buttons: ['p|yes'] },
    ])
    expect(fake.shownIn({ integration: 'slack', place: DM, thread: told.external })).toEqual([])

    // Slack posted and the answer never came: tried again, the DM is read back, not posted twice.
    fake.loseNextAnswer('chat.postMessage')
    await expect(slack.tell(`${TEAM}:${PERSON}`, said, 't2')).rejects.toBeInstanceOf(
      IntegrationUnreachable,
    )
    const again = await slack.tell(`${TEAM}:${PERSON}`, said, 't2')
    expect(again.at.place).toBe(DM)
    expect(fake.messages.get(DM)?.filter((one) => one.user === BOT_USER)).toHaveLength(1)
    expect(fake.seen.filter((one) => one.method === 'conversations.history')).toHaveLength(1)

    // An app made before im:write: Slack's own word, thrown, and the key free to try again.
    fake.refuseNext('missing_scope')
    await expect(slack.tell(`${TEAM}:${PERSON}`, said, 't3')).rejects.toMatchObject({
      said: 'missing_scope',
    })
    expect((await slack.tell(`${TEAM}:${PERSON}`, said, 't3')).at.place).toBe(DM)
  })

  it('reads what the door verified: nothing of Slack’s URL check, and throws on a body that is not Slack’s', () => {
    const slack = new SlackIntegration({ bot: 'xoxb-1' })
    expect(slack.read(JSON.stringify({ type: 'url_verification', challenge: 'abc' }))).toEqual({
      envelopes: [],
    })
    expect(() => slack.read('not json')).toThrow()
    const press = new URLSearchParams({
      payload: JSON.stringify({
        type: 'block_actions',
        user: { id: PERSON, team_id: TEAM },
        channel: { id: CHANNEL },
        message: { ts: '5.5' },
        actions: [{ action_id: 'stop~0', value: 'pay/fix', action_ts: '6.6' }],
      }),
    }).toString()
    expect(slack.read(press).envelopes).toMatchObject([
      { kind: 'press', action: 'stop', value: 'pay/fix' },
    ])
    expect(slack.read(press).envelopes).toEqual([])
  })
})

describe('Slack through the server’s one door', () => {
  it('reads what the door verified, once, and the door refuses what Slack did not sign', async () => {
    const far = await slackFarEnd({ webhook: (delivery) => checkDelivery('slack', delivery) })
    closes.push(() => far.close())
    const heard: string[] = []
    await far.listen((one) => {
      if (one.kind === 'message') heard.push(one.text)
    })
    await far.direct('over the Events API')
    await until('the message', () => heard.length === 1)
    await far.again()
    await far.direct('and again')
    await until('the next message', () => heard.length === 2)
    expect(heard).toEqual(['over the Events API', 'and again'])
    const forged = checkDelivery('slack', {
      header: () => null,
      raw: Buffer.from('{}'),
      secret: 'x',
      now: Date.now(),
    })
    expect(forged.ok).toBe(false)
  })

  it('names somebody to tell first, as Slack mentions them, and nothing a link could smuggle', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const at = { integration: 'slack', place: DM, thread: fake.dm('hi').ts }
    await slack.say(
      at,
      { text: 'Bea asked for something here.', mention: `${TEAM}:${PERSON}` },
      'k1',
    )
    await slack.say(at, { text: 'And this.', mention: `${TEAM}:<!channel>` }, 'k2')
    const mine = fake.shownIn(at).map((one) => one.text)
    expect(mine).toEqual([`<@${PERSON}> Bea asked for something here.`, 'And this.'])
  })

  it('takes a press and the slash command as the forms Slack sends them, signed', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const signedForm = (body: string) => {
      const stamp = String(Math.floor(Date.now() / 1000))
      const sig = slackSignature(fake.signing, stamp, body)
      return checkDelivery('slack', {
        header: (name) =>
          name === 'x-slack-signature'
            ? sig
            : name === 'x-slack-request-timestamp'
              ? stamp
              : name === 'content-type'
                ? 'application/x-www-form-urlencoded'
                : null,
        raw: Buffer.from(body),
        secret: fake.signing,
        now: Date.now(),
      })
    }
    const press = new URLSearchParams({
      payload: JSON.stringify({
        type: 'block_actions',
        trigger_id: 'tr1',
        user: { id: PERSON, team_id: TEAM },
        team: { id: TEAM },
        channel: { id: DM },
        container: { type: 'message', message_ts: '1.1', channel_id: DM },
        message: { ts: '1.1' },
        actions: [{ type: 'button', action_id: 'stop', value: 'pay/fix' }],
      }),
    }).toString()
    expect(signedForm(press)).toMatchObject({ ok: true, event: 'block_actions', address: null })
    expect(slack.read(press).envelopes).toMatchObject([{ kind: 'press', value: 'pay/fix' }])

    const command = new URLSearchParams({
      team_id: TEAM,
      channel_id: DM,
      user_id: PERSON,
      command: '/tade',
      text: 'status',
      trigger_id: 'tr2',
      response_url: 'https://hooks.slack.com/commands/T1/1/abc',
    }).toString()
    expect(signedForm(command)).toMatchObject({ ok: true, event: 'slash_command', address: null })
    const [heard] = slack.read(command).envelopes
    expect(heard).toEqual({
      kind: 'command',
      id: 'command/tr2',
      at: { integration: 'slack', place: DM, thread: 'tr2' },
      author: { id: `${TEAM}:${PERSON}` },
      text: 'status',
    })
    // Sent again: heard once.
    expect(slack.read(command).envelopes).toEqual([])
    // Its answer goes only to a response_url of Slack's own (this one is the fake's).
    if (heard?.kind !== 'command') throw new Error('a command')
    await expect(slack.answer(heard, { text: 'x' })).rejects.toMatchObject({
      said: 'not_slacks_response_url',
    })
    expect(fake.responses).toEqual([])

    // A form that is neither verifies and is still not read as anything.
    expect(signedForm('text=hello')).toEqual({ ok: false, why: 'unreadable', verified: true })
    expect(() => slack.read('text=hello')).toThrow()
  })
})

describe('reading what Slack delivers', () => {
  const callback = (event: Record<string, unknown>) => ({ team_id: TEAM, event_id: 'Ev1', event })

  it('drops Tade’s own messages, edits, and anything without an author or a channel', () => {
    const base = {
      type: 'message',
      channel: DM,
      channel_type: 'im',
      user: PERSON,
      text: 'x',
      ts: '1.1',
    }
    expect(eventEnvelope(callback(base), self)).toMatchObject({ kind: 'message', direct: true })
    expect(eventEnvelope(callback({ ...base, bot_id: 'B1' }), self)).toBeNull()
    expect(eventEnvelope(callback({ ...base, user: BOT_USER }), self)).toBeNull()
    expect(eventEnvelope(callback({ ...base, subtype: 'message_changed' }), self)).toBeNull()
    expect(eventEnvelope(callback({ ...base, user: undefined }), self)).toBeNull()
    expect(eventEnvelope(callback({ ...base, ts: undefined }), self)).toBeNull()
    expect(eventEnvelope(callback({ ...base, type: 'reaction_added' }), self)).toBeNull()
    expect(eventEnvelope({ team_id: TEAM }, self)).toBeNull()
    expect(
      eventEnvelope(callback({ type: 'agent_session_stopped', channel: DM, user: PERSON }), self),
    ).toBeNull()
  })

  it('names an author by their own team, and a stop without its event id by where it is', () => {
    const outside = eventEnvelope(
      callback({
        type: 'message',
        channel: CHANNEL,
        user: OUTSIDER,
        user_team: 'T0OTHERORG',
        text: `<@${BOT_USER}> hi`,
        ts: '2.2',
      }),
      self,
    )
    expect(outside?.author.id).toBe(`T0OTHERORG:${OUTSIDER}`)
    // Somebody of another team speaking proves the channel is shared; so does Slack's own flag.
    expect(outside).toMatchObject({ shared: true })
    const ours = {
      type: 'message',
      channel: CHANNEL,
      user: PERSON,
      text: `<@${BOT_USER}> hi`,
      ts: '2.3',
    }
    expect(eventEnvelope(callback(ours), self)).not.toHaveProperty('shared')
    expect(eventEnvelope({ ...callback(ours), is_ext_shared_channel: true }, self)).toMatchObject({
      shared: true,
    })
    const stop = eventEnvelope(
      {
        team_id: TEAM,
        event: {
          type: 'agent_session_stopped',
          channel: DM,
          user: PERSON,
          thread_ts: '3.3',
          event_ts: '4.4',
        },
      },
      self,
    )
    expect(stop?.id).toBe(`${DM}/3.3/stop/4.4`)
  })

  it('reads a press, and nothing that is not one', () => {
    expect(pressEnvelope({ type: 'view_submission' }, self)).toBeNull()
    expect(pressEnvelope({ type: 'block_actions', user: { id: PERSON } }, self)).toBeNull()
    const press = pressEnvelope(
      {
        type: 'block_actions',
        user: { id: PERSON },
        team: { id: TEAM },
        channel: { id: CHANNEL },
        message: { ts: '5.5', thread_ts: '1.1' },
        actions: [{ action_id: 'stop~0', value: 'task', action_ts: '6.6' }],
      },
      self,
    )
    expect(press).toMatchObject({ action: 'stop', value: 'task', on: '5.5', at: { thread: '1.1' } })
    // Somebody of this team says nothing about the channel; somebody of another proves it shared.
    expect(press).not.toHaveProperty('shared')
    expect(
      pressEnvelope(
        {
          type: 'block_actions',
          user: { id: OUTSIDER, team_id: 'T0OTHERORG' },
          team: { id: TEAM },
          channel: { id: CHANNEL },
          message: { ts: '5.5' },
          actions: [{ action_id: 'stop~0', value: 'task' }],
        },
        self,
      ),
    ).toMatchObject({ shared: true, author: { id: `T0OTHERORG:${OUTSIDER}` } })
    expect(
      pressEnvelope(
        {
          type: 'block_actions',
          user: { id: PERSON },
          channel: { id: CHANNEL },
          message: { ts: '5.5' },
          actions: [{ action_id: 'x' }],
        },
        self,
      ),
    ).toBeNull()
    expect(actionOf('plain')).toBe('plain')
  })

  it('takes the mention of Tade off the front of what was said', () => {
    expect(withoutMention(`<@${BOT_USER}|tade>: fix it`, self)).toBe('fix it')
    expect(withoutMention(`ask <@${BOT_USER}> later`, self)).toBe(`ask <@${BOT_USER}> later`)
  })
})

describe('what Tade says, as Slack draws it', () => {
  it('turns Markdown into mrkdwn, escaping only what would be a mention', () => {
    expect(slackText('**bold** and [the PR](https://x.test/1) <@U1> & #')).toBe(
      '*bold* and <https://x.test/1|the PR> &lt;@U1&gt; &amp; #',
    )
    expect(slackText('# Heading')).toBe('*Heading*')
    expect(slackText('## **Already bold**')).toBe('*Already bold*')
    expect(slackText('~~gone~~, _kept_, "quoted" (and) 50%!')).toBe(
      '~gone~, _kept_, "quoted" (and) 50%!',
    )
    // A link's address cannot end the link it is in.
    expect(slackText('[x](https://x.test/a?b=1&c=<2>)')).toBe(
      '<https://x.test/a?b=1&amp;c=%3C2%3E|x>',
    )
  })

  it('leaves code alone: a fenced block and an inline span keep their ** and #', () => {
    const fenced = [
      'Run it:',
      '```python',
      '# a comment',
      'f(**kwargs)',
      'if a < b: pass',
      '```',
      '**done**',
    ]
    expect(slackText(fenced.join('\n')).split('\n')).toEqual([
      'Run it:',
      '```python',
      '# a comment',
      'f(**kwargs)',
      'if a &lt; b: pass',
      '```',
      '*done*',
    ])
    expect(slackText('call `f(**kw)` then **go**, see `# not a heading`')).toBe(
      'call `f(**kw)` then *go*, see `# not a heading`',
    )
    expect(slackText('a ``code with ` in it`` and **b**')).toBe('a ``code with ` in it`` and *b*')
    // A tilde fence, and one closed only by a run as long as it opened with.
    expect(slackText('~~~\n**x**\n~~~\n**y**')).toBe('~~~\n**x**\n~~~\n*y*')
    expect(slackText('````\n```\n**x**\n````\n**y**')).toBe('````\n```\n**x**\n````\n*y*')
  })

  it('wraps a bare Slack user id as a mention, and nothing else that has an @', () => {
    expect(slackText('ask @U0FAKEAMIR about it')).toBe('ask <@U0FAKEAMIR> about it')
    expect(slackText('mail a@U0FAKEAMIR, @here, @someone, `@U0FAKEAMIR`')).toBe(
      'mail a@U0FAKEAMIR, @here, @someone, `@U0FAKEAMIR`',
    )
    expect(slackText('@UNOTANIDX')).toBe('@UNOTANIDX')
  })

  it('splits a long text at a newline or a space, and nothing shorter', () => {
    expect(splitSlackText('short')).toEqual(['short'])
    const lines = Array.from({ length: 300 }, (_, n) => `line ${n} ${'x'.repeat(20)}`)
    const pieces = splitSlackText(lines.join('\n'))
    expect(pieces.length).toBeGreaterThan(1)
    for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(MESSAGE_MOST)
    expect(pieces.join('\n')).toBe(lines.join('\n'))
    const words = Array.from({ length: 1_000 }, () => 'word').join(' ')
    expect(splitSlackText(words).every((one) => one.endsWith('word'))).toBe(true)
    // One word longer than a message is cut, and nothing is lost.
    expect(splitSlackText('y'.repeat(MESSAGE_MOST + 5)).join('')).toBe('y'.repeat(MESSAGE_MOST + 5))
  })

  it('closes a code fence at the end of a piece and opens it again at the start of the next', () => {
    const code = Array.from({ length: 400 }, (_, n) => `  call(${n}) # ${'z'.repeat(10)}`)
    const pieces = splitSlackText(['Here:', '```ts', ...code, '```', 'Done.'].join('\n'))
    expect(pieces.length).toBeGreaterThan(1)
    for (const piece of pieces) {
      expect(piece.length).toBeLessThanOrEqual(MESSAGE_MOST)
      // Every piece's fences come in pairs: each draws as code where it was.
      expect(piece.split('\n').filter((one) => one.trimStart().startsWith('```'))).toHaveLength(2)
    }
    expect(pieces[1]?.startsWith('```ts\n')).toBe(true)
    expect(pieces.at(-1)?.endsWith('```\nDone.')).toBe(true)
  })

  it('puts buttons under the words, in as many sections as the words need', () => {
    expect(blocksOf('x', undefined)).toBeUndefined()
    const blocks = blocksOf(`${'y '.repeat(SECTION_MOST)}`.trim(), [
      { action: 'stop', label: 'Stop', value: 't', style: 'danger' },
      { action: 'open', label: 'Open in Tade', value: 'o', url: 'https://x.test' },
    ]) as Array<{ type: string; text?: { text: string }; elements?: unknown[] }>
    const sections = blocks.filter((one) => one.type === 'section')
    expect(sections).toHaveLength(2)
    for (const one of sections) expect(one.text?.text.length).toBeLessThanOrEqual(SECTION_MOST)
    expect(blocks.at(-1)?.elements).toMatchObject([
      { action_id: 'stop~0', style: 'danger' },
      { action_id: 'open~1', url: 'https://x.test' },
    ])
    // Too long for one message and with nothing to press: still whole, in sections.
    expect(blocksOf('w '.repeat(MESSAGE_MOST), undefined)?.length).toBe(3)
  })

  it('says a long reply as several messages in order, each once, under keys made from its own', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const at = { integration: 'slack', place: DM, thread: fake.dm('tell me everything').ts }
    const long = Array.from({ length: 500 }, (_, n) => `point ${n}: ${'q'.repeat(12)}`).join('\n')
    const receipt = await slack.say(at, { text: long }, 'long')
    const shown = fake.shownIn(at)
    expect(shown.length).toBeGreaterThan(1)
    for (const one of shown) expect(one.text.length).toBeLessThanOrEqual(MESSAGE_MOST)
    expect(shown.map((one) => one.text).join('\n')).toBe(long)
    expect(receipt.external).toBe(shown.at(-1)?.external)
    const keys = (fake.messages.get(DM) ?? []).flatMap((one) =>
      one.metadata ? [one.metadata.event_payload.key] : [],
    )
    expect(keys).toEqual(shown.map((_, n) => `long#${n + 1}`))
    // Said again under its key: nothing more.
    await slack.say(at, { text: long }, 'long')
    expect(fake.shownIn(at)).toHaveLength(shown.length)
    // A server that started again and may have said it reads each piece back rather than say it twice.
    const after = fake.integration()
    after.mayHaveSaid('long')
    await after.say(at, { text: long }, 'long')
    expect(fake.shownIn(at)).toHaveLength(shown.length)
  })

  it('tries a long reply again without saying twice a piece Slack took', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const at = { integration: 'slack', place: DM, thread: fake.dm('again').ts }
    const long = Array.from({ length: 300 }, (_, n) => `point ${n}: ${'q'.repeat(12)}`).join('\n')
    const pieces = splitSlackText(long).length
    expect(pieces).toBeGreaterThan(1)
    // Slack took the first piece and its answer was lost: the whole is refused, and tried again.
    fake.loseNextAnswer('chat.postMessage')
    await expect(slack.say(at, { text: long }, 'k')).rejects.toBeInstanceOf(IntegrationUnreachable)
    expect(fake.shownIn(at)).toHaveLength(1)
    await slack.say(at, { text: long }, 'k')
    expect(fake.shownIn(at)).toHaveLength(pieces)
    expect(
      fake
        .shownIn(at)
        .map((one) => one.text)
        .join('\n'),
    ).toBe(long)
  })

  it('keeps a long message with buttons one message where it is edited, its text a fit', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const at = { integration: 'slack', place: DM, thread: fake.dm('plan').ts }
    const first = await slack.say(
      at,
      { text: 'On it.', buttons: [{ action: 'stop', label: 'Stop', value: 't' }] },
      'p1',
    )
    await slack.say(at, { text: 'w '.repeat(MESSAGE_MOST), replaces: first }, 'p2')
    const update = fake.seen.filter((one) => one.method === 'chat.update').at(-1)
    expect(String(update?.args.text).length).toBeLessThanOrEqual(MESSAGE_MOST)
    expect(fake.shownIn(at)).toHaveLength(1)
  })
})

describe('the manifest', () => {
  it('makes an agent app over a socket, or one Slack sends requests to', () => {
    const socket = slackManifest({
      name: 'Tade (next)',
      handle: 'tade-next',
      command: '/tade-next',
      ingress: 'socket',
    })
    expect(socket).toMatchObject({
      features: { agent_view: {}, bot_user: { display_name: 'tade-next' } },
      settings: { socket_mode_enabled: true, event_subscriptions: { bot_events: [...BOT_EVENTS] } },
    })
    expect(JSON.stringify(socket)).not.toContain('request_url')
    const http = slackManifest({
      name: 'Tade',
      handle: 'tade',
      command: '/tade',
      ingress: 'webhook',
      origin: 'https://tade.example',
    })
    expect(http).toMatchObject({
      // Back after Allow to the server, which keeps the bot token and links who allowed it.
      oauth_config: {
        // And back from Sign in with Slack to the link page, in a flow of its own.
        redirect_urls: [
          'https://tade.example/hooks/slack/oauth',
          'https://tade.example/link/slack/back',
        ],
        scopes: {
          bot: expect.arrayContaining(['users:read.email', 'reactions:write', 'im:write']),
          user: ['openid', 'email', 'profile'],
        },
      },
      settings: {
        socket_mode_enabled: false,
        event_subscriptions: { request_url: 'https://tade.example/hooks/slack' },
        interactivity: {
          is_enabled: true,
          request_url: 'https://tade.example/hooks/slack/interactive',
        },
      },
    })
    expect(() =>
      slackManifest({ name: 'x', handle: 'x', command: '/x', ingress: 'webhook' }),
    ).toThrow('public address')
    expect(manifestLink(socket)).toMatch(
      /^https:\/\/api\.slack\.com\/apps\?new_app=1&manifest_json=%7B/,
    )
  })
})

describe('a conversation’s surface', () => {
  it('names a conversation, and reads one back', () => {
    const at = { integration: 'slack', place: DM, thread: '1.2' }
    expect(refOf(surfaceOf(at))).toEqual(at)
    for (const none of ['server', 'desk:', 'slack:D1', 'slack:/1', 'slack:D1/'])
      expect(refOf(none)).toBeNull()
  })
})
