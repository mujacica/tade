import { writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { Heart } from '@tade/app/heart'
import { LOCAL, TADE, type TadeEvent } from '@tade/core'
import { scopedTade, statusFor, ToolHost } from '@tade/orchestrator'
import { lookHere } from '@tade/status'
import { Workbench } from '@tade/workbench'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { endDurableHost } from '../../../test/fixtures/durable.ts'
import { claudeHas, defaultOf, fakeClaude, OPUS_55 } from '../../../test/fixtures/fake-claude.ts'
import { mkrepo, type Repo, tmp } from '../../../test/fixtures/mkrepo.ts'

// `threads/list` and `threads/act` are given the whole workbench (`tool-host.ts`'s
// `threadMethods(whole.tade, …)`), and whose a thread is is kept apart in the window's
// `ThreadTalk` by `actingAs()`, which `ToolHost.act` sets around every call. This holds that
// through a real tool host, so a caller that stops setting it fails here rather than handing one
// company's threads to another. Every company, project and account is made up.

const { PATH } = process.env
let home: string
let client: Workbench
let heart: Heart
let ledger: Repo
const hosts: ToolHost[] = []

beforeEach(async () => {
  const claude = fakeClaude()
  process.env.PATH = `${claude.bin}${delimiter}${PATH}`
  home = tmp('tade-thread-tools-')
  ledger = mkrepo()
  const at = (name: string) => {
    const dir = tmp(`tade-thread-tools-${name}-`)
    claudeHas(dir, `${name}@example.test`, [defaultOf(OPUS_55), OPUS_55])
    return dir
  }
  writeFileSync(
    join(home, 'config.yaml'),
    `orchestrator: { per_company: true, account: spare }
workers: { accounts: { durable: spare } }
accounts:
  nw-team: { harness: durable, company: northwind, folder: ${at('nw')} }
  bf-team: { harness: durable, company: bluefin, folder: ${at('bf')} }
  spare: { harness: durable, folder: ${at('spare')} }
groups:
  northwind: { title: Northwind, company: true, orchestrator: { account: nw-team } }
  bluefin: { title: Bluefin, company: true, orchestrator: { account: bf-team } }
projects:
  ledger: { root: ${ledger.root}, group: northwind, links: [{ account: nw-team }] }
  tides: { root: ${mkrepo().root}, group: bluefin, links: [{ account: bf-team }] }
  # Called what Tade's own branches begin with, as Tade's own checkout is.
  tade: { root: ${mkrepo().root} }
`,
  )
  client = await Workbench.open({ home, version: '9.9.9', harnessHome: tmp('tade-tt-own-') })
  heart = await Heart.alone({ client, config: client.config, home, cwd: home }, () => {})
  await heart.threads.ready()
  const tell = (type: string, detail: Record<string, unknown>) =>
    heart.threads.told(type, detail, 'you')
  await tell('place_made', { place: 'channel:refunds', name: 'refunds', owner: 'northwind' })
  await tell('place_made', { place: 'channel:tidal', name: 'tidal', owner: 'bluefin' })
  for (const [thread, place] of [
    ['topic:n1', 'channel:refunds'],
    ['topic:b1', 'channel:tidal'],
  ])
    await tell('thread_started', { thread, home: place, title: thread, said: thread })
})

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.close().catch(() => {})
  await heart?.stop().catch(() => {})
  await client?.stopEverything().catch(() => {})
  await client?.close().catch(() => {})
  endDurableHost(home)
  process.env.PATH = PATH
})

/** A tool host as `id`'s orchestrator has it, with the window's threads behind it. */
async function hostOf(id: string): Promise<ToolHost> {
  const host = await ToolHost.listen({
    tade: client,
    ...(id === TADE ? {} : { orchestrator: id }),
    path: join(tmp('tade-tt-sock-'), 'tools.sock'),
    threads: heart.threadTools(),
    status: () => status(id),
  })
  hosts.push(host)
  return host
}

