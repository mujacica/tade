import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core/events'
import type { SaidHit } from '@tade/journal-index-core'
import { makeScriptedSaidIndex } from '@tade/journal-index-scripted'
import type { ConversationId } from '@tade/protocol/frames'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { bumpEpoch } from '../src/home.ts'
import { JOURNAL_READ, ServerSaid, saidOf } from '../src/said.ts'
import { Server, type ServerOptions } from '../src/server.ts'

// Searching past conversations on a Tade Server: every line of every conversation read into the
// index of what was said as the journal writes it, found by its words only inside what the person
// asking may see, carried on across a restart, read again for a journal begun again, and forgotten
// with a person erased or a task's words let go of.

const open: Server[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

/**
 * The time, never the same twice. Lines of two conversations written in one millisecond are
 * ordered by the conversation's name, so a fast runner found them out of the order they were said.
 */
let last = 0
const clock = () => {
  last = Math.max(last + 1, Date.now())
  return last
}

async function server(home = tmp('tade-said-server-'), over: Partial<ServerOptions> = {}) {
  const one = await Server.open({
    home,
    socket: false,
    clock,
    journal: { batch: { events: 64, ms: 1 } },
    ...over,
  })
  open.push(one)
  return one
}

/** A team of three, `pay` granted to u_1 alone. */
function team(home: string): void {
  mkdirSync(home, { recursive: true })
  writeFileSync(
    join(home, 'people.yaml'),
    [
      'users:',
      '  - id: u_1',
      '    role: owner',
      '  - id: u_2',
      '    role: member',
      'grants:',
      '  projects:',
      '    pay:',
      '      u_3: read',
      '',
    ].join('\n'),
  )
}

const said = (one: Server, conversation: string, text: string, user = 'u_1') =>
  one.conversations.say(conversation as ConversationId, text, {
    user,
    surface: 'desk',
    key: `${conversation}:${text}`,
  })

/** What a search finds, asked again until it settles on `want` or a deadline passes. */
async function found(
  one: Server,
  user: string,
  words: string[],
  want: number,
  tasksOnly = false,
): Promise<SaidHit[]> {
  const until = Date.now() + 5_000
  for (;;) {
    const hits = (await one.findSaid(user, { words, limit: 20, tasksOnly })) ?? []
    if (hits.length === want || Date.now() > until) return hits
    await new Promise((done) => setTimeout(done, 10))
  }
}

describe('past conversations on a server', () => {
  it('finds what was said in every conversation, newest first, each line by whose words it is', async () => {
    const one = await server()
    await said(one, 'orchestrator:u_1', 'is the lighthouse deploy done?')
    await one.conversations.reply(
      'orchestrator:u_1' as ConversationId,
      'The lighthouse deploy finished.',
      { author: 'orchestrator:u_1', for: 'u_1', surface: 'desk' },
    )
    await said(one, 'agent:web/login', 'check the lighthouse score')
    await one.conversations.thread('web/login', {
      author: 'slack:U9',
      surface: 'slack',
      text: 'the lighthouse score dropped',
      for: 'u_1',
      actor: 'integration:slack',
    })
    const hits = await found(one, 'u_1', ['lighthouse'], 4)
    expect(hits.map((hit) => [hit.conversation, hit.kind])).toEqual([
      ['thread:web/login', 'sent'],
      ['agent:web/login', 'sent'],
      ['orchestrator:u_1', 'reply'],
      ['orchestrator:u_1', 'sent'],
    ])
    expect(hits[0]).toMatchObject({ task: 'web/login', project: 'web', author: 'slack:U9' })
    expect(hits[2]).toMatchObject({ for: 'u_1', project: null, author: 'orchestrator:u_1' })
    // Only what is about tasks, where that is asked for.
    const tasks = await found(one, 'u_1', ['lighthouse'], 2, true)
    expect(tasks.map((hit) => hit.conversation)).toEqual(['thread:web/login', 'agent:web/login'])
    await said(one, 'agent:pay/refunds', 'a lighthouse refund')
    expect(await found(one, 'u_1', ['lighthouse'], 5)).toHaveLength(5)
    const asked = (over: object) =>
      one.findSaid('u_1', { words: ['lighthouse'], limit: 9, ...over })
    expect((await asked({ project: 'pay' }))?.map((hit) => hit.conversation)).toEqual([
      'agent:pay/refunds',
    ])
    expect((await asked({ task: 'web/login' }))?.map((hit) => hit.conversation)).toEqual([
      'thread:web/login',
      'agent:web/login',
    ])
  })

  it('shows a person only their own conversation with Tade and the projects they may read', async () => {
    const home = tmp('tade-said-server-')
    team(home)
    const one = await server(home)
    await one.team.setMode('u_1', 'team')
    await said(one, 'orchestrator:u_1', 'budget for pay, mine', 'u_1')
    await said(one, 'orchestrator:u_2', 'budget for web, mine', 'u_2')
    await said(one, 'agent:pay/refunds', 'the budget is tight', 'u_1')
    await said(one, 'agent:web/login', 'the budget is fine', 'u_1')
    const owner = await found(one, 'u_1', ['budget'], 3)
    expect(owner.map((hit) => hit.conversation)).toEqual([
      'agent:web/login',
      'agent:pay/refunds',
      'orchestrator:u_1',
    ])
    const member = await found(one, 'u_2', ['budget'], 2)
    expect(member.map((hit) => hit.conversation)).toEqual(['agent:web/login', 'orchestrator:u_2'])
  })

  it('carries on across a restart, and reads a journal begun again from its first line', async () => {
    const home = tmp('tade-said-server-')
    const first = await server(home)
    await said(first, 'agent:web/login', 'the harbour lights')
    expect(await found(first, 'u_1', ['harbour'], 1)).toHaveLength(1)
    await first.close()
    open.splice(open.indexOf(first), 1)
    const again = await server(home)
    await said(again, 'agent:web/login', 'more harbour lights')
    expect(await found(again, 'u_1', ['harbour'], 2)).toHaveLength(2)
    await again.close()
    open.splice(open.indexOf(again), 1)
    const epoch = (await bumpEpoch(home)).epoch.id
    const index = makeScriptedSaidIndex()
    const third = await server(home, { makeSaidIndex: () => index })
    expect(await found(third, 'u_1', ['harbour'], 2)).toHaveLength(2)
    expect((await index.read(JOURNAL_READ))?.record).toBe(epoch)
  })

  it('forgets everything a person said, and a task whose words were let go of', async () => {
    const one = await server()
    await said(one, 'orchestrator:u_1', 'my secret plan')
    await said(one, 'agent:web/login', 'the plan for login')
    await said(one, 'agent:pay/refunds', 'the plan for refunds')
    expect(await found(one, 'u_1', ['plan'], 3)).toHaveLength(3)
    await one.said?.forgetTask('pay/refunds')
    // Which is left, not in what order: two hits for one word tie, and a tie has no order.
    expect((await found(one, 'u_1', ['plan'], 2)).map((hit) => hit.conversation).sort()).toEqual([
      'agent:web/login',
      'orchestrator:u_1',
    ])
    await one.said?.forgetPerson('u_1')
    expect(await found(one, 'u_1', ['plan'], 0)).toEqual([])
  })

  it('never answers with a key the server holds, kept before the line or after it', async () => {
    const home = tmp('tade-said-server-')
    const one = await server(home)
    let written = 0
    const key = (value: string) => {
      const path = join(home, 'config.yaml')
      writeFileSync(
        path,
        ['extensions:', '  intake:', `    slack_bot_token: ${value}`, ''].join('\n'),
      )
      // Each write a second apart, so it is read again however fast the two came.
      written += 1
      utimesSync(path, written * 1_000, written * 1_000)
    }
    // Held after the line was kept: taken out of what is answered all the same.
    await said(one, 'agent:web/login', 'the lantern key is lanternquiet4471 for now')
    expect(await found(one, 'u_1', ['lantern'], 1)).toHaveLength(1)
    key('lanternquiet4471')
    const [late] = await found(one, 'u_1', ['lantern'], 1)
    expect(late?.passage).toBe('the lantern key is … for now')
    // Held before: never kept, so the key itself finds nothing.
    key('harbourtide9902')
    await said(one, 'agent:web/login', 'the harbour key is harbourtide9902 today')
    const [early] = await found(one, 'u_1', ['harbour'], 1)
    expect(early?.passage).toBe('the harbour key is … today')
    expect(await one.findSaid('u_1', { words: ['harbourtide9902'], limit: 5 })).toEqual([])
    // A key once held stays held: taken out of the file, it may still be in what was said.
    expect(one.knownKeys()).toEqual(expect.arrayContaining(['lanternquiet4471', 'harbourtide9902']))
  })

  it('stays open with search off where the index of what was said cannot be had, and says why', async () => {
    const one = await server(tmp('tade-said-server-'), {
      makeSaidIndex: () => {
        throw new Error('no sqlite here')
      },
    })
    expect(one.said).toBeNull()
    expect(await one.findSaid('u_1', { words: ['x'], limit: 5 })).toBeNull()
    const [warning] = await one.journal.read({ types: ['warning'] })
    expect(String(warning?.detail.message)).toContain('no sqlite here')
  })
})

describe('a line of a conversation, as the index keeps it', () => {
  const line = (over: Partial<TadeEvent> = {}): TadeEvent =>
    ({
      seq: 9,
      ts: '2026-12-15T10:00:00.000Z',
      type: 'said_back',
      urgency: 'routine',
      actor: 'agent:web/login',
      for: 'u_2',
      task: 'web/login',
      lane: null,
      run: null,
      detail: { conversation: 'agent:web/login', n: 1 },
      ...over,
    }) as TadeEvent
  const message = (text: string | null) =>
    ({
      conversation: 'agent:web/login',
      role: 'agent',
      author: 'agent:web/login',
      surface: 'desk',
      text,
    }) as const

  it('is cleaned of the keys the server knows, and nothing for a line with no words', () => {
    expect(saidOf(line(), message('the key is zz-key-7781 here'), ['zz-key-7781'])).toMatchObject({
      conversation: 'agent:web/login',
      n: 9,
      kind: 'reply',
      for: 'u_2',
      project: 'web',
      text: 'the key is … here',
    })
    expect(saidOf(line(), message(null))).toBeNull()
    expect(saidOf(line(), message('  '))).toBeNull()
    expect(saidOf(line(), undefined)).toBeNull()
    expect(saidOf(line({ type: 'usage' }), message('words'))).toBeNull()
  })

  it('is the person’s whose conversation with Tade it is, whatever the line says', () => {
    const mine = line({
      for: 'u_9',
      task: null,
      detail: { conversation: 'orchestrator:u_1', n: 1 },
    })
    expect(
      saidOf(mine, { ...message('hello'), role: 'tade', author: 'orchestrator:u_1' }),
    ).toMatchObject({
      for: 'u_1',
      project: null,
      task: null,
    })
  })

  it('says a line it could not keep, and keeps the next', async () => {
    const index = makeScriptedSaidIndex()
    const troubles: string[] = []
    let deliver: (event: TadeEvent) => Promise<void> = async () => {}
    const kept = await ServerSaid.start({
      index,
      follow: (one) => {
        deliver = one.deliver
        return { close: () => {} }
      },
      messageOf: async () => message('words to keep'),
      epoch: () => 'e1',
      trouble: (words) => troubles.push(words),
    })
    index.failNextPut(new Error('disk full'))
    await deliver(line({ seq: 1 }))
    await deliver(line({ seq: 2 }))
    expect(troubles).toEqual(['line 1 of the journal was not kept for search: disk full'])
    expect(
      (await kept.search('u_1', () => true, { words: ['words'], limit: 5 })).map((hit) => hit.n),
    ).toEqual([2])
    await kept.close()
  })
})
