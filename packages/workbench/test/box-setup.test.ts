import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, cutShortTold, endingTold, setupSaid } from '@tade/core'
import { collectStatus } from '@tade/status'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { BoxedAgents, BoxedLine, BoxedStart, BoxedTold } from '../src/boxed.ts'
import { EventLog } from '../src/events.ts'
import { Workbench } from '../src/workbench.ts'

// A new box's checkout is a bare clone (`@tade/node`'s `checkout.ts`), so its
// agent found no `node_modules` and went looking for a package manager. It is
// readied in the box before its agent starts, as a new worktree is in its
// lane: the project's setup, read the same way, run by whatever holds the box
// in the moment between the box being made and its agent being told anything.
// The boxes are scripted: a box's checkout here is a clone in a folder, and a
// line run in it a shell there.

const TASK = 'demo/fix'

let client: Workbench | null = null
let journal: EventLog | null = null

afterEach(async () => {
  await client?.close().catch(() => {})
  await journal?.close()
  client = null
  journal = null
})

/**
 * `cutAt`: the box stops a line after that many ms, as it would at the setup's deadline.
 * `unreached`: a line never reaches the box, and its run throws that.
 * `filed`: its task is made first, in the project's checkout, as a server's is.
 */
async function boxed(prepare: string, cutAt?: number, unreached?: string, filed = false) {
  const repo = mkrepo()
  const box = join(tmp('tade-box-'), 'checkout')
  runGit(repo.root, 'clone', '-q', '--no-hardlinks', '--', repo.root, box)
  const home = tmp('tade-box-setup-')
  writeFileSync(
    join(home, 'config.yaml'),
    `projects:\n  demo:\n    root: ${repo.root}\n    prepare:\n      command: ${JSON.stringify(prepare)}\n`,
  )
  const started: BoxedStart[] = []
  const ran: BoxedLine[] = []
  const agents: BoxedAgents = {
    start: async (agent) => {
      started.push(agent)
      return { node: 'n', box: 'b', lane: `${agent.task}/agent` }
    },
    stop: async () => true,
    workdirOf: async (task) => (task === TASK ? box : null),
    run: async (task, line) => {
      if (task !== TASK) throw new Error(`nothing holds ${task}'s box`)
      ran.push(line)
      if (unreached) throw new Error(unreached)
      const said = spawnSync('sh', ['-c', line.line], {
        cwd: box,
        encoding: 'utf8',
        timeout: cutAt ?? line.ms,
      })
      return {
        code: said.status,
        timedOut: said.error !== undefined,
        output: `${said.stdout}${said.stderr}`,
        cut: 0,
      }
    },
  }
  journal = await EventLog.open({ path: join(home, 'events.jsonl') })
  client = await Workbench.open({ home, version: '9.9.9', held: { journal, agents } })
  if (filed)
    await client.createTask({ project: 'demo', slug: 'fix', intent: 'go', workspace: 'checkout' })
  await client.startAgent({ task: TASK as never, cwd: repo.root, prompt: 'go', pastLimit: true })
  const warnings = async () =>
    ((await client?.events({ types: ['warning'], task: TASK })) ?? []).map((one) =>
      String((one.detail as { message?: unknown }).message),
    )
  return { box, started, ran, warnings, repo, home }
}

