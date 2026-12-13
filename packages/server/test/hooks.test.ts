import { createHmac } from 'node:crypto'
import type { HookAddress } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { hookSourceOf, Server } from '../src/server.ts'

// The server's doorbells (design §8.6), as Junior takes its events: a Sentry
// internal integration's webhook to `/hooks/sentry` — or GitHub's, Slack's or
// Linear's — is checked by the away view's own door (`HookDoor`) and wakes the
// watches of the Tade that holds the server, which read the source themselves.
// Nobody holding them, or a source with no secret, is a path nobody built.
// Every delivery here is made up and signed with a made-up secret.

const SECRET = 'the integration’s client secret'

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

async function open(): Promise<{ server: Server; url: string }> {
  const server = await Server.open({
    home: tmp('tade-server-hooks-'),
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  running.push(server)
  return { server, url: `http://127.0.0.1:${server.port}` }
}

/** A delivery as Sentry signs one: the HMAC-SHA256 of the raw body under the client secret. */
function deliver(url: string, body: unknown, resource: string, secret = SECRET) {
  const raw = JSON.stringify(body)
  return fetch(`${url}/hooks/sentry`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'sentry-hook-resource': resource,
      'sentry-hook-signature': createHmac('sha256', secret).update(raw).digest('hex'),
      'request-id': 'b1f5c0de-0000-4000-8000-000000000001',
    },
    body: raw,
  })
}

const seerDone = {
  action: 'root_cause_completed',
  installation: { uuid: '7a485448-a9e2-4c85-8a3c-4f44175783c9' },
  data: { run_id: 12345, group_id: 1170820242, root_cause: { one_line_description: 'unawaited' } },
  actor: { type: 'application', id: 'sentry', name: 'Sentry' },
}

describe('the server’s doorbells', () => {
  it('is a path nobody built while no Tade holds them', async () => {
    const { url } = await open()
    expect((await deliver(url, seerDone, 'seer')).status).toBe(404)
  })

  it('takes Notion’s verification token before its secret is held, and nothing else there', async () => {
    const { server, url } = await open()
    server.holdHooks({
      secret: () => null,
      match: async () => [],
      wake: () => {},
    })
    const offer = (body: unknown) =>
      fetch(`${url}/hooks/notion`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    expect((await offer({ verification_token: `secret_${'Tk4'.repeat(15)}` })).status).toBe(200)
    expect((await offer({ type: 'page.created' })).status).toBe(404)
    // Sentry hands no secret over this way: still a path nobody built.
    expect((await deliver(url, seerDone, 'seer')).status).toBe(404)
  })

  it('wakes the watches the holding Tade names, handing on the issue Seer finished with', async () => {
    const { server, url } = await open()
    const asked: HookAddress[] = []
    const woke: { schedules: readonly string[]; item: string | undefined }[] = []
    const letGo = server.holdHooks({
      secret: (source) => (source === 'sentry' ? SECRET : null),
      match: async (address) => {
        asked.push(address)
        return ['shop.sentry.seer']
      },
      wake: (schedules, item) => woke.push({ schedules, item }),
    })
    const answered = await deliver(url, seerDone, 'seer')
    expect(answered.status).toBe(200)
    await expect.poll(() => woke.length).toBe(1)
    expect(asked).toEqual([
      { source: 'sentry', event: 'seer.root_cause_completed', where: null, item: '1170820242' },
    ])
    expect(woke).toEqual([{ schedules: ['shop.sentry.seer'], item: '1170820242' }])

    // The same body again is a repeat, and wakes nothing.
    expect((await deliver(url, seerDone, 'seer')).status).toBe(200)
    // One signed with another secret is refused, and wakes nothing either.
    expect((await deliver(url, { ...seerDone, action: 'x' }, 'seer', 'a guess')).status).toBe(403)

    // The line it left names the source, the kind and what it woke — never a word of the body.
    // Waited on, not read straight after: a line is written a beat behind its answer.
    const rung = () =>
      server.journal.range({ where: { types: ['hook_rung'] }, order: 'asc', limit: 10 })
    // The delivery, the repeat and the refusal: each the first of its kind, so each a line.
    await expect.poll(async () => (await rung()).length).toBe(3)
    const lines = await rung()
    expect(lines[0]?.detail).toMatchObject({
      source: 'sentry',
      verified: true,
      event: 'seer.root_cause_completed',
      woke: ['shop.sentry.seer'],
      item: '1170820242',
    })
    expect(JSON.stringify(lines)).not.toContain('unawaited')
    expect(woke).toHaveLength(1)

    letGo()
    expect((await deliver(url, { ...seerDone, data: { group_id: 2 } }, 'seer')).status).toBe(404)
  })

  it('rings an issue made or come back at once, and keeps a source with no secret a path nobody built', async () => {
    const { server, url } = await open()
    const woke: { schedules: readonly string[]; item: string | undefined }[] = []
    const asked: HookAddress[] = []
    server.holdHooks({
      secret: (source) => (source === 'sentry' ? SECRET : null),
      match: async (address) => {
        asked.push(address)
        return address.event.startsWith('issue.') ? ['shop.sentry.new-errors'] : []
      },
      wake: (schedules, item) => woke.push({ schedules, item }),
    })
    const created = { action: 'created', data: { issue: { id: '42', title: 'words of theirs' } } }
    expect((await deliver(url, created, 'issue')).status).toBe(200)
    await expect.poll(() => woke.length).toBe(1)
    expect(asked).toEqual([{ source: 'sentry', event: 'issue.created', where: null }])
    expect(woke).toEqual([{ schedules: ['shop.sentry.new-errors'], item: undefined }])

    // GitHub has no secret here, so its door is not there: the same 404 as a
    // path nobody built, before a byte of the body is read — the one door every
    // source shares, not one of its own.
    const github = await fetch(`${url}/hooks/github`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'issues',
        'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update('{}').digest('hex')}`,
      },
      body: '{}',
    })
    expect(github.status).toBe(404)
    expect(woke).toHaveLength(1)
  })

  it('rings only for a POST to a source it has a door for', () => {
    expect(hookSourceOf('POST', '/hooks/sentry')).toBe('sentry')
    expect(hookSourceOf('POST', '/hooks/github')).toBe('github')
    // Slack's presses and its slash command, where its manifest sends them.
    expect(hookSourceOf('POST', '/hooks/slack/interactive')).toBe('slack')
    expect(hookSourceOf('POST', '/hooks/slack/commands')).toBe('slack')
    expect(hookSourceOf('POST', '/hooks/slack/other')).toBeNull()
    expect(hookSourceOf('POST', '/hooks/github/interactive')).toBeNull()
    expect(hookSourceOf('GET', '/hooks/sentry')).toBeNull()
    expect(hookSourceOf('POST', '/hooks/nobody')).toBeNull()
    expect(hookSourceOf('POST', '/v1/devices')).toBeNull()
  })
})
