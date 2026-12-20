import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkerSpec } from '@tade/harnesses-core'
import { afterEach, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter } from './workers-harness.ts'

// A task's kind and its role (design §5.1, §12.2), as the workbench reads them
// at the one place an agent starts: an `operate` task is refused an agent
// whoever asks, and a task whose work is a document runs on the `plan` role's
// route, under its project's own route and over the default.

/** A fake whose lane has something alive in it, so a start is a start, and what each started on. */
class Standing extends FakeAdapter {
  readonly launched: string[] = []
  /** Each start's task and the model its route gave it, `-` for none. */
  readonly on: string[] = []
  override launchSpec(spec: WorkerSpec) {
    this.launched.push(spec.task)
    this.on.push(`${spec.task} ${spec.model?.id ?? '-'}`)
    return {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 60_000)', spec.run],
      env: {},
    }
  }
}

const opened: Workbench[] = []
afterEach(async () => {
  for (const one of opened.splice(0)) {
    for (const task of ['app/design', 'app/build']) await one.stopAgent(task).catch(() => {})
    await one.close()
  }
})

async function open(config: string) {
  const repo = mkrepo()
  repo.commit('first')
  const home = tmp('tade-kinds-')
  writeFileSync(join(home, 'config.yaml'), config.replaceAll('ROOT', repo.root))
  const adapters: Record<string, Standing> = {}
  const client = await Workbench.open({
    home,
    harnessHome: tmp('tade-kinds-own-'),
    harnesses: {
      durable: () => (adapters.durable ??= new Standing()),
    },
  })
  opened.push(client)
  return { client, home, adapters }
}

it('keeps an operate task’s kind and never starts an agent for it', async () => {
  const { client, home, adapters } = await open('projects:\n  app:\n    root: ROOT\n')
  const task = await client.createTask({
    project: 'app',
    slug: 'pause-the-queue',
    intent: 'pause the queue for tonight',
    kind: 'operate',
  })
  const file = parseYaml(
    readFileSync(join(home, 'projects/app/tasks/pause-the-queue/task.yaml'), 'utf8'),
  )
  expect(file.kind).toBe('operate')
  const created = (await client.log.read({ types: ['task_created'] })).at(-1)
  expect(created?.detail.kind).toBe('operate')
  await expect(
    client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'pause it' }),
  ).rejects.toThrow(/operate work .* no agent starts for/)
  expect(adapters.durable?.launched ?? []).toEqual([])

  // A change task is written as every task before kinds was: no kind at all.
  await client.createTask({ project: 'app', slug: 'fix', intent: 'fix it', kind: 'change' })
  const change = parseYaml(readFileSync(join(home, 'projects/app/tasks/fix/task.yaml'), 'utf8'))
  expect(change.kind).toBeUndefined()
})

it('starts a document’s agent on the plan role’s route, and a change’s on the act role’s', async () => {
  const { client, adapters } = await open(
    [
      'workers:',
      '  default: cheap',
      '  roles:',
      '    plan: deep',
      '  routes:',
      '    cheap:',
      '      harness: durable',
      '      model: small',
      '    deep:',
      '      harness: durable',
      '      model: large',
      'projects:',
      '  app:',
      '    root: ROOT',
      '',
    ].join('\n'),
  )
  const plan = await client.createTask({
    project: 'app',
    slug: 'design',
    intent: 'write the design',
    produces: 'design.md',
  })
  await client.startAgent({ task: plan.id, cwd: plan.worktree, prompt: 'write it' })
  const change = await client.createTask({ project: 'app', slug: 'build', intent: 'build it' })
  await client.startAgent({ task: change.id, cwd: change.worktree, prompt: 'build it' })
  // One harness, two routes: told apart by what each start was put on.
  expect(adapters.durable?.on).toEqual([`${plan.id} large`, `${change.id} small`])
})

it('keeps a queued small task’s model and starts it on the small route', async () => {
  const { client, home, adapters } = await open(
    [
      'workers:',
      '  default: cheap',
      '  roles:',
      '    act: deep',
      '  sizes:',
      '    small: flash',
      '  routes:',
      '    cheap:',
      '      harness: durable',
      '      model: cheap-model',
      '    deep:',
      '      harness: durable',
      '      model: deep-model',
      '    flash:',
      '      harness: durable',
      '      provider: mistral',
      '      model: mistral-5-flash',
      'projects:',
      '  app:',
      '    root: ROOT',
      '',
    ].join('\n'),
  )
  const {
    made: [task],
  } = await client.planTasks({
    project: 'app',
    said: 'fix the typo',
    agents: [
      {
        name: 'design',
        said: 'fix the typo',
        prompt: 'fix the typo',
        after: [],
        touches: [],
        size: 'small',
      },
    ],
  })
  if (!task) throw new Error('the plan made nothing')
  const file = parseYaml(readFileSync(join(home, 'projects/app/tasks/design/task.yaml'), 'utf8'))
  expect(file.size).toBe('small')
  // Kept with the queued work, not looked up again by somebody at start time.
  expect(file.start.model).toEqual({ provider: 'mistral', id: 'mistral-5-flash' })

  await client.startQueued({ task: task.id, worktree: task.worktree, why: 'there was room' })
  expect(adapters.durable?.on).toEqual([`${task.id} mistral-5-flash`])
})

