import { type ChildProcess, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TaskId } from '@tade/core'
import { SignalChannel, WORKER_ENV, type WorkerSignal } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { hostPaths } from '../src/host-wire.ts'
import { HOST_PATH, reachHost, tellHost } from '../src/lane-view.ts'

// Every program of the harness that sends, started for real: the agent host, the lane an older
// Tade started its agents in, and the one the orchestrator talks through. `claude` is a script that
// writes down each request that reached it and answers none, so what left is what it wrote.
// Every project and account is made up.

const LANE = fileURLToPath(new URL('../src/lane.ts', import.meta.url))
const MODEL = { provider: 'claude-code', modelId: 'claude-opus-5-5' }
const WAIT = 90_000

const pids: number[] = []
const channels: SignalChannel[] = []
const adapters: DurableAdapter[] = []
afterEach(async () => {
  for (const one of adapters.splice(0)) await one.shutdown()
  for (const pid of pids.splice(0)) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // Gone already.
    }
  }
  for (const one of channels.splice(0)) await one.close()
})

async function until(what: () => boolean): Promise<void> {
  const end = Date.now() + WAIT
  while (!what()) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

function world(yaml: string) {
  const home = tmp('tade-send-')
  const bin = tmp('tade-send-bin-')
  const reached = join(bin, 'reached')
  const claude = join(bin, 'claude')
  writeFileSync(
    claude,
    `#!/bin/sh
case "$*" in
  *--system-prompt-file*) echo "$TIDES_KEY" >> '${reached}.key'; echo "$CLAUDE_CONFIG_DIR" >> '${reached}'; echo 'nobody here' >&2; exit 1;;
  *--version*) echo '2.1.0 (Claude Code)';;
  *) echo '{"loggedIn":true,"email":"a@northwind.test","subscriptionType":"max","authMethod":"claude.ai"}';;
esac
`,
  )
  chmodSync(claude, 0o755)
  writeFileSync(join(home, 'config.yaml'), yaml)
  return {
    home,
    claude,
    /** The folders requests were sent from. */
    sent: () =>
      existsSync(reached) ? readFileSync(reached, 'utf8').split('\n').filter(Boolean) : [],
    /** What each was started with of another company's. */
    keys: () => readFileSync(`${reached}.key`, 'utf8').split('\n').filter(Boolean),
    dir: (account: string) => {
      const dir = join(home, 'accounts', account)
      mkdirSync(dir, { recursive: true })
      return dir
    },
  }
}
type World = ReturnType<typeof world>

const CONFIG = [
  'accounts:',
  '  northwind: { harness: durable }',
  '  bluefin-team: { harness: durable }',
  '  spare: { harness: durable, every_project: true }',
  'projects:',
  '  ledger: { root: /src/ledger, links: [{ account: northwind }] }',
  '',
].join('\n')
const PLAIN = CONFIG.replace(', links: [{ account: northwind }]', '')

/** An agent of `ledger` on an account, by the host or by an older lane, told `opening`. */
async function agentOf(
  w: World,
  how: 'host' | 'lane',
  account: string,
  over: { model?: typeof MODEL; auth?: string; task?: string; company?: string } = {},
): Promise<{ heard: WorkerSignal[]; channel: SignalChannel }> {
  const durable = join(w.home, 'runs', 'durable')
  mkdirSync(durable, { recursive: true })
  const launch = join(durable, 'one.launch.json')
  writeFileSync(
    launch,
    JSON.stringify({
      store: join(durable, 'one.sqlite'),
      limits: join(durable, 'plans', 'one.json'),
      account,
      model: over.model ?? MODEL,
      modelGiven: true,
      ...(over.auth ? { auth: over.auth } : {}),
    }),
  )
  const heard: WorkerSignal[] = []
  const task = over.task ?? 'ledger/fix'
  const run = `${task}/agent`
  const path = join(tmp('tade-send-s-'), 's')
  const channel = await SignalChannel.listen({ path, run, onSignal: (one) => heard.push(one) })
  channels.push(channel)
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: tmp('tade-send-home-'),
    CLAUDE_CONFIG_DIR: w.dir(account),
    PI_CLAUDE_CODE_COMMAND: w.claude,
    TIDES_KEY: 'k',
    [WORKER_ENV.socket]: path,
    [WORKER_ENV.run]: run,
    [WORKER_ENV.task]: task,
    ...(over.company ? { [WORKER_ENV.company]: over.company } : {}),
  }
  const cwd = tmp('tade-send-cwd-')
  const opening = 'fix the total'
  const kept = (child: ChildProcess) => {
    if (child.pid) pids.push(child.pid)
  }
  if (how === 'lane') {
    kept(spawn(process.execPath, [LANE, launch, opening], { cwd, env, stdio: 'ignore' }))
    return { heard, channel }
  }
  const host = await reachHost(hostPaths(durable), {
    start: () => kept(spawn(process.execPath, [HOST_PATH, durable], { stdio: 'ignore' })),
  })
  if (!host) throw new Error('no host')
  tellHost(host, { type: 'open', launch, cwd, env, opening })
  return { heard, channel }
}

