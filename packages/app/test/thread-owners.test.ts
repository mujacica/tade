import { writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { TADE } from '@tade/core'
import { stopThreadAgent, threadAgentIn, Workbench } from '@tade/workbench'
import { asOrchestrator } from '@tade/workbench/acting-as'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { endDurableHost } from '../../../test/fixtures/durable.ts'
import { claudeHas, defaultOf, fakeClaude, OPUS_55 } from '../../../test/fixtures/fake-claude.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { Heart } from '../src/heart.ts'
import { talkOf } from '../src/talks.ts'
import type { ThreadAct } from '../src/wire/thread-talk.ts'
import { until } from './wire/harness.ts'

// Whose a channel is, over the whole of what runs with no screen: who answers a line in it, what
// its thread says where nobody could, and what each orchestrator may do there. Every company,
// project and account is made up.

const { PATH } = process.env
let home: string
let client: Workbench
let heart: Heart
/** What each orchestrator was asked, whole. */
let asked: Record<string, string[]>

async function open(over: { per_company?: boolean; nw?: string; reaches?: boolean } = {}) {
  const at = (name: string) => {
    const dir = tmp(`tade-owners-${name}-`)
    claudeHas(dir, `${name}@example.test`, [defaultOf(OPUS_55), OPUS_55])
    return dir
  }
  const reaches = over.reaches ? ', tade_reaches: true' : ''
  writeFileSync(
    join(home, 'config.yaml'),
    `orchestrator: { per_company: ${over.per_company ?? true}, account: spare }
workers: { accounts: { durable: spare } }
accounts:
  nw-team: { harness: durable, company: northwind, folder: ${over.nw ?? at('nw')} }
  bf-team: { harness: durable, company: bluefin, folder: ${at('bf')} }
  spare: { harness: durable, folder: ${at('spare')} }
groups:
  northwind: { title: Northwind, company: true, orchestrator: { account: nw-team }${reaches} }
  bluefin: { title: Bluefin, company: true, orchestrator: { account: bf-team }${reaches} }
projects:
  ledger: { root: ${mkrepo().root}, group: northwind, links: [{ account: nw-team }] }
  tides: { root: ${mkrepo().root}, group: bluefin, links: [{ account: bf-team }] }
  notebook: { root: ${mkrepo().root} }
`,
  )
  client = await Workbench.open({
    home,
    version: '9.9.9',
    harnessHome: tmp('tade-owners-own-'),
  })
  heart = await Heart.alone({ client, config: client.config, home, cwd: home }, () => {})
  asked = {}
  for (const id of [TADE, 'northwind', 'bluefin']) {
    const heard: string[] = []
    asked[id] = heard
    heart.orchestrators.of(id).attach({
      ask: async (text: string) => {
        heard.push(text)
        return `${id} answers`
      },
      tell: async (text: string) => {
        heard.push(text)
      },
      busy: () => false,
      onEvent: () => () => {},
    } as never)
  }
  await heart.threads.ready()
}

beforeEach(() => {
  const claude = fakeClaude()
  process.env.PATH = `${claude.bin}${delimiter}${PATH}`
  home = tmp('tade-owners-')
})

afterEach(async () => {
  await heart?.stop().catch(() => {})
  await client?.stopEverything().catch(() => {})
  await client?.close().catch(() => {})
  endDurableHost(home)
  process.env.PATH = PATH
})

const tell = (type: string, detail: Record<string, unknown>) =>
  heart.threads.told(type, detail, 'you')
const channel = (id: string, owner?: string) =>
  tell('place_made', { place: `channel:${id}`, name: id, ...(owner ? { owner } : {}) })
const topic = (thread: string, home: string, title = thread) =>
  tell('thread_started', { thread, home, title, said: title })
/** What `tade_thread` does for one orchestrator, behind the tool host's own gate (`host-scope.ts`). */
const act = (id: string, req: ThreadAct) => asOrchestrator(id, () => heart.threadTools().act(req))
const listed = async (id: string, req = {}) =>
  (await asOrchestrator(id, () => heart.threadTools().list(req))).threads.map((one) => one.thread)
const lines = (thread: string) =>
  (heart.threads.shown()?.fold.byKey.get(thread)?.lines ?? []).map((one) => one.says)
const total = () => Object.values(asked).flat().length
const refused = 'there is no such thing here'

describe('a line in a company’s channel', () => {
  it('is answered by that company’s orchestrator, filed in the thread and said to it alone', async () => {
    await open()
    await channel('northwind', 'northwind')
    await topic('topic:t1', 'channel:northwind')
    await topic('topic:t2', 'channel:general')
    // `@tade` is the channel's own orchestrator, as `@orch` is, never Tade beside it.
    expect(await heart.threadTalk.typed('topic:t1', '@tade hi')).toEqual({
      to: 'tade',
      answer: 'northwind answers',
    })
    await heart.threadTalk.typed('topic:t2', '@orch and here?')
    expect(asked.northwind).toHaveLength(1)
    expect(asked[TADE]).toHaveLength(1)
    expect(asked.northwind?.[0]).toContain('in #northwind')
    const said = await client.log.read({ types: ['said', 'said_back'] })
    expect(said.map((one) => [one.detail.thread, one.detail.with])).toEqual([
      ['topic:t1', 'northwind'],
      ['topic:t1', 'northwind'],
      ['topic:t2', TADE],
      ['topic:t2', TADE],
    ])
  })

  it('shows in the conversation of the one asked alone, once, with its thread and who asked', async () => {
    await open()
    await channel('northwind', 'northwind')
    await channel('secret-launch')
    await tell('thread_linked', { thread: 'topic:t1', into: 'channel:secret-launch' })
    await topic('topic:t1', 'channel:northwind', 'The cut')
    await heart.threadTalk.typed('topic:t1', '@northwind is it time?')
    await heart.threadTalk.typed('topic:t1', '@northwind and now?', { device: 'phone1', key: 'k1' })
    const begun = await heart.threadTalk.start({
      channel: 'channel:northwind',
      text: '@northwind a new one',
      by: 'you',
    })
    await begun.answered
    const entries = (id: string) => talkOf(heart.wire.state, id).transcript.entries
    const at = { key: 'topic:t1', channel: '#northwind', title: 'The cut', fresh: false }
    const mine = entries('northwind').filter((one) => one.kind === 'you')
    expect(mine).toMatchObject([
      { text: 'is it time?', from: 'you', thread: at },
      { text: 'and now?', from: 'device phone1', thread: at },
      { text: 'a new one', from: 'you', thread: { channel: '#northwind', fresh: true } },
    ])
    expect(JSON.stringify(entries('northwind'))).not.toContain('secret-launch')
    // The others' hold that they are there to ask, and nothing else at all.
    const whole = (id: string) =>
      entries(id).map((one) => [one.kind, 'text' in one ? one.text : null])
    expect(whole(TADE)).toEqual([['tade', 'orchestrator ready']])
    expect(whole('bluefin')).toEqual([['tade', "Bluefin's orchestrator is ready"]])

    // Read back, from the journal: the same, and nothing of it for another company.
    const lines = await heart.threads.asked('northwind')
    expect(lines.filter((one) => one.text !== 'The cut')).toMatchObject([
      { text: '@northwind is it time?', from: 'you', in: at },
      { text: '@northwind and now?', from: 'device phone1', in: at },
      { text: '@northwind a new one', from: 'you', in: { fresh: true } },
    ])
    expect(await heart.threads.asked('bluefin')).toEqual([])
  })

  it('goes to the new owner once the channel is given on, or the thread is moved', async () => {
    await open()
    await channel('desk')
    await channel('bluefin', 'bluefin')
    await topic('topic:t1', 'channel:desk')
    await heart.threadTalk.typed('topic:t1', '@orch axolotl')
    await tell('place_owned', { place: 'channel:desk', owner: 'northwind' })
    await heart.threadTalk.typed('topic:t1', '@orch badger')
    await tell('thread_moved', { thread: 'topic:t1', into: 'channel:bluefin' })
    await heart.threadTalk.typed('topic:t1', '@orch capybara')
    expect(asked[TADE]?.join()).toContain('axolotl')
    expect(asked.northwind?.join()).toContain('badger')
    expect(asked.northwind?.join()).not.toContain('axolotl')
    expect(asked.bluefin?.join()).toContain('capybara')
    expect(asked.bluefin?.join()).not.toMatch(/axolotl|badger|desk/)
  })

  it('is told only of the channels that are its orchestrator’s', async () => {
    await open()
    await channel('northwind', 'northwind')
    await channel('secret-launch')
    await topic('topic:t1', 'channel:northwind')
    await tell('thread_linked', { thread: 'topic:t1', into: 'channel:secret-launch' })
    await heart.threadTalk.typed('topic:t1', '@orch hello')
    expect(asked.northwind).toHaveLength(1)
    expect(asked.northwind?.join()).not.toContain('secret-launch')
  })

  it('is nobody’s where the company is gone: said in the thread, and Tade is never asked', async () => {
    await open()
    await channel('old', 'fabrikam')
    await topic('topic:t1', 'channel:old')
    await heart.threadTalk.typed('topic:t1', '@orch who has this?')
    expect(total()).toBe(0)
    expect(lines('topic:t1').at(-1)).toContain('nobody answers in it. Say whose it is now')
  })

  it('goes to Tade with one orchestrator, and its lines say nobody', async () => {
    await open({ per_company: false })
    await channel('northwind', 'northwind')
    await topic('topic:t1', 'channel:northwind')
    await heart.threadTalk.typed('topic:t1', '@orch hi')
    expect(asked[TADE]).toHaveLength(1)
    const said = await client.log.read({ types: ['said', 'said_back'] })
    expect(said.every((one) => !('with' in one.detail))).toBe(true)
  })
})

describe('a thread whose own agent cannot start', () => {
  /** A company whose one account is signed in nowhere. */
  const signedOut = () => open({ nw: tmp('tade-owners-empty-') })

  it('says why, and its owner’s orchestrator answers the first words, once', async () => {
    await signedOut()
    await channel('northwind', 'northwind')
    heart.threads.newDraft('channel:northwind')
    const thread = await heart.threads.sendDraft('@agent where do you live')
    if (!thread) throw new Error('nothing was started')
    await until('it was asked', () => (asked.northwind?.length ?? 0) > 0)
    await until(
      'it answered',
      async () => (await client.log.read({ types: ['said_back'] })).length > 0,
    )
    expect(asked.northwind).toHaveLength(1)
    expect(asked.northwind?.[0]).toContain('where do you live')
    expect(total()).toBe(1)
    const [why, ...more] = await client.log.read({ types: ['thread_trouble'] })
    expect(more).toEqual([])
    expect(why?.detail).toMatchObject({ thread, with: 'northwind' })
    expect(String(why?.detail.says)).toMatch(
      /^This thread's own agent could not start: .+ Northwind is answering instead\.$/,
    )
    expect(lines(thread)).toContain(why?.detail.says)

    // The next line asks the orchestrator itself: once, and nothing is said again.
    await heart.threadTalk.typed(thread, '@orch and now?')
    expect(total()).toBe(2)
    expect(await client.log.read({ types: ['thread_trouble'] })).toHaveLength(1)
  }, 60_000)

  it('says so too where its orchestrator cannot answer', async () => {
    await open()
    await channel('northwind', 'northwind')
    await topic('topic:t1', 'channel:northwind')
    heart.orchestrators.of('northwind').attach({
      ask: async () => {
        throw new Error('the plan is used up')
      },
      tell: async () => {},
      busy: () => false,
      onEvent: () => () => {},
    } as never)
    await heart.threadTalk.typed('topic:t1', '@orch hi')
    expect(lines('topic:t1').at(-1)).toBe('Northwind could not answer: the plan is used up')
    expect(await client.log.read({ types: ['said_back'] })).toEqual([])
  })

  it('stops an agent before its thread is another’s, so nothing it heard goes along', async () => {
    await open()
    await channel('desk')
    await topic('topic:t1', 'channel:desk')
    const cwd = tmp('tade-owners-cwd-')
    await threadAgentIn(client, 'topic:t1', { cwd, prompt: 'hi' })
    expect(client.lane('here/t1/agent' as never)?.alive).toBe(true)
    await tell('place_owned', { place: 'channel:desk', owner: 'northwind' })
    expect(client.lane('here/t1/agent' as never)?.alive ?? false).toBe(false)
    await stopThreadAgent(client, 'topic:t1').catch(() => {})
  }, 60_000)
})

describe('what an orchestrator does in threads', () => {
  const some = async (reaches = false) => {
    await open({ reaches })
    await channel('northwind', 'northwind')
    await channel('bluefin', 'bluefin')
    await channel('desk')
    await topic('topic:n1', 'channel:northwind', 'Refunds')
    await topic('topic:b1', 'channel:bluefin', 'Tides')
    await topic('topic:g1', 'channel:general', 'Fan')
  }

  it('lists its own channels’ threads and nobody else’s, Tade’s own as well', async () => {
    await some()
    expect(await listed('northwind')).toEqual(['topic:n1'])
    expect(await listed('bluefin')).toEqual(['topic:b1'])
    expect(await listed(TADE)).toEqual(['topic:g1'])
    await expect(listed('northwind', { in: '#desk' })).rejects.toThrow(refused)
    await expect(listed(TADE, { in: '#northwind' })).rejects.toThrow(refused)
  })

  it('is kept to them even where Tade reaches the companies’ projects', async () => {
    await some(true)
    expect(await listed(TADE)).toEqual(['topic:g1'])
    await expect(act(TADE, { act: 'post', thread: 'topic:n1', text: 'x' })).rejects.toThrow(refused)
  })

  it('posts, sums up, renames, links and moves in its own, and is refused every other alike', async () => {
    await some()
    await act('northwind', { act: 'post', thread: 'topic:n1', text: 'On it.' })
    await act('northwind', { act: 'summary', thread: 'topic:n1', text: 'Short.' })
    await act('northwind', { act: 'rename', thread: 'topic:n1', title: 'Refunds twice' })
    for (const thread of ['topic:b1', 'topic:g1', 'topic:never']) {
      for (const req of [
        { act: 'post', text: 'x' },
        { act: 'summary', text: 'x' },
        { act: 'rename', title: 'x' },
        { act: 'link', place: '#northwind' },
        { act: 'move', place: '#northwind' },
      ])
        await expect(act('northwind', { ...req, thread }), `${req.act} ${thread}`).rejects.toThrow(
          refused,
        )
    }
    for (const place of ['#bluefin', '#desk', '#general', '#never'])
      for (const req of [
        { act: 'link', thread: 'topic:n1' },
        { act: 'move', thread: 'topic:n1' },
        { act: 'start', title: 'x' },
      ])
        await expect(act('northwind', { ...req, place }), `${req.act} ${place}`).rejects.toThrow(
          refused,
        )
  })

  it('starts one in its first channel where it names none, and says where it has none', async () => {
    await some()
    expect(await act('northwind', { act: 'start', title: 'Mine' })).toContain('in #northwind')
    await tell('place_owned', { place: 'channel:bluefin', owner: TADE })
    await expect(act('bluefin', { act: 'start', title: 'Mine' })).rejects.toThrow(
      'You have no channel yet',
    )
    expect(await act(TADE, { act: 'start', title: 'Mine' })).toContain('in #general')
  })

  it('makes a channel of its own on words said to it, never on another’s', async () => {
    await some()
    const word = (text: string, withId: string) =>
      client.log.append({ type: 'said', detail: { text, with: withId } })
    await word('make a channel for refunds', 'northwind')
    const making = { act: 'channel', name: 'refunds', said: 'make a channel for refunds' }
    await expect(act('bluefin', making)).rejects.toThrow()
    await act('northwind', making)
    expect(client.owners.place('channel:refunds')).toBe('northwind')
  })
})

describe('a schedule that posts in a channel', () => {
  const nightly = (project: string, place: string, name = 'nightly') =>
    heart.schedules.set({
      name,
      project,
      said: 'every night',
      ask: 'sum up the day',
      when: { every: '1d' },
      posts: { place, thread: 'new' },
      by: 'you',
    })

  it('is refused where the channel is another orchestrator’s', async () => {
    await open()
    await channel('northwind', 'northwind')
    await channel('bluefin', 'bluefin')
    for (const place of ['#bluefin', '#general'])
      await expect(nightly('ledger', place)).rejects.toThrow('Northwind')
    await expect(nightly('notebook', '#northwind')).rejects.toThrow('in a channel that is not')
    expect(await nightly('ledger', '#northwind')).toContain('#northwind')
    await expect(
      asOrchestrator('bluefin', () =>
        heart.schedules.set({
          name: 'peek',
          project: 'tides',
          said: 'x',
          ask: 'x',
          when: { every: '1d' },
          posts: { place: '#northwind' },
        }),
      ),
    ).rejects.toThrow(refused)
  })

  it('asks the channel’s owner where it is nobody’s, and posts nowhere once the channel is another’s', async () => {
    await open()
    await channel('northwind', 'northwind')
    await nightly('here', '#northwind', 'news')
    await heart.schedules.runNow('news', false)
    // Told behind the run, once what it says is looked at again.
    const times = () => asked.northwind?.filter((one) => one.includes('sum up the day')).length
    await until('its owner was asked', () => times() === 1)
    expect(asked[TADE]?.join() ?? '').not.toContain('sum up the day')

    await nightly('ledger', '#northwind')
    await tell('place_owned', { place: 'channel:northwind', owner: 'bluefin' })
    await heart.schedules.runNow('nightly', false)
    const fired = (await client.log.read({ types: ['schedule_fired'] })).at(-1)
    expect(fired?.detail).not.toHaveProperty('home')
    await until('the project’s own was asked', () => times() === 2)
    expect(asked.bluefin?.join() ?? '').not.toContain('sum up the day')
  })
})