describe('a new box’s checkout', () => {
  it('is readied with the project’s setup in the box before its agent is told anything', async () => {
    const { box, started, ran, warnings } = await boxed('mkdir node_modules && echo installed')
    // Nothing runs until the box is made and its agent is about to be told.
    expect(ran).toEqual([])
    const told = (await started[0]?.told?.(box)) as BoxedTold
    expect(existsSync(join(box, 'node_modules'))).toBe(true)
    const log = join(box, '.git', 'tade-setup.log')
    expect(readFileSync(log, 'utf8')).toBe('installed\n')
    expect(told.instructions).toContain(
      `Tade ran this project's setup, \`mkdir node_modules && echo installed\`, in your worktree; what it printed and how it ended are in ${log}.`,
    )
    // Stamped as its checks' setup is, so their first run installs nothing again.
    expect(existsSync(join(box, '.git', 'tade-prepared'))).toBe(true)
    // In the checkout's `.git`, so none of it is work nobody committed.
    expect(runGit(box, 'status', '--porcelain', '--untracked-files=all')).toBe('')
    expect(await warnings()).toEqual([])
  })

  it('that fails is said, and its agent starts all the same, told where to read why', async () => {
    const { box, started, warnings } = await boxed('echo no registry; exit 3')
    const told = (await started[0]?.told?.(box)) as BoxedTold
    const log = join(box, '.git', 'tade-setup.log')
    expect(readFileSync(log, 'utf8')).toBe('no registry\n')
    // That ending's sentence, as a worktree's agent is told, in place of the general line.
    expect(told.instructions).toContain(
      endingTold('failed', { command: 'echo no registry; exit 3', deadline_s: 600 }, log),
    )
    expect(told.instructions).not.toContain('If it failed or was stopped')
    expect(await warnings()).toEqual([
      `${TASK}'s box's setup (echo no registry; exit 3) failed with exit 3; its agent starts all the same, told to read ${log} in its box`,
    ])
  })

  it('that could not be run there is said, and its agent is told why, since no log was written', async () => {
    const { box, started, warnings } = await boxed(
      'echo installed',
      undefined,
      'the node went away',
    )
    const told = (await started[0]?.told?.(box)) as BoxedTold
    const log = join(box, '.git', 'tade-setup.log')
    expect(existsSync(log)).toBe(false)
    expect(told.instructions).toContain(
      endingTold(
        'unstarted',
        { command: 'echo installed', deadline_s: 600 },
        log,
        'the node went away',
      ),
    )
    expect(told.instructions).toContain('Why: the node went away.')
    expect(told.instructions).not.toContain('If it failed or was stopped')
    expect(await warnings()).toEqual([
      `${TASK}'s box's setup (echo installed) could not be run there: the node went away; its agent starts all the same, told why`,
    ])
  })

  it('stopped at its deadline is said and written down as a worktree’s is', async () => {
    const { box, started, warnings } = await boxed('echo fetching; sleep 5', 300)
    const told = (await started[0]?.told?.(box)) as BoxedTold
    const log = join(box, '.git', 'tade-setup.log')
    expect(told.instructions).toContain(
      cutShortTold({ command: 'echo fetching; sleep 5', deadline_s: 600 }, log),
    )
    expect(told.instructions).not.toContain('If it failed or was stopped')
    const cut = (await client?.events({ types: ['setup_cut_short'], task: TASK })) ?? []
    expect(cut.map((one) => ({ ...one.detail, ran_s: 'n', at: 'n' }))).toEqual([
      { command: 'echo fetching; sleep 5', deadline_s: 600, ran_s: 'n', at: 'n', log },
    ])
    // Not a warning as well: one ending, said once.
    expect(await warnings()).toEqual([])
  })

  it('that ended is said by status beside its task, as a worktree’s is', async () => {
    const command = 'echo no registry; exit 3'
    const { box, started, repo, home } = await boxed(command, undefined, undefined, true)
    const look = async () =>
      (
        await collectStatus({
          config: ConfigSchema.parse({ projects: { demo: { root: repo.root } } }),
          now: Date.now(),
          home: tmp('tade-box-setup-status-'),
          tadeHome: home,
          pr: false,
          processes: async () => ({
            processes: [],
            servers: { looked: true, alive: 0 },
            warnings: [],
          }),
        })
      ).projects[0]?.tasks.find((t) => t.id === TASK)
    // Made in the checkout with no setup of its own, and none has run yet.
    expect((await look())?.setup).toBeUndefined()
    await started[0]?.told?.(box)
    const setup = (await look())?.setup
    expect(setup).toMatchObject({ how: 'failed', command, deadline_s: 600 })
    expect(setup && setupSaid(setup)).toBe(`setup failed with exit 3 (${command})`)
  })

  it('is left alone where the project has no setup, and its agent is told of none', async () => {
    const { box, started, ran } = await boxed('')
    const told = (await started[0]?.told?.(box)) as BoxedTold
    expect(ran).toEqual([])
    expect(told.instructions).not.toContain("this project's setup")
  })
})
