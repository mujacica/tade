import { until as untilIn } from '@tade/integrations-core/conformance'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import { FakeSlack, PERSON, TEAM } from '@tade/integrations-slack/fake'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { slackOpenId } from '../src/link-slack.ts'
import { acceptInvite, emailLinks, invite, withVerifiedEmail } from '../src/people.ts'
import { Server } from '../src/server.ts'

// Linking that just happens (Amir, 28 December: "link user accounts automatically on slack and
// ipax etc. That should be seamless"):
//
// - Where the platform already vouches for who somebody is — an address it verified that is one
//   user's here, and was not only that user's own word — they are linked by themselves the first
//   time they speak, with no card, and what they said is answered as theirs.
// - Where nothing matches, one private card, one short line and one tap.
// - A Slack link completes end to end: the card's button, the link page's one press, Sign in with
//   Slack answered by the fake's own `openid.connect.token`, the account linked, the held message
//   answered — and the address Slack verified kept, so the next platform links by itself.

const until = <T>(
  what: string,
  ready: () => T | null | undefined | false | Promise<T | null | undefined | false>,
) => untilIn(what, ready, 30_000)

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

const NOW = Date.parse('2026-12-28T10:00:00Z')

describe('an address a platform verified', () => {
  const owner = { id: 'u_1', role: 'owner' as const, email: 'amir@example.test' }

  it('links by itself to the one user it is, where it was not only their own word', () => {
    const people = { users: [owner] }
    expect(emailLinks(people, 'personal', 'slack:T1:U1', 'Amir@Example.test')).toBe('u_1')
    // Somebody else's address, an identity somebody has, and no address: nobody.
    expect(emailLinks(people, 'personal', 'slack:T1:U1', 'bea@example.test')).toBeNull()
    expect(
      emailLinks(
        { users: [{ ...owner, linked: ['slack:T1:U1'] }] },
        'personal',
        'slack:T1:U1',
        'amir@example.test',
      ),
    ).toBeNull()
    expect(emailLinks(people, 'personal', 'slack:T1:U1', undefined)).toBeNull()
  })

  it('is only offered where it was the user’s own unchecked word as they joined', () => {
    const made = invite({ users: [owner] }, { by: 'u_1', role: 'member' }, NOW)
    // A team's server: the invitation named no address, so the one Bea typed is hers alone.
    const typed = acceptInvite(made.people, 'team', made.secret, NOW + 1, {
      email: 'bea@example.test',
    })
    expect(typed.user.emailUnchecked).toBe(true)
    expect(emailLinks(typed.people, 'team', 'slack:T1:U2', 'bea@example.test')).toBeNull()
    // Invited at that address by an admin: the admin vouched for it.
    const at = invite(
      { users: [owner] },
      { by: 'u_1', role: 'member', email: 'bea@example.test' },
      NOW,
    )
    const vouched = acceptInvite(at.people, 'team', at.secret, NOW + 1, {
      email: 'Bea@example.test',
    })
    expect(vouched.user.emailUnchecked).toBeUndefined()
    expect(emailLinks(vouched.people, 'team', 'slack:T1:U2', 'bea@example.test')).toBe(
      vouched.user.id,
    )
  })

  it('is kept as a user’s once a platform verified it, over their own unchecked word, never over somebody else’s', () => {
    const people = {
      users: [
        { id: 'u_1', role: 'owner' as const },
        {
          id: 'u_2',
          role: 'member' as const,
          email: 'bea@example.test',
          emailUnchecked: true as const,
        },
      ],
    }
    expect(withVerifiedEmail(people, 'u_1', 'Amir@Example.test')?.users[0]).toEqual({
      id: 'u_1',
      role: 'owner',
      email: 'amir@example.test',
    })
    expect(withVerifiedEmail(people, 'u_2', 'bea@example.test')?.users[1]).toEqual({
      id: 'u_2',
      role: 'member',
      email: 'bea@example.test',
    })
    expect(withVerifiedEmail(people, 'u_1', 'bea@example.test')).toBeNull()
    expect(withVerifiedEmail({ users: [owner] }, 'u_1', 'other@example.test')).toBeNull()
  })
})