const ended = (heard: readonly WorkerSignal[]) =>
  heard.find((one) => one.type === 'turn_done' && one.status === 'error')
const problems = (heard: readonly WorkerSignal[]) =>
  heard.flatMap((one) => (one.type === 'problem' ? [one.text] : []))

describe.each(['host', 'lane'] as const)('an agent in the %s', (how) => {
  it('sends on an account its project links', async () => {
    const w = world(CONFIG)
    await agentOf(w, how, 'northwind')
    await until(() => w.sent().length > 0)
    expect(w.sent()[0]).toBe(w.dir('northwind'))
  }, 120_000)

  it('sends nothing on one it does not, not even one that may see every project', async () => {
    for (const account of ['bluefin-team', 'spare']) {
      const w = world(CONFIG)
      const { heard } = await agentOf(w, how, account)
      await until(() => ended(heard) !== undefined)
      expect(w.sent()).toEqual([])
      expect(problems(heard).join('\n')).toContain('Not sent. ledger is linked to northwind')
      expect(ended(heard)).not.toHaveProperty('signedOut')
    }
  }, 200_000)

  it('sends on any where nobody has links', async () => {
    const w = world(PLAIN)
    await agentOf(w, how, 'bluefin-team')
    await until(() => w.sent().length > 0)
  }, 120_000)
})

describe.each(['host', 'lane'] as const)('a thread’s agent in the %s', (how) => {
  const COMPANIES = [
    'accounts:',
    '  northwind: { harness: durable, company: nw }',
    '  bluefin-team: { harness: durable, company: bf }',
    'groups: { nw: { company: true }, bf: { company: true } }',
    '',
  ].join('\n')

  it('sends on its channel’s company’s account, and nothing on another’s', async () => {
    const own = world(COMPANIES)
    await agentOf(own, how, 'northwind', { task: 'here/n1', company: 'nw' })
    await until(() => own.sent().length > 0)
    const other = world(COMPANIES)
    const { heard } = await agentOf(other, how, 'bluefin-team', { task: 'here/n1', company: 'nw' })
    await until(() => ended(heard) !== undefined)
    expect(other.sent()).toEqual([])
    expect(problems(heard).join('\n')).toContain('Not sent')
  }, 200_000)
})

describe('an older lane, whose commands inherit from it', () => {
  it('drops what a linked project is not given, and keeps all where nobody has links', async () => {
    const held = world(CONFIG)
    await agentOf(held, 'lane', 'northwind')
    await until(() => held.sent().length > 0)
    expect(held.keys()).toEqual([])
    const plain = world(PLAIN)
    await agentOf(plain, 'lane', 'northwind')
    await until(() => plain.sent().length > 0)
    expect(plain.keys()[0]).toBe('k')
  }, 200_000)
})

