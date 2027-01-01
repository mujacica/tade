import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type PlannedAgent, taskDir } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { documentsOf } from '../src/documents.ts'
import { makePlan } from '../src/plans.ts'
import { readTaskFile, taskContextPath } from '../src/tasks.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter } from './workers-harness.ts'

// Making a plan is all or nothing about names, against real git and a real
// journal. On 2026-10-11 a plan made its first task, then threw on its second
// agent's name — used before, and only asked as each task was made — and the
// task it left behind was the name the next attempt was refused over.

/**
 * A harness that files `a.b` and `a-b` as one conversation, as pi once did: Pi Durable's key is a
 * hash of the whole name, so the rule against carrying on another task's conversation is held
 * over a harness whose keys can meet.
 */
class Folding extends FakeAdapter {
  override conversationKey(task: string) {
    return task.replace(/[^a-zA-Z0-9/-]+/g, '-')
  }
}

const agent = (name: string, over: Partial<PlannedAgent> = {}): PlannedAgent => ({
  name,
  said: `do ${name}`,
  prompt: `please do ${name}`,
  after: [],
  touches: [],
  ...over,
})

describe('making a plan', () => {
  let repo: ReturnType<typeof mkrepo>
  let home: string
  let client: Workbench

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-plans-')
    writeFileSync(
      join(home, 'config.yaml'),
      `agents:\n  workspace: checkout\nprojects:\n  app:\n    root: ${repo.root}\n`,
    )
    client = await Workbench.open({
      home,
      version: '9.9.9',
      harnesses: { durable: () => new Folding() },
    })
  })

  afterEach(async () => {
    await client.close().catch(() => {})
  })

  /** A task made and taken away again: its name is used for good. */
  const usedUp = async (name: string, ran = false) => {
    const [task] = (await client.planTasks({ project: 'app', said: '', agents: [agent(name)] }))
      .made
    if (!task) throw new Error(`${name} was not made`)
    // Its agent ran before it went: what the journal says of work that started.
    if (ran) await client.log.append({ type: 'run_started', task: task.id, detail: {} })
    const removed = await client.removeTask({
      root: repo.root,
      worktree: task.worktree,
      branch: task.branch,
      task: task.id,
    })
    expect(removed.removed).toBe(true)
  }

  const efforts = async () => (await client.events({ types: ['effort_named'] })).length

  it('says so of an agent that touches a whole package, as the tree has it', async () => {
    repo.commit('two packages', { 'package.json': '{}', 'packages/ui/package.json': '{}' })
    const made = await client.planTasks({
      project: 'app',
      said: '',
      agents: [
        agent('everything', { touches: ['packages/ui/src'] }),
        // A folder that is not a package is a folder, and fine to name.
        agent('precise', { touches: ['packages/ui/src/menu'] }),
      ],
    })
    expect(made.warnings[0]).toBe(
      'everything says it touches all of packages/ui/src, a whole package: anything uncommitted in it holds its start, and every agent in it collides with it. Name the files it will change instead',
    )
    expect(made.warnings.slice(1).join('\n')).not.toContain('precise says')
  })

  it('marks the document work follows as acted on, and refuses one there is not, before making anything', async () => {
    // A research task, long finished and removed: work from it waits on nothing.
    await client.log.append({
      type: 'task_done',
      task: 'app/audit',
      detail: { by: 'agent', produces: join(home, 'projects/app/documents/audit/A.md') },
    })
    await expect(
      client.planTasks({
        project: 'app',
        said: 'fix what it found',
        agents: [
          agent('fix-one', { follows: ['app/audit'] }),
          agent('fix-two', { follows: ['app/none'] }),
        ],
      }),
    ).rejects.toThrow('fix-two: app/none produced no document')
    expect(existsSync(taskDir(home, 'app/fix-one'))).toBe(false)
    await client.planTasks({
      project: 'app',
      said: 'fix what it found',
      agents: [agent('fix-one', { follows: ['app/audit'] })],
    })
    const [created] = await client.events({ types: ['task_created'], task: 'app/fix-one' })
    expect(created?.detail.follows).toEqual(['app/audit'])
    const [doc] = await documentsOf(client)
    expect(doc?.followed).toEqual(['app/fix-one'])
    // A document's own agent may not say it is acted on.
    await expect(
      client.createTask({
        project: 'app',
        slug: 'self-mark',
        intent: 'x',
        follows: ['app/audit'],
        by: 'agent:app/audit',
      }),
    ).rejects.toThrow('cannot say work follows its own document')
  })

  it('says which work the person asked for: what an orchestrator makes on their words, and no other', async () => {
    client.forPerson = () => true
    try {
      for (const [slug, by] of [
        ['on-their-words', 'orchestrator'],
        ['on-a-timer', 'schedule:nightly'],
      ] as const)
        await client.createTask({ project: 'app', slug, intent: 'x', by })
      client.forPerson = () => false
      await client.createTask({ project: 'app', slug: 'on-news', intent: 'x', by: 'orchestrator' })
    } finally {
      client.forPerson = null
    }
    const theirs = async (slug: string) =>
      (await client.events({ types: ['task_created'], task: `app/${slug}` }))[0]?.detail.their_words
    expect(await theirs('on-their-words')).toBe(true)
    expect(await theirs('on-a-timer')).toBeUndefined()
    expect(await theirs('on-news')).toBeUndefined()
  })

  it('makes nothing, and names no effort, when a later agent’s name was used before', async () => {
    await usedUp('key-echo-not-paced')
    await expect(
      client.planTasks({
        project: 'app',
        said: 'the bottom bar, then the key echo',
        effort: 'bar-and-echo',
        agents: [
          agent('bottom-bar-jev-and-remote'),
          agent('key-echo-not-paced', {
            after: [{ agent: 'bottom-bar-jev-and-remote', why: 'same file' }],
          }),
        ],
      }),
    ).rejects.toThrow(
      /^the plan was not made: app\/key-echo-not-paced was used before, and a task's name is never used twice: name it again \(free: key-echo-not-paced-2\)\. app\/key-echo-not-paced was removed before it started: change queued work with tade_queue_change retell \(prompt, touches\) or after \(what it waits on\) rather than removing it and planning it again$/,
    )
    // The first agent, which once was made before the second was refused.
    expect(existsSync(taskDir(home, 'app/bottom-bar-jev-and-remote'))).toBe(false)
    expect(
      await client.events({ types: ['task_created'], task: 'app/bottom-bar-jev-and-remote' }),
    ).toEqual([])
    expect(await efforts()).toBe(0)
  })

  it('names every clash in one refusal, each with a free name, and the plan’s own problems too', async () => {
    await usedUp('gone')
    await usedUp('gone-2')
    await client.planTasks({ project: 'app', said: '', agents: [agent('here')] })
    await usedUp('a-b')
    const refused = client.planTasks({
      project: 'app',
      said: '',
      agents: [
        agent('fine'),
        agent('gone'),
        agent('here'),
        // The harness keeps both `app/a.b` and `app/a-b` as one conversation.
        agent('a.b'),
        agent('lost', { after: [{ agent: 'ghost', why: 'it said so' }] }),
      ],
    })
    await expect(refused).rejects.toThrow(
      'the plan was not made: lost waits on ghost, which is neither in the plan nor a task Tade has; ' +
        "app/gone was used before, app/here is a task already and app/a.b would carry on app/a-b's conversation, and a task's name is never used twice: " +
        // `gone-2` was used too, so the free name skips it.
        'name them again (free: gone-3, here-2, a.b-2), or have the work wait on what is a task already, in after, rather than planning it again. ' +
        // Both went before they started; `here` is still queued, and says so above.
        'app/gone and app/a-b were removed before they started: change queued work with tade_queue_change retell (prompt, touches) or after (what it waits on) rather than removing it and planning it again',
    )
    expect(existsSync(taskDir(home, 'app/fine'))).toBe(false)
  })

  // On 2026-10-13 seventeen queued tasks were removed to be planned again, and
  // the refusal over four of the names offered `-2` names and nothing else.
  it('says what changes queued work in place only of a name removed lately, before it started', async () => {
    await usedUp('started-then-removed', true)
    await usedUp('removed-long-ago')
    const deps = (now: number) => ({
      config: client.config,
      events: client.events.bind(client),
      note: async () => {},
      createTask: client.createTask.bind(client),
      resolveModel: (said: string, project: string) =>
        client.resolveModel(said, undefined, project),
      keyOf: [],
      now: () => now,
    })
    const plan = (name: string) => ({ project: 'app', said: '', agents: [agent(name)] })
    await expect(makePlan(deps(Date.now()), plan('started-then-removed'))).rejects.toThrow(
      /^the plan was not made: app\/started-then-removed was used before, and a task's name is never used twice: name it again \(free: started-then-removed-2\)$/,
    )
    // Over an hour on, it is no longer the re-plan the removal was made for.
    await expect(
      makePlan(deps(Date.now() + 61 * 60_000), plan('removed-long-ago')),
    ).rejects.toThrow(/^the plan was not made: app\/removed-long-ago was used before, [^.]*\)$/)
    await expect(makePlan(deps(Date.now()), plan('removed-long-ago'))).rejects.toThrow(
      /app\/removed-long-ago was removed before it started: change queued work with tade_queue_change retell/,
    )
  })

  it('says nothing to all its agents where one project of it is linked to accounts', async () => {
    const plan = {
      project: 'app',
      said: 'one change in two places',
      context: 'the whole of it',
      agents: [
        agent('here', { project: 'app', context: 'our half' }),
        agent('there', { project: 'web', context: 'their half' }),
      ],
    }
    const spanning = (links: object) => {
      client.config = {
        ...client.config,
        projects: {
          app: { root: repo.root, ...links },
          web: { root: mkrepo().root },
        },
      }
    }
    spanning({ links: [{ account: 'northwind' }] })
    await expect(client.planTasks(plan)).rejects.toThrow(
      "put what each needs in that agent's own context",
    )
    expect(existsSync(taskDir(home, 'app/here'))).toBe(false)
    const { context: _shared, ...halves } = plan
    const { made } = await client.planTasks(halves)
    const told = (task: string) => readFileSync(taskContextPath(home, task), 'utf8')
    expect(made.map((one) => told(one.id).trim())).toEqual(['our half', 'their half'])
    // With no links, what is said to all of them reaches each, as it did.
    spanning({})
    await client.planTasks({
      ...plan,
      agents: [agent('here-2', { project: 'app' }), agent('there-2', { project: 'web' })],
    })
    expect(told('web/there-2')).toContain('the whole of it')
  })

  it('refuses two agents of one plan that would be one conversation', async () => {
    await expect(
      client.planTasks({ project: 'app', said: '', agents: [agent('x.y'), agent('x-y')] }),
    ).rejects.toThrow(/app\/x-y would carry on app\/x\.y's conversation.*\(free: x-y-2\)/)
    expect(existsSync(taskDir(home, 'app/x.y'))).toBe(false)
  })

  it('writes an effort’s sentence down only when it is new', async () => {
    const plan = (said: string, name: string) =>
      client.planTasks({ project: 'app', said, effort: 'spinner', agents: [agent(name)] })
    await plan('a steady spinner', 'spinner-own-clock')
    expect(await efforts()).toBe(1)
    await plan('a steady spinner', 'spinner-steady-clock')
    expect(await efforts()).toBe(1)
    await expect(plan('a steady spinner, again', 'spinner-own-clock')).rejects.toThrow(
      /is a task already/,
    )
    expect(await efforts()).toBe(1)
    await plan('an even spinner', 'spinner-even-cadence')
    const said = (await client.events({ types: ['effort_named'] })).map(
      (event) => event.detail.intent_spoken,
    )
    expect(said).toEqual(['a steady spinner', 'an even spinner'])
  })

  it('writes the plan’s context beside every task it makes, before each agent’s own', async () => {
    // Said once in the plan, where on 2026-10-13 it had nowhere to go but
    // thirteen prompts and was left in each of them as PAGE_BRIEF.
    const brief = 'Every page: its own files only, and the design doc first.'
    const { made } = await client.planTasks({
      project: 'app',
      said: 'redesign the pages',
      context: brief,
      agents: [agent('page-inbox'), agent('page-runs', { context: 'A run is an effort.' })],
    })
    expect(made.map((task) => task.id)).toEqual(['app/page-inbox', 'app/page-runs'])
    const read = (id: string) => readFileSync(taskContextPath(home, id), 'utf8')
    expect(read('app/page-inbox')).toBe(`${brief}\n`)
    expect(read('app/page-runs')).toBe(`${brief}\n\nA run is an effort.\n`)
  })

  // On 2026-12-20 eight tasks asked for paused were planned, the queue was
  // paused around them and resumed, and the four that waited on nothing started
  // before the orchestrator could park them one by one.
  it('makes every task parked when the plan says so, and says who parked each', async () => {
    const { made } = await client.planTasks(
      { project: 'app', said: 'queue these paused', parked: true, agents: [agent('held-one')] },
      'orchestrator',
    )
    const [task] = made
    expect((await readTaskFile(home, task?.id ?? ''))?.parked).toBe(true)
    const parks = await client.events({ types: ['state_change'], task: 'app/held-one' })
    expect(parks.map((event) => event.detail)).toEqual([{ state: 'parked', by: 'orchestrator' }])
    const { made: plain } = await client.planTasks({
      project: 'app',
      said: 'and this one now',
      agents: [agent('not-held')],
    })
    expect((await readTaskFile(home, plain[0]?.id ?? ''))?.parked).toBe(false)
  })

  describe('when making stops after every check has passed', () => {
    /** The workbench's own deps, with making the `fail`th task failing as a disk would. */
    const failing = (fail: number) => {
      let n = 0
      return {
        config: client.config,
        events: client.events.bind(client),
        note: async () => {},
        createTask: (req: Parameters<Workbench['createTask']>[0]) =>
          n++ === fail
            ? Promise.reject(new Error('ENOSPC: no space left'))
            : client.createTask(req),
        resolveModel: (said: string, project: string) =>
          client.resolveModel(said, undefined, project),
        keyOf: [],
      }
    }
    const chain = {
      project: 'app',
      said: '',
      agents: [
        agent('first'),
        agent('second', { after: [{ agent: 'first', why: 'builds on it' }] }),
        agent('third', { after: [{ agent: 'second', why: 'builds on it' }] }),
      ],
    }

    it('names what it made, which stays queued, and what is left to plan again', async () => {
      await expect(makePlan(failing(1), chain)).rejects.toThrow(
        'the plan was made only in part: app/first is queued, then app/second could not be made: ENOSPC: no space left. ' +
          'app/second and app/third were not made: plan only those again, waiting on what was made where they need to',
      )
      expect(existsSync(taskDir(home, 'app/first'))).toBe(true)
      expect(existsSync(taskDir(home, 'app/second'))).toBe(false)
    })

    it('says plainly that nothing was made when the first could not be', async () => {
      await expect(makePlan(failing(0), chain)).rejects.toThrow(
        /^the plan was not made: app\/first could not be made: ENOSPC: no space left$/,
      )
      expect(existsSync(taskDir(home, 'app/first'))).toBe(false)
    })
  })
})
