import { IntegrationRefused, IntegrationUnreachable } from '@tade/integrations-core'
import { describe, expect, it } from 'vitest'
import { documentOf, mentions, wordsOf } from '../src/adf.ts'
import { JiraApi, siteOf } from '../src/api.ts'
import { deliveryEnvelope } from '../src/events.ts'
import {
  CUSTOMER,
  EMAIL,
  FakeJira,
  HOST,
  PERSON,
  SITE,
  STRANGER,
  TADE,
  TOKEN,
} from '../src/fake.ts'
import { JiraIntegration } from '../src/index.ts'

const here = { host: HOST, site: SITE, me: TADE }

/** A fake site and its integration, every delivery read as the door would hand it on. */
function site() {
  const fake = new FakeJira()
  const integration = fake.integration()
  const heard: ReturnType<JiraIntegration['read']>['envelopes'] = []
  fake.deliver = (delivery) => heard.push(...integration.read(delivery.body).envelopes)
  return { fake, integration, heard }
}

describe('what a comment says', () => {
  it('reads ADF as plain words, with Tade’s own mention taken out and anybody else’s kept', () => {
    const body = {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'mention', attrs: { id: TADE, text: '@Tade' } },
            { type: 'text', text: ' ask ' },
            { type: 'mention', attrs: { id: STRANGER, text: 'Bea' } },
            { type: 'hardBreak' },
            { type: 'text', text: 'about ' },
            { type: 'emoji', attrs: { shortName: ':tada:', text: '🎉' } },
            { type: 'inlineCard', attrs: { url: 'https://example.test/x' } },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }],
            },
          ],
        },
      ],
    }
    expect(wordsOf(body, TADE)).toBe('ask @Bea\nabout 🎉https://example.test/x\n\n- one')
    expect(mentions(body, TADE)).toBe(true)
    expect(mentions(body, 'acc-somebody-else')).toBe(false)
  })

  it('reads wiki markup too, as some sites’ webhooks still send it', () => {
    const body = `[~accountid:${TADE}] please look, cc [~accountid:${STRANGER}]`
    expect(wordsOf(body, TADE)).toBe(`please look, cc @${STRANGER}`)
    expect(mentions(body, TADE)).toBe(true)
    expect(mentions('nobody named', TADE)).toBe(false)
  })

  it('writes a plan as Jira’s own task list, links as links, and options as a list to reply from', () => {
    const doc = documentOf({
      text: 'On it.\n\nSecond paragraph\nwith a break',
      mention: PERSON,
      plan: [
        { content: 'reproduce', state: 'done' },
        { content: 'fix', state: 'doing' },
        { content: 'gold-plate', state: 'dropped' },
      ],
      links: [{ label: 'Pull request', url: 'https://example.test/pr/1' }],
      options: [{ label: '2 s' }, { label: '5 s' }],
    })
    const types = (doc.content as { type: string }[]).map((one) => one.type)
    expect(types).toEqual([
      'paragraph',
      'paragraph',
      'taskList',
      'orderedList',
      'paragraph',
      'paragraph',
    ])
    const tasks = (doc.content as { type: string; content?: unknown[] }[])[2]?.content as {
      attrs: { state: string }
      content: { text: string; marks?: unknown[] }[]
    }[]
    expect(tasks.map((one) => one.attrs.state)).toEqual(['DONE', 'TODO', 'TODO'])
    expect(tasks[1]?.content.map((one) => one.text).join('')).toBe('fix (doing now)')
    expect(tasks[2]?.content[0]?.marks).toEqual([{ type: 'strike' }])
    const words = wordsOf(doc, TADE)
    expect(words).toContain('On it.')
    expect(words).toContain('Second paragraph\nwith a break')
    expect(words).toContain('- 2 s\n- 5 s')
    expect(words).toContain('Reply with one of these.')
    expect(JSON.stringify(doc)).toContain('"href":"https://example.test/pr/1"')
    expect(mentions(doc, PERSON)).toBe(true)
  })
})

