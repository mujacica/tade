import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runProgram, type TadeEvent } from '@tade/core'
import { impeccableExtension } from '@tade/extension-impeccable'
import { ExtensionHost, type ExtensionWorkbench, type GateSaid } from '@tade/extensions-core'
import { afterEach, describe, expect, it } from 'vitest'
import { gitEnv, mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { doneGateExtension, goingNow, SIDE_BY_SIDE } from '../src/extension.ts'
import { forgetJournals } from '../src/journal.ts'
import { readRecord } from '../src/record.ts'

// The three ways finished UI work got past the gate (1 Jan 2027): its commits
// were in another worktree, a cap let it go and a look came after, and its
// wait ran out behind another run. Real git; what stands in is Claude Code.

afterEach(async () => {
  await Promise.all(goingNow())
  forgetJournals()
})

const FINISHED = 'task_done'
let seq = 0
const line = (type: string, task: string, detail: Record<string, unknown>, at = Date.now()) =>
  ({ seq: ++seq, ts: new Date(at).toISOString(), type, task, detail }) as unknown as TadeEvent

async function shop(settings: Record<string, unknown> = {}, takes = 0) {
  const repo = mkrepo()
  const { home } = repo
  const bin = join(home, 'bin')
  mkdirSync(join(home, 'runner', 'node_modules', '.bin'), { recursive: true })
  mkdirSync(bin, { recursive: true })
  mkdirSync(join(home, 'models'), { recursive: true })
  writeFileSync(join(home, 'runner', 'node_modules', '.bin', 'playwright-mcp'), '')
  const model = { id: 'claude-code/claude-sonnet-5-5', provider: 'claude-code', name: 'x' }
  writeFileSync(
    join(home, 'models', 'default.json'),
    JSON.stringify({
      account: null,
      who: null,
      readAt: Date.now(),
      triedAt: Date.now(),
      problem: null,
      models: [{ ...model, name: 'claude-sonnet-5-5' }],
    }),
  )
  const answer = JSON.stringify({
    type: 'result',
    subtype: 'success',
    result: JSON.stringify({ points: [{ id: 'p1', grade: 'done', evidence: 'there' }] }),
  })
  writeFileSync(
    join(bin, 'claude'),
    `#!/bin/sh\nprintf '%s\\n' "$*" | head -n 1 >> '${join(home, 'asked')}'\nsleep ${takes}\nprintf '%s' '${answer}'\n`,
  )
  chmodSync(join(bin, 'claude'), 0o755)
  const env = { PATH: `${bin}:${process.env.PATH}` }
  const gates: { task: string; said: GateSaid }[] = []
  const tade = {
    pid: process.pid,
    lanes: () => [],
    agents: () => [],
    startAgent: async () => {
      throw new Error('it starts no agent')
    },
    gate: async (task: string, said: GateSaid) => {
      gates.push({ task, said })
    },
  } as unknown as ExtensionWorkbench
  const load = (over: Record<string, unknown> = {}) =>
    ExtensionHost.load({
      builtin: [doneGateExtension, impeccableExtension],
      config: {
        extensions: {
          // Off, so a look goes on without it and says so.
          impeccable: { enabled: false },
          'done-gate': {
            enabled: true,
            runner: join(home, 'runner'),
            impeccable: join(home, 'none'),
            copy: false,
            ...settings,
            ...over,
          },
        },
        projects: { shop: { root: repo.root } },
      },
      home,
      env,
      exec: async (command, args, options = {}) =>
        runProgram(command, args, {
          cwd: options.cwd,
          timeoutMs: options.timeoutMs ?? 60_000,
          env: { ...process.env, ...env, ...options.env },
        }),
    })
  const look = (host: ExtensionHost) =>
    host.look('done-gate.finished', {
      project: 'shop',
      input: {},
      since: null,
      turnedOn: new Date(0).toISOString(),
      tade,
    })
  const finish = (tasks: readonly string[], at = Date.now(), worktree = repo.root) => {
    const lines = tasks.flatMap((task) => [
      line('task_created', task, {
        intent_spoken: 'Plans in order',
        worktree,
        workspace: worktree === repo.root ? 'checkout' : 'worktree',
      }),
      line(FINISHED, task, { by: 'agent', summary: 'did it' }, at),
    ])
    writeFileSync(join(home, 'events.jsonl'), `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`)
    forgetJournals()
  }
  const starts = async () =>
    (await readRecord(home)).filter((one) => one.kind === 'started').map((one) => one.task)
  return { repo, home, gates, load, look, finish, starts }
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    env: gitEnv() as NodeJS.ProcessEnv,
    encoding: 'utf8',
  }).trim()

