import type { TadeEvent } from '@tade/core/events'
import { until as untilIn } from '@tade/integrations-core/conformance'
import { DM, FakeSlack, PERSON, TEAM } from '@tade/integrations-slack/fake'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { LinkProvider } from '../src/link-providers.ts'
import { Server } from '../src/server.ts'

// The App Home is drawn with `views.publish`, which Slack refuses as it refuses any write —
// `ratelimited`, `not_enabled` where the app has no Home tab. A refusal there is a warning in the
// journal and nothing more: the page is a convenience, and linking an account goes on through
// the private card and the link page. Against the fake Slack, refusing as Slack does.

const until = <T>(
  what: string,
  ready: () => T | null | undefined | false | Promise<T | null | undefined | false>,
) => untilIn(what, ready, 30_000)

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

/** Sign in with Slack, standing in: who signs in is the person the card was for. */
const slack: LinkProvider = {
  name: 'slack',
  kind: 'identity',
  label: 'Sign in with Slack',
  ready: async () => null,
  begin: async (ask) => `https://slack.example/openid?state=${ask.state}`,
  finish: async () => ({ identity: `slack:${TEAM}:${PERSON}`, confirmed: true }),
}

const warnings = async (s: Server): Promise<TadeEvent[]> =>
  (await s.journal.read({ types: ['warning'] })).filter((one) =>
    String(one.detail.message).includes('would not draw somebody’s page of accounts'),
  )

describe('an App Home Slack refuses to draw', () => {
  it('is a warning and nothing more: the account is still linked through the card', async () => {
    const fake = await new FakeSlack().start()
    open.push({ close: () => fake.stop() })
    const s = await Server.open({
      home: tmp('tade-home-refused-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
      links: { providers: [slack] },
    })
    open.push(s)
    await s.surfaces.add(fake.integration())

    // The Home tab opened, and Slack refuses to publish it.
    fake.refuseNext('not_enabled')
    fake.openHome(PERSON)
    const [warned] = await until('the warning', async () => {
      const now = await warnings(s)
      return now.length > 0 ? now : null
    })
    expect(String(warned?.detail.message)).toContain('not_enabled')
    expect(fake.homes.has(PERSON)).toBe(false)
    expect(
      fake.seen.some((one) => one.method === 'views.publish' && one.error === 'not_enabled'),
    ).toBe(true)

    // Linking goes on: the first message gets its private card, and the link page links it.
    fake.dm('hello')
    const card = await until('the card, to them alone', () =>
      fake.ephemerals.find((one) => one.user === PERSON && one.channel === DM),
    )
    const url = card.buttons.find((one) => one.url)?.url ?? ''
    const secret = /#t=(lk_[A-Za-z0-9_-]+)$/.exec(url)?.[1] ?? ''
    const local = await s.linked!.enrol('u_1', {
      key: makeDeviceKey().publicKey,
      label: 'a script',
      kind: 'local',
    })
    const token = s.linked!.sessionFor(local.id).token
    const begun = (await fetch(`http://127.0.0.1:${s.port}/v1/link/begin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ t: secret }),
    }).then((r) => r.json())) as { go: string }
    const state = new URL(begun.go).searchParams.get('state') ?? ''
    const back = await fetch(
      `http://127.0.0.1:${s.port}/link/slack/back?${new URLSearchParams({ code: 'c', state })}`,
      { redirect: 'manual' },
    )
    expect(back.headers.get('location')).toBe('/link#done=Sign%20in%20with%20Slack')
    expect(s.users.users[0]?.linked).toEqual([`slack:${TEAM}:${PERSON}`])
    await until(
      'their own turn',
      async () => (await s.journal.read({ types: ['said'] })).length === 1,
    )

    // And once Slack takes it again, the page is drawn, with them linked.
    fake.openHome(PERSON)
    await until('the page drawn', () => fake.homes.get(PERSON))
    expect(JSON.stringify(fake.homes.get(PERSON))).toContain('on this Tade Server')
    expect(await warnings(s)).toHaveLength(1)
  })
})