describe('what a delivery is', () => {
  it('is the work given to Tade when the issue is assigned to it, with the issue as what it is about', () => {
    const { fake, heard } = site()
    const issue = fake.open('Refunds are slow', 'p99 is 4 s since Tuesday.')
    fake.assign(issue, TADE)
    expect(heard).toHaveLength(1)
    expect(heard[0]).toMatchObject({
      kind: 'message',
      direct: true,
      text: '',
      author: { id: `${HOST}:${PERSON}` },
      at: { integration: 'jira', place: HOST, thread: issue },
    })
    const about = heard[0]?.kind === 'message' ? heard[0].about : ''
    expect(about).toContain(
      `Jira issue ENG-${issue} Refunds are slow — ${SITE}/browse/ENG-${issue}`,
    )
    expect(about).toContain('p99 is 4 s since Tuesday.')
  })

  it('is a stop when the issue is assigned away from Tade, and nothing for anybody else’s assignee', () => {
    const { fake, heard } = site()
    const issue = fake.open()
    fake.assign(issue, STRANGER)
    expect(heard).toEqual([])
    fake.assign(issue, TADE)
    fake.assign(issue, STRANGER, STRANGER)
    expect(heard.map((one) => one.kind)).toEqual(['message', 'stop'])
    expect(heard[1]?.author.id).toBe(`${HOST}:${STRANGER}`)
  })

  it('is nothing when Tade’s own account made the change or wrote the comment', () => {
    const { fake, heard } = site()
    const issue = fake.open()
    fake.assign(issue, TADE, TADE)
    fake.comment(issue, 'my own words', TADE)
    expect(heard).toEqual([])
  })

  it('is nothing for an event that is neither, or a comment missing what makes it one', () => {
    expect(deliveryEnvelope({ webhookEvent: 'jira:issue_created' }, here)).toBeNull()
    expect(
      deliveryEnvelope({ webhookEvent: 'comment_created', comment: { id: '1' } }, here),
    ).toBeNull()
    expect(
      deliveryEnvelope(
        {
          webhookEvent: 'jira:issue_updated',
          issue: { id: '1' },
          changelog: { id: '2', items: [] },
          user: { accountId: PERSON },
        },
        here,
      ),
    ).toBeNull()
  })

  it('cuts a long description short in what the issue is about', () => {
    const envelope = deliveryEnvelope(
      {
        webhookEvent: 'jira:issue_updated',
        user: { accountId: PERSON },
        issue: { id: '7', key: 'ENG-7', fields: { summary: 's', description: 'x'.repeat(9_000) } },
        changelog: { id: '9', items: [{ fieldId: 'assignee', from: null, to: TADE }] },
      },
      here,
    )
    const about = envelope?.kind === 'message' ? (envelope.about ?? '') : ''
    expect(about.endsWith('…')).toBe(true)
    expect(about.length).toBeLessThan(8_100)
  })
})

describe('once per key', () => {
  it('finds a comment a server that stopped may have made, rather than say it twice', async () => {
    const fake = new FakeJira()
    const issue = fake.open()
    const at = { integration: 'jira', place: HOST, thread: issue }
    const before = fake.integration()
    const first = await before.say(at, { text: 'Done: PR #12.' }, 'done-1')
    // A new process: nothing kept in memory, the key only on the comment.
    const after = fake.integration()
    after.mayHaveSaid('done-1')
    expect(await after.say(at, { text: 'Done: PR #12.' }, 'done-1')).toEqual(first)
    expect(fake.shownIn(issue)).toHaveLength(1)
    // A key nobody said is said, once looked for.
    after.mayHaveSaid('done-2')
    await after.say(at, { text: 'And more.' }, 'done-2')
    expect(fake.shownIn(issue).map((one) => one.text)).toEqual(['Done: PR #12.', 'And more.'])
  })

  it('takes a message’s options away when it is edited without them', async () => {
    const { fake, integration, heard } = site()
    const issue = fake.open()
    const at = { integration: 'jira', place: HOST, thread: issue }
    const proposal = await integration.say(
      at,
      {
        text: 'Take this on?',
        buttons: [{ action: 'answer', label: 'Take it on', value: 'p:yes' }],
      },
      'p-1',
    )
    await integration.say(at, { text: 'Taken on.', buttons: [], replaces: proposal }, 'p-1-edit')
    fake.comment(issue, 'Take it on')
    expect(heard.at(-1)).toMatchObject({ kind: 'message', text: 'Take it on' })
  })
})

describe('the work starting', () => {
  it('moves the issue to in progress once, and never back out of done', async () => {
    const { fake, integration } = site()
    const issue = fake.open()
    const at = { integration: 'jira', place: HOST, thread: issue }
    await integration.status(at, 'working')
    expect(fake.progressIn(issue)).toBe('working')
    const asked = fake.asked.length
    await integration.status(at, 'working')
    expect(fake.asked.length).toBe(asked)
    const done = fake.open()
    const issueDone = fake.issues.get(done)
    if (issueDone) issueDone.category = 'done'
    await integration.status({ ...at, thread: done }, 'working')
    expect(fake.progressIn(done)).toBe('closed')
    await integration.status({ ...at, thread: fake.open() }, 'closed')
  })
})

