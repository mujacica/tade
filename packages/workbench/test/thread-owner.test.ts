import { writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { TADE } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { durableLaunchOf, endDurableHost } from '../../../test/fixtures/durable.ts'
import { claudeHas, defaultOf, fakeClaude, OPUS_55 } from '../../../test/fixtures/fake-claude.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  openThreadAgent,
  stopThreadAgent,
  ThreadAgentNotStarted,
  threadAgentIn,
  threadKnowsOf,
} from '../src/chats.ts'
import { agentSearchesThreads } from '../src/search-threads.ts'
import { ThreadWords } from '../src/thread-words.ts'
import { Workbench } from '../src/workbench.ts'

// A thread's own agent where there is an orchestrator a company, over a real workbench: which
// account it runs on, what it is told, and what its thread says when it did not start. `claude`
// is a script, and every company, project and account is made up.

const { PATH, PI_OFFLINE } = process.env
let home: string
let client: Workbench
let somewhere: string
let words: ThreadWords

async function open(nw = 'orchestrator: { account: nw-team }', own = 'spare') {
  const at = (name: string) => {
    const dir = tmp(`tade-thread-owner-${name}-`)
    claudeHas(dir, `${name}@example.test`, [defaultOf(OPUS_55), OPUS_55])
    return dir
  }
  writeFileSync(
    join(home, 'config.yaml'),
    `orchestrator: { per_company: true, account: ${own} }
workers: { accounts: { durable: bf-team } }
accounts:
  nw-team: { harness: durable, company: northwind, folder: ${at('nw')} }
  bf-team: { harness: durable, company: bluefin, folder: ${at('bf')} }
  spare: { harness: durable, folder: ${at('spare')} }
groups:
  northwind: { title: Northwind, company: true, ${nw} }
  bluefin: { title: Bluefin, company: true, orchestrator: { account: bf-team } }
  acme: { title: Acme, company: true }
projects:
  ledger: { root: ${mkrepo().root}, group: northwind, links: [{ account: nw-team }] }
  tides: { root: ${mkrepo().root}, group: bluefin, links: [{ account: bf-team }] }
`,
  )
  client = await Workbench.open({
    home,
    version: '9.9.9',
    harnessHome: tmp('tade-thread-owner-own-'),
  })
  words = new ThreadWords(
    home,
    (input) => client.log.append(input),
    (thread) => client.whoseThread(`here/${thread.slice('topic:'.length)}`),
  )
}

beforeEach(() => {
  const claude = fakeClaude()
  process.env.PATH = `${claude.bin}${delimiter}${PATH}`
  delete process.env.PI_OFFLINE
  home = tmp('tade-thread-owner-')
  somewhere = tmp('tade-thread-owner-cwd-')
})

afterEach(async () => {
  await client.stopEverything().catch(() => {})
  await client.close().catch(() => {})
  endDurableHost(home)
  process.env.PATH = PATH
  if (PI_OFFLINE !== undefined) process.env.PI_OFFLINE = PI_OFFLINE
})

const tell = (type: 'place_made' | 'place_owned' | 'thread_moved', detail: object) =>
  client.log.append({ type, detail: { ...detail, by: 'you' } })
const channel = (id: string, owner?: string) =>
  tell('place_made', { place: `channel:${id}`, name: id, ...(owner ? { owner } : {}) })
const topic = (thread: string, home: string, title = 'where do you live') =>
  client.log.append({
    type: 'thread_started',
    detail: { thread, home, title, said: title, by: 'you' },
  })
const lane = (thread: string) => client.lane(`here/${thread.slice('topic:'.length)}/agent` as never)
const say = (thread: string, text: string) =>
  words.say(thread, text, { key: `${thread}${text}`, surface: 'tade' })
const opening = (thread: string) => {
  const at = lane(thread)
  if (!at) throw new Error(`${thread} has no lane`)
  return JSON.stringify(durableLaunchOf(at.spec.args))
}
const trouble = () => client.log.read({ types: ['thread_trouble'] })

/** An agent's turn ends having said this last, as its supervisor tells what threads asked. */
async function ends(task: string, said: string) {
  const before = (await client.log.read({ types: ['said_back'] })).length
  client.threadAsks.ended(task, said)
  await vi.waitFor(async () =>
    expect((await client.log.read({ types: ['said_back'] })).length).toBeGreaterThan(before),
  )
}