/** Where everything stands, really looked at, as the window answers it (`orchestrating.ts`). */
async function status(id: string) {
  const look = lookHere()
  try {
    const at = { home, tadeHome: home, cwd: home, now: Date.now(), pr: false }
    const answer = await look.collect({ config: client.config, lanes: {}, ...at })
    if (!answer.known) throw new Error(answer.why)
    return statusFor(client, id, answer.workspace)
  } finally {
    await look.close()
  }
}

const listed = async (host: ToolHost) =>
  (
    (await host.act('threads/list', {}, { how: 'local' })) as { threads: { thread: string }[] }
  ).threads.map((one) => one.thread)

describe('a company’s orchestrator asking for the threads through its tool host', () => {
  it('lists its own channel’s threads and none of another company’s', async () => {
    const northwind = await hostOf('northwind')
    const bluefin = await hostOf('bluefin')
    const nw = await listed(northwind)
    expect(nw).toContain('topic:n1')
    expect(nw).not.toContain('topic:b1')
    const bf = await listed(bluefin)
    expect(bf).toContain('topic:b1')
    expect(bf).not.toContain('topic:n1')
  }, 60_000)

  it('posts in its own thread, and is refused in another company’s as one that is not there', async () => {
    const northwind = await hostOf('northwind')
    expect(
      await northwind.act(
        'threads/act',
        { act: 'post', thread: 'topic:n1', text: 'refunds are in' },
        { how: 'local' },
      ),
    ).toContain('refunds are in')
    await expect(
      northwind.act(
        'threads/act',
        { act: 'post', thread: 'topic:b1', text: 'peek' },
        { how: 'local' },
      ),
    ).rejects.toThrow(/no such thing here|may not hear of/)
  }, 60_000)
})

// Each half of this was tested, and nobody did the whole: what wrote `task_created` and what
// kept lines from a company were each right alone, and on 1 Jan 2027 no company's orchestrator
// could start an agent on a task it had just made. So this is what one does, in its order, over
// a real workbench, and a fixture's stand-in says nothing of whose anything is.
describe('a company’s orchestrator doing what the person asked for', () => {
  const made = async (host: ToolHost, slug: string) => {
    client.forPerson = () => true
    try {
      await host.act('task/create', { project: 'ledger', slug, intent: 'Fix the totals' }, LOCAL)
    } finally {
      client.forPerson = null
    }
  }

  it('makes a task, finds where it works, and reads back every line of it; another company none', async () => {
    const northwind = await hostOf('northwind')
    await made(northwind, 'totals')
    const where = await northwind.act('task/worktree', { task: 'ledger/totals' }, LOCAL)
    expect(where, 'tade_run_start has no folder to start in').toEqual(expect.any(String))

    const seqs = (lines: readonly TadeEvent[]) => lines.map((one) => one.seq)
    const all = await client.log.read({ task: 'ledger/totals' })
    expect(all.map((one) => one.type)).toContain('task_created')
    const seen = (id: string) => scopedTade(client, id).log.read({ task: 'ledger/totals' })
    expect(seqs(await seen('northwind'))).toEqual(seqs(all))
    expect(await seen('bluefin')).toEqual([])
  }, 60_000)

  it('is told where everything stands, its branches called as Tade calls them', async () => {
    ledger.git('checkout', '-q', '-b', 'tade/older')
    const northwind = await hostOf('northwind')
    await made(northwind, 'totals')
    const seen = JSON.stringify(await northwind.act('status/read', {}, LOCAL))
    expect(seen).toContain('ledger/totals')
    expect(seen).toContain('tade/older')
    expect(seen).not.toContain('tides')
  }, 60_000)

  it('writes its own company’s names to its own thread’s agent, and nothing to another’s', async () => {
    const northwind = await hostOf('northwind')
    const ask = (prompt: string) =>
      northwind.act('thread/agent', { thread: 'topic:n1', prompt, cwd: home }, LOCAL)
    await ask('Northwind’s ledger drifts: say why.')
    expect(client.lane('here/n1/agent' as never)?.account).toBe('nw-team')
    await expect(
      northwind.act('thread/agent', { thread: 'topic:b1', prompt: 'x' }, LOCAL),
    ).rejects.toThrow('no such thing here')
  }, 60_000)
})