it('starts a small task on the model its size names, with no route made for it', async () => {
  const { client, home, adapters } = await open(
    [
      'workers:',
      '  sizes:',
      '    small: openrouter/mistralai/mistral-5-flash',
      '  routes:',
      '    default:',
      '      harness: durable',
      '      model: claude-opus-5',
      'projects:',
      '  app:',
      '    root: ROOT',
      '',
    ].join('\n'),
  )
  const {
    made: [task],
  } = await client.planTasks({
    project: 'app',
    said: 'fix the typo',
    agents: [
      {
        name: 'typo',
        said: 'fix the typo',
        prompt: 'fix the typo',
        after: [],
        touches: [],
        size: 'small',
      },
    ],
  })
  if (!task) throw new Error('the plan made nothing')
  const file = parseYaml(readFileSync(join(home, 'projects/app/tasks/typo/task.yaml'), 'utf8'))
  // Spelled whole, as a route's model row writes one, for the harness to place.
  expect(file.start.model).toEqual({ id: 'openrouter/mistralai/mistral-5-flash' })
  await client.startQueued({ task: task.id, worktree: task.worktree, why: 'there was room' })
  expect(adapters.durable?.on).toEqual([`${task.id} openrouter/mistralai/mistral-5-flash`])
})

it('never starts an agent for an answer, and starts research on the plan role, told it changes nothing', async () => {
  const { client, adapters } = await open(
    [
      'workers:',
      '  default: cheap',
      '  roles:',
      '    plan: deep',
      '  routes:',
      '    cheap:',
      '      harness: durable',
      '      model: small',
      '    deep:',
      '      harness: durable',
      '      model: large',
      'projects:',
      '  app:',
      '    root: ROOT',
      '',
    ].join('\n'),
  )
  const asked = await client.createTask({
    project: 'app',
    slug: 'how-it-works',
    intent: 'how does app talk to the ledger?',
    kind: 'answer',
  })
  await expect(
    client.startAgent({ task: asked.id, cwd: asked.worktree, prompt: 'answer it' }),
  ).rejects.toThrow(/answered from what Tade knows .* make a research task/)
  // Research reads, so it runs where a plan does, with no document named.
  const research = await client.createTask({
    project: 'app',
    slug: 'design',
    intent: 'read how app and ledger integrate',
    kind: 'research',
  })
  await client.startAgent({ task: research.id, cwd: research.worktree, prompt: 'read it' })
  expect(adapters.durable?.on).toEqual([`${research.id} large`])
})

it('starts research on its own role’s route, and what Slack started on Slack’s, whatever its kind', async () => {
  const { client, home, adapters } = await open(
    [
      'workers:',
      '  default: cheap',
      '  roles:',
      '    act: deep',
      '    plan: deep',
      '    research: reader',
      '  sources:',
      '    slack: cheap',
      '  routes:',
      '    cheap:',
      '      harness: durable',
      '      model: small',
      '    deep:',
      '      harness: durable',
      '      model: large',
      '    reader:',
      '      harness: durable',
      '      model: reading',
      'projects:',
      '  app:',
      '    root: ROOT',
      '',
    ].join('\n'),
  )
  const research = await client.createTask({
    project: 'app',
    slug: 'read-it',
    intent: 'read how app and ledger integrate',
    kind: 'research',
  })
  await client.startAgent({ task: research.id, cwd: research.worktree, prompt: 'read it' })
  // A change asked for in Slack: filed as heard there, and on Slack's route, not the act role's.
  const fromSlack = await client.createTask({
    project: 'app',
    slug: 'from-slack',
    intent: 'fix the login bug',
    by: 'orchestrator',
    via: 'slack',
  })
  await client.startAgent({ task: fromSlack.id, cwd: fromSlack.worktree, prompt: 'fix it' })
  expect(adapters.durable?.on).toEqual([`${research.id} reading`, `${fromSlack.id} small`])
  const file = parseYaml(
    readFileSync(join(home, 'projects/app/tasks/from-slack/task.yaml'), 'utf8'),
  )
  expect(file).toMatchObject({ by: 'orchestrator', via: 'slack' })
})
