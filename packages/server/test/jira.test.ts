import type { TadeEvent } from '@tade/core/events'
import type { ConversationRef } from '@tade/integrations-core'
import { until } from '@tade/integrations-core/conformance'
import { FakeJira, HOST, PERSON, SECRET, STRANGER, TADE } from '@tade/integrations-jira/fake'
import type { ConversationId } from '@tade/protocol/frames'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Server } from '../src/server.ts'

// Jira, through the server (design §17 phase 7): a comment or an assignment
// the fake site sends over HTTP to the server's one door, verified there by
// the webhook's secret, and heard as the owner's turn — answered as a comment
// on the issue. Against the fake Jira, never a real site or token.

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

const PERSON_ID = `jira:${HOST}:${PERSON}`

/** The owner's Tade, as far as a surface sees it: each thing the person says is a turn that answers. */
function ownersTade(s: Server, turn: (text: string) => string) {
  const held = s.turns.hold('u_1', async () => true)
  const conversation = 'orchestrator:u_1' as ConversationId
  let chain = Promise.resolve()
  const unheard = s.conversations.onSaid((event, text) => {
    if (event.detail.conversation !== conversation) return
    const surface = String(event.detail.surface)
    chain = chain.then(async () => {
      held.moved(true)
      await until('the turn written', () => s.turns.inFlight(conversation) !== null)
      await s.conversations.reply(conversation, turn(text), {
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

describe('Jira over the door', () => {
  it('hears an assignment the door verified as the owner’s turn about its issue, answers on it, and asks the owner about a stranger', async () => {
    const s = await Server.open({
      home: tmp('tade-jira-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    open.push(s)
    ownersTade(s, (text) => `Read: ${text.split('\n')[0]}`)
    s.holdHooks({
      secret: (source) => (source === 'jira' ? SECRET : null),
      match: async () => [],
      wake: () => {},
    })
    const fake = new FakeJira()
    const refused: number[] = []
    let posting = Promise.resolve()
    fake.deliver = (delivery) => {
      posting = posting.then(async () => {
        const res = await fetch(`http://127.0.0.1:${s.port}/hooks/jira`, {
          method: 'POST',
          headers: delivery.headers,
          body: delivery.body,
        })
        if (!res.ok) refused.push(res.status)
      })
    }
    await s.surfaces.add(fake.integration())

    // The owner linked, a stranger not: a proposal for the owner, said on the issue, and nothing runs.
    await s.linkIdentity('u_1', PERSON_ID)
    const theirs = fake.mention('deploy everything', STRANGER)
    await until('the proposal', () => fake.shownIn(theirs).length === 1)
    expect(fake.shownIn(theirs)[0]?.text).toContain('asked for something here')
    // How they link is a code of their own, never the owner's command on the server.
    expect(fake.shownIn(theirs)[0]?.text).toContain('take a link code')
    expect(fake.shownIn(theirs)[0]?.text).not.toContain('tade server people link')
    expect(await lines(s, 'said')).toEqual([])

    const issue = fake.open('Refunds double-charge', 'Seen twice this week on retries.')
    fake.assign(issue, TADE)
    const at: ConversationRef = { integration: 'jira', place: HOST, thread: issue }
    await until('the answer', () =>
      fake.shownIn(issue).some((one) => one.text.startsWith('Read: Jira issue ENG-')),
    )
    // Picked up: the issue moved to in progress, Jira's own way of saying so.
    expect(fake.progressIn(issue)).toBe('working')
    const [said] = await lines(s, 'said')
    expect(said?.detail).toMatchObject({
      conversation: 'orchestrator:u_1',
      surface: `jira:${at.place}/${at.thread}`,
    })
    expect(String(said?.detail.text)).toContain('Seen twice this week on retries.')

    // The same delivery again: heard once.
    fake.again()
    await posting
    await s.surfaces.settled()
    expect(await lines(s, 'said')).toHaveLength(1)

    // A forged one: refused at the door, never read.
    const forged = await fetch(`http://127.0.0.1:${s.port}/hooks/jira`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature': 'sha256=00' },
      body: '{"webhookEvent":"comment_created"}',
    })
    expect(forged.ok).toBe(false)
    expect(refused).toEqual([])
  })
})
