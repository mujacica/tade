import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import { createRegistry, defineExtension, Harness } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { readAttribution, withMainPush } from '@tade/core'
import { fenceSaid } from '@tade/core/search-fence'
import { WORKER_ENV } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { gitEnv, mkrepo, runGit, tmp } from '../../../../test/fixtures/mkrepo.ts'
import {
  alive,
  fencedLine,
  keptBash,
  readExit,
  readPid,
  startKept,
  sweepCalls,
} from '../src/calls.ts'
import { CommitsMade } from '../src/commits-made.ts'
import { Inbox } from '../src/inbox.ts'
import type { Said } from '../src/said.ts'
import { Watcher } from '../src/signals.ts'
import { callWords } from '../src/words.ts'

// `bash` as the agent host runs it: the command held by a keeper of its own, in a folder of its own,
// so it outlives the process holding the agent. A real Pi Durable Harness on a SQLite store and
// pi-ai's faux provider: no model, no network. Paced by what is being waited for, never a sleep.

const context = BACKGROUND_CONTEXT
const opened: Harness[] = []
afterEach(async () => {
  for (const one of opened.splice(0)) await one.close(context).catch(() => {})
})

async function until(what: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

const calling = (call: ReturnType<typeof fauxToolCall>) =>
  fauxAssistantMessage(call, { stopReason: 'toolUse' })

interface Opened {
  harness: Harness
  said: Said[]
  root: Awaited<ReturnType<Harness['root']>>
}

async function open(
  store: string,
  calls: string,
  cwd: string,
  steps: ReturnType<typeof fauxAssistantMessage>[],
  going: { now: boolean } = { now: false },
  env: Record<string, string> = { ...(process.env as Record<string, string>) },
  commits: CommitsMade | null = null,
): Promise<Opened> {
  const faux = fauxProvider({ provider: 'faux', models: [{ id: 'm', contextWindow: 10_000 }] })
  const models = createModels()
  models.setProvider(faux.provider)
  faux.setResponses(steps)
  const registry = createRegistry()
  registry.install(
    defineExtension({
      name: 'coding-tools',
      tools: [keptBash({ dir: calls, envOf: () => env, lettingGo: () => going.now, commits })],
    }),
  )
  const harness = await Harness.open(
    await openNodeSqliteStorage(store),
    { models, registry, env: ({ cwd: at }) => new NodeExecutionEnv({ cwd: at ?? cwd }) },
    context,
  )
  opened.push(harness)
  const root = await harness.root(context, {
    agent: { model: { provider: 'faux', modelId: 'm' }, cwd },
  })
  const watcher = new Watcher({ now: Date.now })
  const said: Said[] = []
  const watch = await root.watch(context)
  watcher.step(watch.value as never)
  watch.start(async (call) => {
    if (call.kind === 'value') said.push(...watcher.step(call.value as never).said)
  })
  return { harness, said, root }
}

const resultOf = (said: Said[]) =>
  said.find((one) => one.type === 'tool_result') as
    | { ok: boolean; summary: string; callId: string }
    | undefined

describe('a command a durable agent runs', () => {
  it('runs in its folder under the environment it was given, and says what it printed', async () => {
    const home = tmp('tade-kept-')
    const cwd = tmp('tade-kept-cwd-')
    const { root, said } = await open(
      join(home, 'a.sqlite'),
      join(home, 'calls'),
      cwd,
      [
        calling(fauxToolCall('bash', { command: 'pwd; echo "$KEPT_WORD"' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('done')),
      ],
      { now: false },
      { ...(process.env as Record<string, string>), KEPT_WORD: 'from-the-lane' },
    )
    await root.submit({ type: 'input', content: 'go' }, context)
    await until(() => said.some((one) => one.type === 'idle'))
    const result = resultOf(said)
    expect(result?.ok).toBe(true)
    expect(result?.summary).toContain('from-the-lane')
    expect(result?.summary).toContain(cwd.split('/').at(-1) as string)
    // A short output's folder is gone with its call.
    expect(readdirSync(join(home, 'calls'))).toEqual([])
  })

  it('hands the model the end of a long output, and keeps the whole in the file it names', async () => {
    const home = tmp('tade-kept-')
    const seen: string[] = []
    const { root, said } = await open(join(home, 'a.sqlite'), join(home, 'calls'), home, [
      calling(fauxToolCall('bash', { command: 'seq 1 6000' }, { id: 'c1' })),
      ((asked: { messages: unknown[] }) => {
        seen.push(JSON.stringify(asked.messages.at(-1)))
        return fauxAssistantMessage(fauxText('done'))
      }) as never,
    ])
    await root.submit({ type: 'input', content: 'go' }, context)
    await until(() => said.some((one) => one.type === 'idle'))
    const [given = ''] = seen
    expect(given).toContain('5999\\n6000')
    expect(given).not.toContain('\\n1000\\n')
    expect(given.length).toBeLessThan(24 * 1024)
    const [folder = ''] = readdirSync(join(home, 'calls'))
    expect(given).toContain(join(home, 'calls', folder, 'out'))
    expect(readFileSync(join(home, 'calls', folder, 'out'), 'utf8')).toMatch(/^1\n2\n/)
  })

  it('writes down the commit it makes as its task’s, and tells the agent of a trailer in it', async () => {
    const home = tmp('tade-kept-')
    const repo = mkrepo()
    const dir = join(home, 'calls')
    const commits = new CommitsMade({
      home,
      task: 'app/one',
      cwd: repo.root,
      dir,
      onTrailer: () => {},
      onTrouble: (err) => {
        throw err
      },
    })
    const command = "echo 1 > a; git add a; git commit -qm 'one\n\nTade-Task: app/one'"
    const { root, said } = await open(
      join(home, 'a.sqlite'),
      dir,
      repo.root,
      [
        calling(fauxToolCall('bash', { command: command.replaceAll('\\n', '\n') }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('done')),
      ],
      { now: false },
      gitEnv() as Record<string, string>,
      commits,
    )
    await root.submit({ type: 'input', content: 'go' }, context)
    await until(() => said.some((one) => one.type === 'idle'))
    expect(resultOf(said)?.ok).toBe(true)
    expect(resultOf(said)?.summary).toContain('keeps Tade’s name out of its commits')
    expect((await readAttribution(home)).commits.get(repo.head())).toBe('app/one')
  })

  it('refuses a recursive search from a folder its environment fences, saying why', async () => {
    const home = tmp('tade-kept-')
    const cwd = tmp('tade-kept-cwd-')
    const fence = fenceSaid([{ path: '/', is: 'the whole disk' }])
    const { root, said } = await open(
      join(home, 'a.sqlite'),
      join(home, 'calls'),
      cwd,
      [
        calling(fauxToolCall('bash', { command: 'cd /; find -name nothing-here' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('done')),
      ],
      { now: false },
      { ...(process.env as Record<string, string>), [WORKER_ENV.fence]: fence },
    )
    await root.submit({ type: 'input', content: 'go' }, context)
    await until(() => said.some((one) => one.type === 'idle'))
    const result = resultOf(said)
    expect(result?.ok).toBe(false)
    expect(result?.summary).toContain('Tade refused a recursive find from /: it is the whole disk')
    // Nothing declared, or a shell that is not bash: the command as it was written.
    expect(fencedLine('ls', {}, '/bin/bash')).toBe('ls')
    expect(fencedLine('ls', { [WORKER_ENV.fence]: fence }, 'sh')).toBe('ls')
  })

  it('asks the model what the command does, and the lane draws it in those words', async () => {
    const tool = keptBash({ dir: tmp('tade-kept-'), envOf: () => ({}), lettingGo: () => false })
    const parameters = tool.parameters as {
      properties: Record<string, { type?: string }>
      required?: string[]
    }
    expect(parameters.properties.description?.type).toBe('string')
    expect(parameters.properties.command?.type).toBe('string')
    expect(parameters.required).toEqual(['command'])

    const home = tmp('tade-kept-')
    const { root, said } = await open(
      join(home, 'a.sqlite'),
      join(home, 'calls'),
      tmp('tade-kept-cwd-'),
      [
        calling(
          fauxToolCall(
            'bash',
            { command: 'echo hi', description: 'Say hello to the lane' },
            { id: 'c1' },
          ),
        ),
        fauxAssistantMessage(fauxText('done')),
      ],
    )
    await root.submit({ type: 'input', content: 'go' }, context)
    await until(() => said.some((one) => one.type === 'idle'))
    expect(resultOf(said)?.ok).toBe(true)
    const call = said.find((one) => one.type === 'tool_call') as { tool: string; input: unknown }
    expect(callWords(call.tool, call.input, 'run', '').did).toBe('Say hello to the lane')
  })

  it('says a command that failed with its exit code, as Pi Durable’s bash does', async () => {
    const home = tmp('tade-kept-')
    const { root, said } = await open(
      join(home, 'a.sqlite'),
      join(home, 'calls'),
      tmp('tade-kept-cwd-'),
      [
        calling(fauxToolCall('bash', { command: 'echo nope; exit 3' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('it failed')),
      ],
    )
    await root.submit({ type: 'input', content: 'go' }, context)
    await until(() => said.some((one) => one.type === 'idle'))
    const result = resultOf(said)
    expect(result?.ok).toBe(false)
    expect(result?.summary).toContain('nope')
    expect(result?.summary).toContain('code 3')
  })

  it('is stopped when the turn is stopped, its keeper with it', async () => {
    const home = tmp('tade-kept-')
    const marker = join(tmp('tade-kept-mark-'), 'finished')
    const { root, said } = await open(
      join(home, 'a.sqlite'),
      join(home, 'calls'),
      tmp('tade-kept-cwd-'),
      [
        calling(
          fauxToolCall(
            'bash',
            { command: `echo started; sleep 30; touch ${marker}` },
            { id: 'c1' },
          ),
        ),
        fauxAssistantMessage(fauxText('stopped')),
      ],
    )
    await root.submit({ type: 'input', content: 'go' }, context)
    await until(() => said.some((one) => one.type === 'tool_call'))
    await until(
      () => existsSync(join(home, 'calls')) && readdirSync(join(home, 'calls')).length > 0,
    )
    const folder = join(home, 'calls', readdirSync(join(home, 'calls'))[0] as string)
    await until(
      () =>
        existsSync(join(folder, 'out')) &&
        readFileSync(join(folder, 'out'), 'utf8').includes('started'),
    )
    const keeper = Number(readFileSync(join(folder, 'pid'), 'utf8'))
    await root.abort(context)
    await until(() => said.some((one) => one.type === 'idle'))
    // Its keeper wrote down that it was stopped and ended; the command never got to its end.
    await until(() => {
      try {
        process.kill(keeper, 0)
        return false
      } catch {
        return true
      }
    })
    expect(existsSync(marker)).toBe(false)
  })

  it('is stopped by words said now, which the agent reads at once; a plain steer waits for it', async () => {
    // 29 December: a steer said 24 minutes into a `pnpm check` waited for it, and only one said
    // now reached the agent. Held here with the real kept `bash`: a plain steer is not read while
    // the command runs, and words said now stop the command — its keeper with it — and are read.
    const home = tmp('tade-kept-')
    const marker = join(tmp('tade-kept-mark-'), 'finished')
    const { root, said } = await open(
      join(home, 'a.sqlite'),
      join(home, 'calls'),
      tmp('tade-kept-cwd-'),
      [
        calling(
          fauxToolCall(
            'bash',
            { command: `echo started; sleep 60; touch ${marker}` },
            { id: 'c1' },
          ),
        ),
        fauxAssistantMessage(fauxText('read it')),
        fauxAssistantMessage(fauxText('and the other')),
      ],
    )
    await root.submit({ type: 'input', content: 'run the suite' }, context)
    await until(
      () => existsSync(join(home, 'calls')) && readdirSync(join(home, 'calls')).length > 0,
    )
    const folder = join(home, 'calls', readdirSync(join(home, 'calls'))[0] as string)
    await until(
      () =>
        existsSync(join(folder, 'out')) &&
        readFileSync(join(folder, 'out'), 'utf8').includes('started'),
    )
    const keeper = Number(readFileSync(join(folder, 'pid'), 'utf8'))
    const told: string[] = []
    const inbox = new Inbox(
      {
        received: (id) => told.push(`received ${id}`),
        delivered: (id) => told.push(`delivered ${id}`),
        lost: (id, _words, why) => told.push(`lost ${id}: ${why}`),
      },
      context,
    )
    inbox.open(root)
    const look = await root.watch(context)
    look.start(async (call) => {
      if (call.kind === 'value') void inbox.look()
    })
    inbox.say('only run the gates in CI', 'steer', 'plain')
    await until(() => told.includes('received plain'))
    // The command is no boundary: still running, the steer unread.
    expect(await inbox.count()).toBe(1)
    expect(alive(keeper)).toBe(true)
    inbox.now('stop the full run', 'now')
    await until(() => told.includes('delivered now') && told.includes('delivered plain'))
    // Its keeper wrote down it was stopped, and the command never got to its end.
    await until(() => !alive(keeper))
    expect(existsSync(marker)).toBe(false)
    const result = resultOf(said)
    expect(result?.ok).toBe(false)
    expect(told.filter((line) => line.startsWith('lost'))).toEqual([])
  })

  it('outlives the process holding the agent: a Harness opened again reads on, and it ran once', async () => {
    const home = tmp('tade-kept-')
    const store = join(home, 'a.sqlite')
    const calls = join(home, 'calls')
    const cwd = tmp('tade-kept-cwd-')
    const count = join(cwd, 'count')
    const gate = join(cwd, 'gate')
    // Counts its own runs, then waits until the test lets it finish.
    const command = `echo run >> ${count}; echo first; while [ ! -f ${gate} ]; do sleep 0.05; done; echo second`
    const going = { now: false }
    const first = await open(
      store,
      calls,
      cwd,
      [calling(fauxToolCall('bash', { command }, { id: 'c1' }))],
      going,
    )
    await first.root.submit({ type: 'input', content: 'go' }, context)
    await until(() => existsSync(count))
    // The host goes, meaning its commands to outlive it.
    going.now = true
    await first.harness.close(context)
    opened.splice(opened.indexOf(first.harness), 1)

    const second = await open(store, calls, cwd, [fauxAssistantMessage(fauxText('it finished'))])
    second.harness.resume()
    // Let the command finish while the new Harness holds the call.
    const { writeFileSync } = await import('node:fs')
    writeFileSync(gate, '')
    await until(() => second.said.some((one) => one.type === 'tool_result'))
    const result = resultOf(second.said)
    expect(result?.ok).toBe(true)
    expect(result?.summary).toContain('first')
    expect(result?.summary).toContain('second')
    // Read on, never run again.
    expect(readFileSync(count, 'utf8').trim().split('\n')).toEqual(['run'])
  })
})

describe('the keeper of a command', () => {
  it('says how it ended where its deadline lands on a command ended and not reaped yet', async () => {
    const folder = tmp('tade-kept-')
    // The moment itself, held open: the command ends just before the keeper signals its group, and
    // the keeper, busy here, has not reaped it. What the signal is then answered is the system's own.
    const before = join(folder, 'before.mjs')
    writeFileSync(
      before,
      `import { spawnSync } from 'node:child_process'
      const kill = process.kill.bind(process)
      process.kill = (pid, signal) => {
        if (pid < 0) {
          kill(pid, 'SIGKILL')
          const stat = () => String(spawnSync('ps', ['-o', 'stat=', '-p', String(-pid)]).stdout)
          while (!stat().trim().startsWith('Z')) {}
        }
        return kill(pid, signal)
      }`,
    )
    await startKept(
      folder,
      { shell: 'sleep', args: ['30'], cwd: folder, deadline: Date.now() },
      { ...(process.env as Record<string, string>), NODE_OPTIONS: `--import=${before}` },
    )
    await until(() => existsSync(join(folder, 'pid')))
    const keeper = (await readPid(folder)) as number
    await until(() => !alive(keeper))
    expect(await readExit(folder)).toMatchObject({ signal: 'SIGKILL', timedOut: true })
  })
})

/** Whether this git runs a hook its config declares: 2.54 and later. */
const DECLARED_HOOKS = (() => {
  const cwd = tmp('tade-hooks-')
  runGit(cwd, 'init', '-q')
  const env = gitEnv(withMainPush({}))
  return spawnSync('git', ['hook', 'list', 'pre-push'], { cwd, env }).status === 0
})()

describe('a push to main from a command Tade runs', () => {
  it.skipIf(!DECLARED_HOOKS)(
    'is refused unless it is local main, in a project with a hook of its own, which still runs',
    async () => {
      const repo = mkrepo({ remote: true })
      const base = repo.head()
      repo.git('push', '-q', 'origin', 'main')
      const hooks = join(repo.root, '.git', 'hooks')
      mkdirSync(hooks, { recursive: true })
      writeFileSync(join(hooks, 'pre-push'), '#!/bin/sh\necho the project’s own hook\n')
      chmodSync(join(hooks, 'pre-push'), 0o755)
      const side = join(tmp('tade-side-'), 'side')
      repo.git('worktree', 'add', '-q', '--detach', side)
      const ahead = repo.commit('made in a worktree', { 'b.txt': 'b\n' }, side)
      const env = gitEnv({ CI: '' }) as Record<string, string>
      const run = async (cwd: string, line: string) => {
        const folder = tmp('tade-kept-push-')
        await startKept(folder, { shell: 'sh', args: ['-c', line], cwd, deadline: null }, env)
        await until(() => existsSync(join(folder, 'exit.json')))
        return {
          code: (await readExit(folder))?.code,
          out: readFileSync(join(folder, 'out'), 'utf8'),
        }
      }
      const there = (ref: string) => runGit(repo.remote as string, 'rev-parse', ref).trim()

      for (const line of ['git push origin HEAD:main', `git push origin ${ahead}:main`]) {
        const refused = await run(side, line)
        expect(refused.code).not.toBe(0)
        expect(refused.out).toContain('only local main is pushed to main')
      }
      expect(there('main')).toBe(base)

      const branch = await run(side, 'git push origin HEAD:refs/heads/side')
      expect(branch).toMatchObject({ code: 0, out: expect.stringContaining('own hook') })
      expect(there('side')).toBe(ahead)

      repo.git('merge', '-q', '--ff-only', ahead)
      const pushed = await run(repo.root, 'git push origin main')
      expect(pushed).toMatchObject({ code: 0, out: expect.stringContaining('own hook') })
      expect(there('main')).toBe(ahead)
    },
  )

  it('keeps the git config its environment already carries, and is said once', () => {
    const env = withMainPush({
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'gc.auto',
      GIT_CONFIG_VALUE_0: '0',
    })
    expect(env).toMatchObject({
      GIT_CONFIG_COUNT: '3',
      GIT_CONFIG_KEY_0: 'gc.auto',
      GIT_CONFIG_KEY_1: 'hook.tade-main-push.event',
      GIT_CONFIG_VALUE_1: 'pre-push',
    })
    expect(withMainPush(env)).toEqual(env)
  })
})

describe('sweeping finished calls', () => {
  it('takes folders nobody holds that are older than a day, and leaves the rest', async () => {
    const dir = tmp('tade-kept-sweep-')
    const { mkdirSync, utimesSync, writeFileSync } = await import('node:fs')
    const old = join(dir, 'old')
    const fresh = join(dir, 'fresh')
    for (const one of [old, fresh]) {
      mkdirSync(one)
      writeFileSync(join(one, 'exit.json'), '{}')
    }
    const dayAgo = (Date.now() - 2 * 24 * 3_600_000) / 1000
    utimesSync(old, dayAgo, dayAgo)
    await sweepCalls(dir)
    expect(readdirSync(dir)).toEqual(['fresh'])
  })
})