describe('who somebody is', () => {
  it('says a service desk’s customer is outside, and nobody of another site', async () => {
    const { integration } = site()
    expect(await integration.who(`${HOST}:${CUSTOMER}`)).toMatchObject({
      outside: true,
      name: 'A customer',
    })
    expect(await integration.who(`other.atlassian.net:${PERSON}`)).toBeNull()
    expect(await integration.who(PERSON)).toBeNull()
    expect(await integration.who(`${HOST}:${PERSON}`)).toEqual({
      id: `${HOST}:${PERSON}`,
      name: 'Amir',
      outside: false,
      email: 'amir@example.test',
    })
  })
})

describe('reading again', () => {
  it('reads an assignment again from the issue’s history', async () => {
    const { fake, integration, heard } = site()
    const issue = fake.open()
    fake.assign(issue, STRANGER)
    fake.assign(issue, TADE)
    const given = heard[0]
    if (given?.kind !== 'message') throw new Error('an assignment is a message')
    expect(await integration.heard(given.at, given.external)).toEqual(given)
    expect(await integration.heard(given.at, `assigned:${issue}:404`)).toBeNull()
    expect(await integration.heard({ ...given.at, thread: '999999' }, given.external)).toBeNull()
  })
})

describe('the account and the token', () => {
  it('refuses to say anything as an account the token is not', async () => {
    const fake = new FakeJira()
    const wrong = new JiraIntegration({
      site: SITE,
      email: EMAIL,
      token: TOKEN,
      account: 'acc-not-tade',
      api: { fetch: fake.fetch, sleep: async () => {} },
    })
    const at = { integration: 'jira', place: HOST, thread: fake.open() }
    await expect(wrong.say(at, { text: 'x' }, 'k')).rejects.toThrow(
      `the Jira token is the account ${TADE}, not acc-not-tade`,
    )
  })

  it('never says the token, whatever went wrong', async () => {
    const fake = new FakeJira()
    const api = new JiraApi(SITE, EMAIL, 'not-the-token', { fetch: fake.fetch })
    const refused = await api.call('GET', '/myself').catch((cause: unknown) => cause)
    expect(refused).toBeInstanceOf(IntegrationRefused)
    expect(String(refused)).not.toContain('not-the-token')
    const down = new JiraApi(SITE, EMAIL, TOKEN, {
      fetch: async () => {
        throw new Error(`connect ECONNREFUSED with ${TOKEN}`)
      },
    })
    const unreachable = await down.call('GET', '/myself').catch((cause: unknown) => cause)
    expect(unreachable).toBeInstanceOf(IntegrationUnreachable)
    expect(String(unreachable)).not.toContain(TOKEN)
  })

  it('waits out a rate limit, and refuses past the last try', async () => {
    const fake = new FakeJira()
    const waited: number[] = []
    const api = new JiraApi(SITE, EMAIL, TOKEN, {
      fetch: fake.fetch,
      sleep: async (ms) => {
        waited.push(ms)
      },
    })
    fake.limitNext()
    expect(await api.call('GET', '/myself')).toMatchObject({ accountId: TADE })
    expect(waited).toEqual([1000])
    fake.limitNext(9)
    await expect(api.call('GET', '/myself')).rejects.toMatchObject({ said: 'rate_limited' })
  })

  it('takes a field’s error as Jira’s word where it gave no message', async () => {
    const api = new JiraApi(SITE, EMAIL, TOKEN, {
      fetch: async () =>
        new Response(
          JSON.stringify({ errorMessages: [], errors: { body: 'Comment body can not be empty!' } }),
          {
            status: 400,
          },
        ),
    })
    await expect(api.call('POST', '/issue/1/comment', {})).rejects.toMatchObject({
      said: 'Comment body can not be empty!',
    })
    const blank = new JiraApi(SITE, EMAIL, TOKEN, {
      fetch: async () => new Response('<html>', { status: 502 }),
    })
    await expect(blank.call('GET', '/myself')).rejects.toMatchObject({ said: 'http_502' })
  })

  it('reaches a site over https only, but a fake on this machine', () => {
    expect(siteOf('acme.atlassian.net/')).toBe('https://acme.atlassian.net')
    expect(siteOf('https://acme.atlassian.net/jira/your-work')).toBe('https://acme.atlassian.net')
    expect(siteOf('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080')
    expect(() => siteOf('http://acme.atlassian.net')).toThrow('https')
    expect(() => new JiraApi(SITE, '', TOKEN)).toThrow('API token')
    expect(
      () => new JiraIntegration({ site: SITE, email: EMAIL, token: TOKEN, account: ' ' }),
    ).toThrow('account id')
  })
})
