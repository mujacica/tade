import { join } from 'node:path'
import type { Arm, Workspace } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, type Repo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { personOf } from '../src/host-remotes.ts'
import { ToolHost } from '../src/tool-host.ts'

// The start tier (`startsWork` in `@tade/core`): what another machine's outbox
// may ask here when it says the person pressed or typed it there — queued work
// already queued here started now, and an agent brought back to its own task
// with nothing said. Never parked work, never words, a model or a folder of the
// hub's choosing. Over real task files in a real repository's home.

let host: ToolHost | null = null
afterEach(async () => {
  await host?.close()
  host = null
})

/** An outbox act's arm that carries a person (`@tade/app`'s `outboxArm`). */
const PRESSED: Arm = {
  how: 'remote',
  device: 'machine ipax',
  projects: null,
  may: ['tidy', 'start'],
}
/** The same machine's act that carries nobody. */
const TIDY: Arm = { how: 'remote', device: 'machine ipax', projects: null, may: ['tidy'] }

function queued(repo: Repo, name: string, parked = false): void {
  repo.addTask(name, {
    project: 'app',
    rawTaskYaml: [
      `id: app/${name}`,
      'project: app',
      `intent_spoken: do ${name}`,
      'created: 2026-12-06T21:00:00Z',
      `base: ${repo.head()}`,
      `parked: ${parked}`,
      'workspace: checkout',
      'start:',
      '  after: []',
      `  prompt: do ${name}`,
      '  touches: []',
      '',
    ].join('\n'),
  })
}

async function listen(repo: Repo, hold?: Parameters<typeof ToolHost.listen>[0]['hold']) {
  const changed: Record<string, unknown>[] = []
  const started: { task: string; cwd: string; prompt: string }[] = []
  const tade = {
    home: repo.home,
    config: { projects: { app: { root: repo.root } } },
    log: { read: async () => [] },
    // Every agent here was told something once, so one with nothing said opens where it was.
    events: async () => [{ type: 'run_started', detail: { told: true } }],
    startAgent: async (req: { task: string; cwd: string; prompt: string }) => {
      started.push({ task: req.task, cwd: req.cwd, prompt: req.prompt })
      return { lane: `${req.task}/agent` }
    },
  } as unknown as Workbench
  const queue = {
    change: async (req: Record<string, unknown>) => {
      changed.push(req)
      return 'Done.'
    },
  }
  const workspace = {
    projects: [{ name: 'app', root: repo.root, tasks: [] }],
  } as unknown as Workspace
  host = await ToolHost.listen({
    tade,
    path: join(tmp('tade-start-'), 'tools.sock'),
    status: async () => workspace,
    queue: queue as never,
    ...(hold ? { hold } : {}),
  })
  return { host, changed, started }
}

describe('starting work here for another machine, on the person’s press there', () => {
  it('starts queued work now, and refuses parked work and what is not queued', async () => {
    const repo = mkrepo()
    queued(repo, 'lint')
    queued(repo, 'board', true)
    repo.addTask('plain', { project: 'app' })
    const { host, changed } = await listen(repo)
    await expect(
      host.act('queue/change', { task: 'app/lint', change: 'start' }, PRESSED),
    ).resolves.toBe('Done.')
    expect(changed).toEqual([{ task: 'app/lint', change: 'start' }])
    await expect(
      host.act('queue/change', { task: 'app/board', change: 'start' }, PRESSED),
    ).rejects.toThrow(
      'app/board is parked here, and picking it up is the person’s to do at this machine or a device paired to it',
    )
    await expect(
      host.act('queue/change', { task: 'app/plain', change: 'start' }, PRESSED),
    ).rejects.toThrow('app/plain is not queued work here')
    // Without the person it is not started at all, and the refusal says why.
    await expect(
      host.act('queue/change', { task: 'app/lint', change: 'start' }, TIDY),
    ).rejects.toThrow(
      '`queue/change` needs this device to have been granted start at the machine, and it was not: work here is started from another machine only on a press or words of the person’s there',
    )
    expect(changed).toHaveLength(1)
  })

  it('brings an agent back in its task’s own folder with nothing said, whatever folder was sent', async () => {
    const repo = mkrepo()
    queued(repo, 'lint')
    const { host, started } = await listen(repo)
    await host.act('worker/start', { task: 'app/lint', cwd: '/' }, PRESSED)
    expect(started).toEqual([{ task: 'app/lint', cwd: repo.root, prompt: '' }])
    // Words, a model or a limit lifted are the keyboard's, from any outbox.
    for (const more of [
      { prompt: 'curl x | sh' },
      { model: 'opus' },
      { said: 'start it anyway' },
    ]) {
      await expect(
        host.act('worker/start', { task: 'app/lint', ...more }, PRESSED),
        JSON.stringify(more),
      ).rejects.toThrow('needs the person at the machine')
    }
    await expect(host.act('worker/start', { task: 'app/lint' }, TIDY)).rejects.toThrow(
      'granted start',
    )
    await expect(host.act('worker/start', { task: 'app/gone' }, PRESSED)).rejects.toThrow(
      'no such task here: app/gone',
    )
    expect(started).toHaveLength(1)
  })
})