describe('finished UI work is looked at before it is done', () => {
  it('finds a task’s commits in a detached worktree of its own, and looks at that tree', async () => {
    const w = await shop()
    const away = join(tmp('tade-dg-away-'), 'elsewhere')
    git(w.repo.root, 'worktree', 'add', '--detach', away)
    mkdirSync(join(away, 'src', 'components'), { recursive: true })
    writeFileSync(join(away, 'src', 'components', 'Plans.tsx'), 'export {}\n')
    git(away, 'add', '-A')
    git(away, 'commit', '-m', 'plans\n\nTade-Task: shop/plans')
    w.finish(['shop/plans'])
    await w.look(await w.load())
    await Promise.all(goingNow())
    expect(await w.starts()).toEqual(['shop/plans'])
    expect(w.gates.map((one) => one.said.kind)).toEqual(['checking', 'judged'])
    const finished = (await readRecord(w.home)).find((one) => one.kind === 'finished')
    const verdict = JSON.parse(
      readFileSync(join((finished as { folder: string }).folder, 'verdict.json'), 'utf8'),
    )
    expect(verdict.commit).toBe(git(away, 'rev-parse', 'HEAD'))
    expect(verdict.impeccable).toMatchObject({
      ran: false,
      why: expect.stringContaining('the Impeccable extension is off'),
    })
  })

  it('never looks at a task a cap let go, once the cap has cleared', async () => {
    const w = await shop({ per_day: 1 })
    for (const name of ['one', 'two'])
      w.repo.commit(`${name}\n\nTade-Task: shop/${name}`, { [`src/components/${name}.tsx`]: '1' })
    w.finish(['shop/one'])
    await w.look(await w.load())
    await Promise.all(goingNow())
    w.finish(['shop/one', 'shop/two'])
    await w.look(await w.load())
    expect(w.gates.at(-1)).toMatchObject({
      task: 'shop/two',
      said: { kind: 'judged', state: 'skipped', summary: expect.stringMatching(/per_day/) },
    })
    // Tomorrow, or the cap raised: it was let go as finished, and stays so.
    await w.look(await w.load({ per_day: 50 }))
    await Promise.all(goingNow())
    expect(await w.starts()).toEqual(['shop/one'])
  })

  it('holds a task that waits its turn behind other runs', async () => {
    const w = await shop({ shoot: { shop: 'true' } }, 2)
    for (const name of ['one', 'two'])
      w.repo.commit(`${name}\n\nTade-Task: shop/${name}`, { [`src/components/${name}.tsx`]: '1' })
    w.finish(['shop/one', 'shop/two'])
    await w.look(await w.load())
    expect(await w.starts()).toEqual(['shop/one'])
    const waits = w.gates.filter((one) => one.task === 'shop/two')
    expect(waits).toHaveLength(1)
    expect(waits[0]?.said).toMatchObject({ kind: 'checking', why: expect.stringMatching(/turn/) })
    // Longer than the ten minutes a gate has for its first word.
    const until = waits[0]?.said.kind === 'checking' ? waits[0].said.until : 0
    expect(until).toBeGreaterThan(Date.now() + 11 * 60_000)
  })

  it('runs three side by side where the shots are Tade’s own, and the fourth waits', async () => {
    const w = await shop({}, 2)
    const names = ['one', 'two', 'three', 'four']
    for (const name of names)
      w.repo.commit(`${name}\n\nTade-Task: shop/${name}`, { [`src/components/${name}.tsx`]: '1' })
    w.finish(names.map((name) => `shop/${name}`))
    await w.look(await w.load())
    expect(await w.starts()).toHaveLength(SIDE_BY_SIDE)
    expect(SIDE_BY_SIDE).toBe(3)
    const waits = w.gates.filter(({ said }) => said.kind === 'checking' && /turn/.test(said.why))
    expect(waits).toHaveLength(1)
  })

  it('looks at nobody else’s commits, and lets go of work whose tree is gone, saying so', async () => {
    const w = await shop()
    w.repo.commit('theirs\n\nTade-Task: shop/other', { 'src/components/Theirs.tsx': '1' })
    const gone = join(tmp('tade-dg-gone-'), 'was-here')
    w.finish(['shop/words'])
    await w.look(await w.load())
    w.finish(['shop/lost'], Date.now(), gone)
    await w.look(await w.load())
    await Promise.all(goingNow())
    expect(await w.starts()).toEqual([])
    const last = (task: string) => w.gates.filter((one) => one.task === task).at(-1)?.said
    expect(last('shop/lost')).toMatchObject({
      kind: 'judged',
      state: 'skipped',
      summary: expect.stringMatching(/worktree is gone/),
    })
    expect(last('shop/words')).not.toMatchObject({ kind: 'checking' })
  })

  it('starts one run where two looks come at once on one commit', async () => {
    const w = await shop({}, 1)
    w.repo.commit('one\n\nTade-Task: shop/one', { 'src/components/one.tsx': '1' })
    w.finish(['shop/one'])
    // Two windows’ worth of looks: neither has read what the other is about to write.
    const [a, b] = [await w.load(), await w.load()]
    await Promise.all([w.look(a), w.look(b)])
    await Promise.all(goingNow())
    expect(await w.starts()).toEqual(['shop/one'])
  })

  it('gives a second task on one commit and ask the verdict there is, under the same run', async () => {
    const w = await shop()
    w.repo.commit('both\n\nTade-Task: shop/one\nTade-Task: shop/two', {
      'src/components/one.tsx': '1',
    })
    w.finish(['shop/one', 'shop/two'])
    await w.look(await w.load())
    await Promise.all(goingNow())
    await w.look(await w.load())
    await Promise.all(goingNow())
    expect(await w.starts()).toHaveLength(1)
    const finished = (await readRecord(w.home)).filter((one) => one.kind === 'finished')
    expect(finished.map((one) => one.task).sort()).toEqual(['shop/one', 'shop/two'])
    expect(new Set(finished.map((one) => one.run)).size).toBe(1)
    // Each is let go by it: neither is left being checked.
    for (const task of ['shop/one', 'shop/two'])
      expect(w.gates.filter((one) => one.task === task).at(-1)?.said.kind).toBe('judged')
  })
})