describe('a thread’s own agent in a company’s channel', () => {
  it('starts on that company’s account, though new agents run as another’s', async () => {
    await open()
    await channel('northwind', 'northwind')
    await topic('topic:q1', 'channel:northwind')
    await openThreadAgent(client, 'topic:q1', { cwd: somewhere })
    expect(lane('topic:q1')?.account).toBe('nw-team')
    expect(client.senderOf('here/q1')).toEqual({ projects: [], of: 'northwind' })
  }, 60_000)

  it('starts in #general on an account that carries what is nobody’s', async () => {
    await open()
    await topic('topic:q2', 'channel:general')
    await openThreadAgent(client, 'topic:q2', { cwd: somewhere })
    expect(lane('topic:q2')?.account).toBe('spare')
  }, 60_000)

  it('that cannot start says why in its thread, once, and is thrown as that', async () => {
    await open()
    await channel('acme', 'acme')
    await topic('topic:q3', 'channel:acme')
    for (let i = 0; i < 2; i++)
      await expect(threadAgentIn(client, 'topic:q3', { cwd: somewhere })).rejects.toBeInstanceOf(
        ThreadAgentNotStarted,
      )
    const said = await trouble()
    expect(said).toHaveLength(1)
    expect(said[0]?.detail).toMatchObject({ thread: 'topic:q3', with: 'acme' })
    expect(said[0]?.detail.says).toMatch(
      /^This thread's own agent could not start: This thread is Acme's, and .* is not\. Give Acme an account/,
    )
    expect(lane('topic:q3')).toBeNull()
  }, 60_000)

  it('whose company is gone starts nowhere, and never as Tade’s', async () => {
    await open()
    await channel('old', 'fabrikam')
    await topic('topic:q4', 'channel:old')
    await expect(threadAgentIn(client, 'topic:q4', { cwd: somewhere })).rejects.toThrow(
      'not a company here any more',
    )
    expect(lane('topic:q4')).toBeNull()
  }, 60_000)
})

describe('a channel given to another company', () => {
  it('has its threads’ agents begin again, told nothing said before', async () => {
    await open()
    await channel('desk')
    await topic('topic:d1', 'channel:desk')
    await say('topic:d1', 'the old secret')
    await openThreadAgent(client, 'topic:d1', { cwd: somewhere, prompt: 'the old secret' })
    await ends('here/d1', 'an old answer')
    expect(lane('topic:d1')?.account).toBe('spare')
    await stopThreadAgent(client, 'topic:d1')

    await tell('place_owned', { place: 'channel:desk', owner: 'northwind' })
    await say('topic:d1', 'a new question')
    const back = await threadAgentIn(client, 'topic:d1')
    expect(back.told).toBe(true)
    expect(lane('topic:d1')?.account).toBe('nw-team')
    const [fresh] = await client.log.read({ types: ['conversation_unresumable'] })
    expect(fresh?.task).toBe('here/d1')
    const told = opening('topic:d1')
    expect(told).not.toContain('old secret')
    expect(told).not.toContain('old answer')

    // From there on its conversation is the new owner's, and is carried on.
    await stopThreadAgent(client, 'topic:d1')
    await threadAgentIn(client, 'topic:d1')
    expect(await client.log.read({ types: ['conversation_unresumable'] })).toHaveLength(1)
  }, 90_000)
})

describe('what a company’s thread finds of the others', () => {
  it('is that company’s threads, and what was said with it', async () => {
    await open()
    await channel('northwind', 'northwind')
    await channel('bluefin', 'bluefin')
    await topic('topic:n1', 'channel:northwind', 'Refunds')
    await topic('topic:n2', 'channel:northwind', 'Asking')
    await topic('topic:b1', 'channel:bluefin', 'Tides')
    await topic('topic:g1', 'channel:general', 'Fan')
    await topic('topic:m1', 'channel:general', 'Moved')
    for (const one of ['topic:n1', 'topic:b1', 'topic:g1']) await say(one, `ledger word in ${one}`)
    await say('topic:m1', 'ledger word before')
    await tell('thread_moved', { thread: 'topic:m1', into: 'channel:northwind' })
    await say('topic:m1', 'ledger word after')
    const find = (task: string) =>
      agentSearchesThreads(client, { task, input: { text: 'ledger word' } })
    const northwind = await find('here/n2')
    expect(northwind).toContain('topic:n1')
    expect(northwind).toContain('word after')
    for (const not of ['topic:b1', 'topic:g1', 'word before', 'Tides', 'Fan'])
      expect(northwind).not.toContain(not)
    const tade = await find('here/m1')
    expect(tade).not.toContain('topic:g1')
    const general = await find('here/g1')
    expect(general).not.toContain('topic:n1')
  })

  it('knows no note about everything, and its summary of its channel is its own', async () => {
    await open()
    await channel('desk')
    await topic('topic:s1', 'channel:desk', 'One')
    await topic('topic:s2', 'channel:desk', 'Two')
    await words.summary('topic:s1', 'what Tade summed up', Date.now(), {
      author: 'tade',
      surface: 'tade',
    })
    await client.remember('be brief')
    const before = await threadKnowsOf(client, 'topic:s2', client.memory.all())
    expect(before.summaries.map((one) => one.summary)).toEqual(['what Tade summed up'])
    expect(before.notes).toHaveLength(1)
    await tell('place_owned', { place: 'channel:desk', owner: 'northwind' })
    const after = await threadKnowsOf(client, 'topic:s2', client.memory.all())
    expect(after.summaries).toEqual([])
    expect(after.notes).toEqual([])
    expect(client.whoseThread('here/s2')).toEqual({ with: 'northwind' })
    expect(client.whoseThread('ledger/fix')).toEqual({})
    await tell('place_owned', { place: 'channel:desk', owner: TADE })
    expect(client.whoseThread('here/s2')).toEqual({ with: TADE })
  })
})