describe('moving by itself', () => {
  const codex = { provider: 'openai-codex', modelId: 'gpt-6-astra' }
  const signedOut = () => {
    const auth = join(tmp('tade-send-auth-'), 'auth.json')
    writeFileSync(auth, '{}')
    return auth
  }

  it('is refused a provider its project does not link, and stays on what it has', async () => {
    const w = world(CONFIG)
    const { heard, channel } = await agentOf(w, 'host', 'northwind')
    await until(() => w.sent().length > 0)
    channel.send({ type: 'model', provider: codex.provider, id: codex.modelId })
    await until(() => problems(heard).some((one) => one.includes('could not move to')))
    expect(problems(heard).join('\n')).toContain('only Claude accounts can be linked')
  }, 120_000)

  it('never happens for a missing sign-in while links are in use', async () => {
    const w = world(CONFIG)
    const { heard } = await agentOf(w, 'host', 'northwind', { model: codex, auth: signedOut() })
    await until(() => ended(heard) !== undefined)
    expect(problems(heard).join('\n')).toContain('It was not moved to another account or provider')
    expect(w.sent()).toEqual([])
  }, 120_000)

  it('is not held back where nobody has links', async () => {
    const w = world(PLAIN)
    const { heard } = await agentOf(w, 'host', 'northwind', { model: codex, auth: signedOut() })
    // Whether it moves, stays, or cannot start for a sign-in check that gave no answer is the
    // harness's, as it was: the gate has no word in any of them.
    await until(() => heard.some((one) => one.type === 'turn_done' || one.type === 'failed'))
    expect(JSON.stringify(heard)).not.toMatch(/It was not moved|Not sent/)
  }, 120_000)
})

describe('the orchestrator', () => {
  /** Said to on an account, as the window starts it. */
  async function said(w: World, account: string) {
    const adapter = new DurableAdapter({
      runDir: join(w.home, 'orchestrator'),
      account: { name: account, dir: w.dir(account), kind: 'subscription' },
      env: {
        PATH: process.env.PATH ?? '',
        HOME: tmp('tade-send-home-'),
        PI_CLAUDE_CODE_COMMAND: w.claude,
      },
    })
    adapters.push(adapter)
    const heard: WorkerSignal[] = []
    adapter.onSignal('orchestrator', (one) => heard.push(one))
    await adapter.start({
      run: 'orchestrator',
      task: 'orchestrator' as TaskId,
      cwd: tmp('tade-send-cwd-'),
      prompt: '',
      model: { provider: MODEL.provider, id: MODEL.modelId },
      ownTools: false,
    })
    await adapter.prompt('orchestrator', 'where are we?')
    return { adapter, heard }
  }

  it('sends on an account marked as allowed to see every project', async () => {
    const w = world(CONFIG)
    await said(w, 'spare')
    await until(() => w.sent().length > 0)
    expect(w.sent()[0]).toBe(w.dir('spare'))
  }, 120_000)

  it('sends nothing on a linked one, keeps what was typed, and sends it once it may', async () => {
    const w = world(CONFIG)
    const { adapter, heard } = await said(w, 'northwind')
    await until(() => ended(heard) !== undefined)
    expect(w.sent()).toEqual([])
    expect(problems(heard).join('\n')).toContain('tade accounts every-project northwind on')
    const page = await adapter.history('orchestrator', '', { limit: 10 })
    expect(JSON.stringify(page.items)).toContain('where are we?')
    writeFileSync(
      join(w.home, 'config.yaml'),
      CONFIG.replace(
        'northwind: { harness: durable }',
        'northwind: { harness: durable, every_project: true }',
      ),
    )
    await adapter.prompt('orchestrator', 'go on')
    await until(() => w.sent().length > 0)
  }, 120_000)

  it('sends as it did where nobody has links', async () => {
    const w = world(PLAIN)
    await said(w, 'northwind')
    await until(() => w.sent().length > 0)
  }, 120_000)
})