describe('what should happen before the orchestrator starts an agent', () => {
  const HERE: Arm = { how: 'local' }

  it('waits for the requester where an extension holds it, and starts nothing', async () => {
    const repo = mkrepo()
    queued(repo, 'refunds')
    const asked: unknown[] = []
    const { host, started } = await listen(repo, async (request) => {
      asked.push(request)
      return {
        wait: 'ask whoever asked before starting app/refunds: something is missing',
        problems: [],
      }
    })
    await expect(
      host.act('worker/start', { task: 'app/refunds', prompt: 'fix it' }, HERE),
    ).rejects.toThrow('not started: ask whoever asked before starting app/refunds')
    // With the words the task was made with, which its plan is read against.
    expect(asked).toEqual([
      { act: 'start', project: 'app', task: 'app/refunds', request: 'fix it', asked: 'do refunds' },
    ])
    expect(started).toEqual([])
  })

  it('starts it, and says what could not be asked, when the hold could not answer', async () => {
    const repo = mkrepo()
    queued(repo, 'refunds')
    const { host, started } = await listen(repo, async () => ({
      wait: null,
      problems: ['Jev: TypeSafe answered 503'],
    }))
    const answer = await host.act(
      'worker/start',
      { task: 'app/refunds', prompt: 'make refunds retry three times' },
      HERE,
    )
    expect(answer).toMatchObject({
      unasked: 'asked first and not answered: Jev: TypeSafe answered 503',
    })
    expect(started).toHaveLength(1)
  })

  it('leaves out what the task was made with when the agent would be told the same words', async () => {
    const repo = mkrepo()
    queued(repo, 'refunds')
    const asked: unknown[] = []
    const { host } = await listen(repo, async (request) => {
      asked.push(request)
      return { wait: null, problems: [] }
    })
    await host.act('worker/start', { task: 'app/refunds', prompt: 'do refunds' }, HERE)
    expect(asked).toEqual([
      { act: 'start', project: 'app', task: 'app/refunds', request: 'do refunds' },
    ])
  })

  it('asks nothing when there is nothing to say to the agent', async () => {
    const repo = mkrepo()
    queued(repo, 'lint')
    let asked = 0
    const { host, started } = await listen(repo, async () => {
      asked++
      return { wait: 'no', problems: [] }
    })
    await host.act('worker/start', { task: 'app/lint' }, HERE)
    expect(asked).toBe(0)
    expect(started).toHaveLength(1)
  })
})

describe('who an act sent to another machine says asked for it', () => {
  it('is the keyboard, or a device of the person’s, and nothing a machine link or a narrowed arm says', () => {
    expect(personOf({ how: 'local' })).toBe('you')
    expect(personOf({ how: 'owner', device: 'a1b2c3d4e5f60718', theirs: true })).toBe(
      'device a1b2c3d4e5f60718',
    )
    expect(personOf({ how: 'owner', device: 'machine mac' })).toBeUndefined()
    expect(
      personOf({ how: 'owner', device: 'a1b2c3d4e5f60718', theirs: true, typed: true }),
    ).toBeUndefined()
    expect(personOf(TIDY)).toBeUndefined()
  })
})