describe('somebody whose address a platform verified is one user’s', () => {
  it('is linked the first time they speak, with no card, and what they said is answered as theirs', async () => {
    const s = await Server.open({
      home: tmp('tade-link-seamless-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    open.push(s)
    // A team's server: Bea was invited at her address by the owner, who vouched for it.
    await s.team.setMode('u_1', 'team')
    await s.linkIdentity('u_1', 'scripted:P9')
    const bea = await s.team.accept(
      (await s.team.invite('u_1', { role: 'member', email: 'bea@example.test' })).secret,
    )
    const platform = new ScriptedIntegration()
    platform.emails.set('P2', 'Bea@example.test')
    await s.surfaces.add(platform)
    const at = platform.direct('is main green?', 'P2')
    const [said] = await until('her own turn', async () => {
      const all = await s.journal.read({ types: ['said'] })
      return all.length > 0 ? all : null
    })
    expect(said).toMatchObject({ actor: bea.id, detail: { text: 'is main green?' } })
    expect(s.users.users.find((one) => one.id === bea.id)?.linked).toEqual(['scripted:P2'])
    const lines = await s.journal.read({ types: ['identity_linked'] })
    expect(lines.at(-1)).toMatchObject({
      actor: 'system',
      for: bea.id,
      detail: { integration: 'scripted', external: 'P2', how: 'email' },
    })
    // No card, nothing to press, and nobody asked: one line says what happened.
    expect(platform.shownTo(at, 'P2')).toEqual([])
    expect(s.surfaces.waiting('u_1')).toEqual([])
    await until('the line', () => platform.shown(at).length === 1)
    expect(platform.shown(at)[0]?.text).toBe(
      'Your Scripted account is linked to you on this Tade Server, by its verified address. On it.',
    )
  })

  it('is shown the card as before where the address is somebody’s own unchecked word', async () => {
    const s = await Server.open({
      home: tmp('tade-link-unchecked-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    open.push(s)
    await s.team.setMode('u_1', 'team')
    await s.linkIdentity('u_1', 'scripted:P9')
    await s.team.accept((await s.team.invite('u_1', { role: 'member' })).secret, {
      email: 'bea@example.test',
    })
    const platform = new ScriptedIntegration()
    platform.emails.set('P2', 'bea@example.test')
    await s.surfaces.add(platform)
    platform.direct('hello', 'P2')
    await until('the offer', () => s.team.offers('u_2').length === 1)
    expect(s.users.users.find((one) => one.id === 'u_2')?.linked).toBeUndefined()
    expect(await s.journal.read({ types: ['said'] })).toEqual([])
  })
})

describe('a Slack link, end to end', () => {
  it('is one short card, one press on the page, Sign in with Slack, and the message answered — and keeps the address Slack verified', async () => {
    const fake = await new FakeSlack().start()
    open.push({ close: () => fake.stop() })
    const app = { client: `${TEAM}.c11e47`, secret: 'shh-client-secret' }
    fake.made.push({
      app: 'A0MADE0001',
      manifest: {},
      client: app.client,
      secret: app.secret,
      signing: 's',
    })
    const keys: Record<string, string> = {
      'extensions.intake.slack_client_id': app.client,
      'extensions.intake.slack_client_secret': app.secret,
    }
    let origin = 'http://127.0.0.1'
    const s = await Server.open({
      home: tmp('tade-link-slack-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
      links: {
        providers: [
          slackOpenId(
            { origin: () => origin, secret: async (path) => keys[path] ?? null, fetch },
            { api: fake.api, authorize: 'https://slack.example/openid' },
          ),
        ],
      },
    })
    open.push(s)
    origin = `http://127.0.0.1:${s.port}`
    await s.surfaces.add(fake.integration())

    // Nothing here has Amir's address yet: the card, one line and one button.
    fake.dm('is main green?')
    const card = await until('the card, to him alone', () =>
      fake.ephemerals.find((one) => one.user === PERSON),
    )
    expect(card.text).toBe("*Link your Slack account to Tade* and I'll answer right away.")
    expect(card.buttons.map((one) => one.label)).toEqual(['Link your account'])
    const secret = /#t=(lk_[A-Za-z0-9_-]+)$/.exec(card.buttons[0]?.url ?? '')?.[1] ?? ''
    expect(await s.journal.read({ types: ['said'] })).toEqual([])

    // The page's one press: signed in (a device here), it sends the browser to Slack.
    const local = await s.linked!.enrol('u_1', {
      key: makeDeviceKey().publicKey,
      label: 'a browser',
      kind: 'local',
    })
    const token = s.linked!.sessionFor(local.id).token
    const begun = (await fetch(`${origin}/v1/link/begin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ t: secret }),
    }).then((r) => r.json())) as { go: string }
    const go = new URL(begun.go)
    expect(go.searchParams.get('team')).toBe(TEAM)
    // Slack signs him in and sends the browser back with a code the fake trades for an id_token.
    const code = fake.signIn(app.client, go.searchParams.get('nonce') ?? '')
    const back = await fetch(
      `${origin}/link/slack/back?${new URLSearchParams({ code, state: go.searchParams.get('state') ?? '' })}`,
      { redirect: 'manual' },
    )
    expect(back.headers.get('location')).toBe('/link#done=Sign%20in%20with%20Slack')
    expect(s.users.users[0]?.linked).toEqual([`slack:${TEAM}:${PERSON}`])
    const [said] = await until('his own turn', async () => {
      const all = await s.journal.read({ types: ['said'] })
      return all.length > 0 ? all : null
    })
    expect(said).toMatchObject({ actor: 'u_1', detail: { text: 'is main green?' } })
    // The address Slack verified is his now: the next platform that verifies it links by itself.
    expect(s.users.users[0]?.email).toBe('amir@example.test')
    expect(s.users.users[0]?.emailUnchecked).toBeUndefined()
  })
})
