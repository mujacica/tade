import { until as untilIn } from '@tade/integrations-core/conformance'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { LinkProvider } from '../src/link-providers.ts'
import { Server } from '../src/server.ts'

// Phase 4 of account linking (decision 3a): on a team's server, somebody nobody here is linked
// to asks for access from their Link-your-account card; every admin and the owner get one
// question in their Inbox; Approve sends them a /join link that makes them a member with that
// platform account linked once they make a passkey; nobody is admitted by themselves. Guests
// and people of other organisations cannot ask. Against the scripted platform.

const until = <T>(
  what: string,
  ready: () => T | null | undefined | false | Promise<T | null | undefined | false>,
) => untilIn(what, ready, 30_000)

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

const scripted: LinkProvider = {
  name: 'scripted',
  kind: 'identity',
  label: 'Sign in with Scripted',
  ready: async () => null,
  begin: async () => 'https://scripted.example/authorize',
  finish: async () => ({ identity: 'scripted:P2', confirmed: true }),
}

async function team() {
  const s = await Server.open({
    home: tmp('tade-link-access-'),
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
    links: { providers: [scripted] },
  })
  open.push(s)
  await s.team.setMode('u_1', 'team')
  const ann = await s.team.accept((await s.team.invite('u_1', { role: 'admin' })).secret, {
    name: 'Ann',
  })
  await s.linkIdentity('u_1', 'scripted:P1')
  const platform = new ScriptedIntegration()
  platform.people.set('P3', 'A guest')
  await s.surfaces.add(platform)
  /** The open access questions, by whose Inbox they are in. */
  const asked = async () =>
    (await s.journal.read({ types: ['question_asked'] })).filter((one) =>
      String(one.detail.id).includes('access-'),
    )
  /** An approver answers in their Inbox, as their own Tade writes it (`journalFor`). */
  const answer = (id: string, user: string, picked: 0 | 1) =>
    s.append({
      type: 'question_answered',
      actor: user,
      for: user,
      detail: { id, answer: picked === 0 ? 'Approve' : 'Decline', picked, by: 'person' },
    })
  return { s, ann, platform, asked, answer }
}

/** The person's card and its Request access press. */
async function requestAccess(platform: ScriptedIntegration, person: string) {
  const at = platform.direct('hello', person)
  const [card] = await until('their card', () => {
    const shown = platform.shownTo(at, person)
    return shown.length > 0 ? shown : null
  })
  const button = card?.buttons?.find((one) => one.label === 'Request access')
  expect(button).toBeTruthy()
  const receipt = { at, external: 'card', key: 'card' }
  platform.press(receipt, button?.value ?? '', person)
  return at
}

describe('somebody nobody here is linked to, asking for access on a team’s server', () => {
  it('is put to every admin and the owner, and Approve sends them a link that makes them a member with that account linked', async () => {
    const { s, ann, platform, asked, answer } = await team()
    const at = await requestAccess(platform, 'P2')
    const questions = await until('asked of each approver', async () => {
      const now = await asked()
      return now.length === 2 ? now : null
    })
    expect(questions.map((one) => one.for).sort()).toEqual(['u_1', ann.id].sort())
    expect(String(questions[0]?.detail.question)).toContain(
      'Somebody else in Scripted on Scripted asks for access',
    )
    await until('told it is asked', () =>
      platform.shownTo(at, 'P2').some((one) => one.text.startsWith('Asked: an admin')),
    )
    // Nobody admitted by themselves: no user, nothing linked, until somebody approves.
    expect(s.users.users.some((one) => one.linked?.includes('scripted:P2'))).toBe(false)
    // A member who may not approve anybody answering it changes nothing.
    const cal = await s.team.accept((await s.team.invite('u_1', { role: 'member' })).secret)
    const mine = questions.find((one) => one.for === ann.id)
    await answer(String(mine?.detail.id), cal.id, 0)
    await until('their answer refused', async () =>
      (await s.journal.read({ types: ['warning'] })).some((one) =>
        String(one.detail.message).includes('who may not approve anybody'),
      ),
    )
    expect(platform.told).toEqual([])
    // Ann approves in her Inbox: the owner's question leaves theirs, and P2 is sent a link.
    await answer(String(mine?.detail.id), ann.id, 0)
    const told = await until('their link, in their DM', () =>
      platform.told.find((one) => platform.shown(one.at)[0]?.text.includes('/join#i=')),
    )
    const link = /\/join#i=(\S+)/.exec(platform.shown(told.at)[0]?.text ?? '')?.[1] ?? ''
    await until('the other question withdrawn', async () =>
      (await s.journal.read({ types: ['question_withdrawn'] })).some((one) => one.for === ann.id),
    )
    // Taking the link up (the desk's passkey ceremony, Team.accept) makes them a member, linked.
    const made = await s.team.accept(link, { name: 'Somebody else' })
    expect(made.role).toBe('member')
    expect(s.team.user(made.id)?.linked).toEqual(['scripted:P2'])
    const line = (await s.journal.read({ types: ['identity_linked'] })).find(
      (one) => one.for === made.id,
    )
    expect(line?.detail).toMatchObject({ external: 'P2', how: 'request' })
  })

  it('declined, tells them, and makes nobody', async () => {
    const { s, platform, asked, answer } = await team()
    await requestAccess(platform, 'P2')
    const [question] = await until('asked', async () => {
      const now = await asked()
      return now.length === 2 ? now : null
    })
    await answer(String(question?.detail.id), String(question?.for), 1)
    await until('told no', () =>
      platform.told.some((one) =>
        platform.shown(one.at)[0]?.text.includes('declined your request'),
      ),
    )
    expect(s.users.users.some((one) => one.linked?.includes('scripted:P2'))).toBe(false)
    expect(
      (await s.journal.read({ types: ['user_invited'] })).filter((one) => one.detail.request),
    ).toEqual([])
  })

  it('is asked once while it waits, and a guest or somebody of another organisation cannot ask', async () => {
    const { s, platform, asked } = await team()
    const at = await requestAccess(platform, 'P2')
    await until('asked', async () => (await asked()).length === 2)
    platform.press({ at, external: 'card', key: 'card' }, 'access|P2', 'P2')
    await until('told it waits already', () =>
      platform.shownTo(at, 'P2').some((one) => one.text.startsWith('You asked already')),
    )
    expect(await asked()).toHaveLength(2)
    // A guest of the workspace is outside: no card is offered, and a crafted press asks nobody.
    platform.outside.add('P3')
    const theirs = platform.direct('hello', 'P3')
    await s.surfaces.settled()
    expect(platform.shownTo(theirs, 'P3')).toEqual([])
    // A press nobody offered them, crafted as the platform would deliver it.
    platform.deliver({
      kind: 'press',
      id: 'ev-crafted',
      at: theirs,
      author: { id: 'P3' },
      action: 'access',
      value: 'access|P3',
      on: 'x',
    })
    await until('told they cannot ask', () =>
      platform
        .shownTo(theirs, 'P3')
        .some((one) => one.text.startsWith('Only members of this workspace')),
    )
    expect(await asked()).toHaveLength(2)
  })
})
