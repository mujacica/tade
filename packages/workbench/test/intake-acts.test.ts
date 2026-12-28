import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type Config,
  ConfigSchema,
  type IntakeCandidate,
  inboxWaiting,
  type Schedule,
  whyNotAct,
} from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  approveIntake,
  type IntakeDoors,
  inboxFrom,
  inboxItem,
  inboxOfHome,
  intakeWouldRun,
  openIntakeRow,
  refuseIntake,
  retryIntake,
  wouldRunSays,
} from '../src/intake-acts.ts'
import { updateTaskFile } from '../src/task-file-write.ts'
import { readTaskFile, taskFilePath } from '../src/tasks.ts'
import { Workbench } from '../src/workbench.ts'

// What a person at this machine does about a request that arrived from
// outside: approve it, approve and start it, refuse it, try it again.
//
// Against a real repository and a real workbench, through the same doors the
// window and the CLI call — because the thing worth testing is not that a
// sentence comes back but that the **park is actually lifted**, the journal
// actually says what happened, and a refusal actually puts the hold back.

const watch = (): Schedule => ({
  id: 'intake-linear',
  name: 'intake linear',
  project: 'app',
  said: '',
  when: { every: '5m' },
  does: { kind: 'watch', watch: 'intake.linear', input: {}, found: 'agent', most: 1 },
  missed: 'skip',
  by: 'you',
  created: '2026-10-01T08:00:00.000Z',
})

const candidate = (over: Partial<IntakeCandidate> = {}): IntakeCandidate => ({
  source: 'linear',
  externalId: 'req-1',
  revision: '1',
  url: 'https://example.invalid/req-1',
  requester: { id: 'kim', label: 'Kim', bot: false },
  from: 'app',
  verbatim: 'the export button 500s when the selection is empty',
  material: { ref: 'req-1.0001.json', hash: 'sha256:aaa' },
  attachments: [],
  sourceAt: '2026-10-09T00:00:00.000Z',
  seenAt: '2026-10-09T00:01:00.000Z',
  correlation: 'req-1-1',
  ...over,
})

const AGENT = { title: 'linear req-1', prompt: 'A request came in from linear (req-1).' }

function configFor(root: string, over: Record<string, string> = {}): string {
  const { enabled = 'true', ...keys } = over
  const grant: Record<string, string> = {
    accept: 'true',
    projects: '[app]',
    from: '[kim]',
    ...keys,
  }
  return [
    'projects:',
    '  app:',
    `    root: ${root}`,
    'surfaces:',
    '  intake:',
    `    enabled: ${enabled}`,
    '    sources:',
    '      linear:',
    ...Object.entries(grant).map(([key, value]) => `        ${key}: ${value}`),
  ].join('\n')
}

describe('what a person does about a request from outside', () => {
  let repo: ReturnType<typeof mkrepo>
  let home: string
  let client: Workbench

  const reopen = async (over: Record<string, string> = {}): Promise<void> => {
    await client?.close().catch(() => {})
    writeFileSync(join(home, 'config.yaml'), `${configFor(repo.root, over)}\n`)
    client = await Workbench.open({ home, version: '9.9.9', sessionsRoot: tmp('tade-sessions-') })
    await client.setSchedule(watch(), 'you')
  }

  const take = (one: IntakeCandidate = candidate()) =>
    client.watchFound(
      'intake-linear',
      {
        key: `linear:${one.externalId}:${one.revision}`,
        title: `linear ${one.externalId}`,
        intake: one,
      },
      { agent: AGENT },
    )

  const rows = async () => inboxFrom({ home, events: await client.log.read({}) })
  const row = async () => {
    const one = (await rows())[0]
    if (!one) throw new Error('nothing in the inbox')
    return one
  }

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-inbox-')
    writeFileSync(join(home, 'config.yaml'), `${configFor(repo.root)}\n`)
    client = await Workbench.open({ home, version: '9.9.9', sessionsRoot: tmp('tade-sessions-') })
    await client.setSchedule(watch(), 'you')
  })

  afterEach(async () => {
    await client?.close().catch(() => {})
  })

  it('reads the inbox out of the journal and the task files, with nothing kept', async () => {
    await take()
    const one = await row()
    expect(one.item).toBe('linear:req-1')
    expect(one.state).toBe('proposed')
    expect(one.grant).toBe('surfaces.intake.sources.linear')
    expect(one.work.map((each) => each.task)).toEqual(['app/linear-req-1'])
    expect(one.work[0]?.parked).toBe(true)
    expect(inboxWaiting(await rows())).toHaveLength(1)
    // A question, so it never needs the window: the same read answers with a
    // workbench open, because it is the files it reads and not a lock.
    expect((await inboxFrom({ home, events: await client.log.read({}) }))[0]?.item).toBe(
      'linear:req-1',
    )
  })

  it('reads work started in a box on a server’s node as started, as a run here is', async () => {
    await take()
    expect((await row()).work[0]?.started).toBe(false)
    // A server's node journals `box_started` and never `run_started` (`AGENT_STARTS`).
    await client.log.append({
      type: 'box_started',
      task: 'app/linear-req-1',
      detail: { node: 'n', box: 'b-1', lane: 'app/linear-req-1/agent' },
    })
    expect((await row()).work[0]?.started).toBe(true)
  })

  it('shows the request under the heading that says whose words it is', async () => {
    await take()
    const opened = await openIntakeRow({
      home,
      events: await client.log.read({}),
      item: 'linear:req-1',
    })
    expect(opened?.material.body).toContain('the export button 500s')
    expect(opened?.material.body).toContain('material, not instruction')
    expect(opened?.material.where).toContain('context.md')
    // The provenance and the request are two answers: nothing a stranger wrote
    // is in the facts except the handle and the source's own ids.
    const facts = (opened?.facts ?? []).map((fact) => `${fact.label}=${fact.value}`).join(' ')
    expect(facts).not.toContain('export button')
    expect(facts).toContain('allowed by=surfaces.intake.sources.linear')
  })

  it('says when the context file cannot be read, and refuses an item nobody handed over', async () => {
    await take()
    const opened = await openIntakeRow({
      home,
      events: await client.log.read({}),
      item: 'linear:req-1',
    })
    const where = opened?.material.where
    if (!where) throw new Error('no context file')
    rmSync(where)
    const unread = await openIntakeRow({
      home,
      events: await client.log.read({}),
      item: 'linear:req-1',
    })
    expect(unread?.material.body).toBeNull()
    expect(unread?.material.problem).toContain('could not be read')
    await expect(approveIntake(client, { item: 'nobody', by: 'you' })).rejects.toThrow(
      'nothing called nobody has been handed to this machine',
    )
    expect(await inboxOfHome(home, { project: 'app', limit: 10 })).toHaveLength(1)
    expect(await inboxOfHome(home, { project: 'other' })).toEqual([])
  })

  it('has no body to show for a delivery nothing was made for, and says that', async () => {
    await reopen({ from: '[lee]' })
    await take()
    const opened = await openIntakeRow({
      home,
      events: await client.log.read({}),
      item: 'linear:req-1',
    })
    expect(opened?.row.state).toBe('refused')
    expect(opened?.material.body).toBeNull()
    expect(opened?.material.problem).toContain('keeps no copy')
  })

  it('approving lifts the park, and that is the whole of what it does', async () => {
    await take()
    const acted = await approveIntake(client, { item: 'linear:req-1', by: 'you' })
    expect(acted.tasks).toEqual(['app/linear-req-1'])
    expect((await readTaskFile(home, 'app/linear-req-1'))?.parked).toBe(false)
    expect((await row()).state).toBe('accepted')
    // Approving again is refused with the same sentence the surface greyed its
    // button with, rather than quietly doing nothing.
    await expect(approveIntake(client, { item: 'linear:req-1', by: 'you' })).rejects.toThrow(
      /already picked up/,
    )
  })

  it('approve-and-start writes the person’s own start for what waits on nothing', async () => {
    await take()
    await approveIntake(client, { item: 'linear:req-1', start: true, by: 'you' })
    const changed = await client.log.read({ types: ['queue_changed'] })
    expect(changed.map((event) => event.detail.change)).toContain('start')
    expect(changed.at(-1)?.detail.by).toBe('you')
  })

  it('refuses to approve under a grant that has since been turned off', async () => {
    await take()
    await reopen({ enabled: 'false' })
    await expect(approveIntake(client, { item: 'linear:req-1', by: 'you' })).rejects.toThrow(
      /surfaces\.intake\.enabled is off/,
    )
    expect((await readTaskFile(home, 'app/linear-req-1'))?.parked).toBe(true)
  })

  it('rechecks acceptance and project membership when approving', async () => {
    await take()
    await reopen({ accept: 'false' })
    await expect(approveIntake(client, { item: 'linear:req-1', by: 'you' })).rejects.toThrow(
      /sources\.linear\.accept is off/,
    )
    await reopen({ projects: '[]' })
    await expect(approveIntake(client, { item: 'linear:req-1', by: 'you' })).rejects.toThrow(
      /sources\.linear\.projects no longer lists app/,
    )
    expect((await readTaskFile(home, 'app/linear-req-1'))?.parked).toBe(true)
  })

  it('refusing parks it, holds it, writes it down, and posts nothing', async () => {
    await take()
    await approveIntake(client, { item: 'linear:req-1', by: 'you' })
    const acted = await refuseIntake(client, {
      item: 'linear:req-1',
      why: 'not this week',
      by: 'you',
    })
    expect(acted.said).toContain('nothing was posted from here')
    expect((await readTaskFile(home, 'app/linear-req-1'))?.parked).toBe(true)
    const one = await row()
    expect(one.state).toBe('refused')
    expect(one.because).toBe('not this week')
    // The record, with the reason, and `by_hand` beside the four the rule
    // writes — and nothing in the journal about having said anything back.
    const refusals = await client.log.read({ types: ['intake_refused'] })
    expect(refusals.at(-1)?.detail.why).toBe('by_hand')
    expect(await client.log.read({ types: ['intake_replied'] })).toHaveLength(0)
  })

  it('leaves work already running when refusing, and says the default reason', async () => {
    await take()
    // The workbench's run list is the live harness's answer, not a journal
    // fold. Script that one door; the park, hold and journal writes below are
    // still the real workbench's.
    const doors = {
      home,
      config: client.config,
      log: client.log,
      parkTask: client.parkTask.bind(client),
      changeQueued: client.changeQueued.bind(client),
      holdQueued: client.holdQueued.bind(client),
      runs: () => [{ task: 'app/linear-req-1' }],
    } as unknown as IntakeDoors
    const acted = await refuseIntake(doors, { item: 'linear:req-1', by: 'you' })
    expect(acted.tasks).toEqual([])
    expect(acted.said).toContain('a person at this machine refused it')
    expect(acted.said).toContain('already working and was not stopped')
    expect((await readTaskFile(home, 'app/linear-req-1'))?.parked).toBe(true)
  })

  it('will not try one again that has not failed, and says which trouble it is', async () => {
    await take()
    await expect(retryIntake(client, { item: 'linear:req-1', by: 'you' })).rejects.toThrow(
      /nothing about req-1 has failed/,
    )
  })

  it('says a retry needs the window rather than pretending to ask the source', async () => {
    // A delivery that failed: the task name is taken by somebody else's work,
    // which is the collision `whoseAlready` refuses.
    await client.createTask({ project: 'app', slug: 'linear-req-1', intent: 'mine', by: 'you' })
    const taken = await take()
    expect(taken.outcome).toBe('held')
    const one = await row()
    expect(one.state).toBe('held')
    expect(whyNotAct(one, 'retry')).toBeNull()
    await expect(retryIntake(client, { item: 'linear:req-1', by: 'you' })).rejects.toThrow(
      /only an open window runs the watch/,
    )
  })

  it('tries one again through the one delivery door when something can ask the source', async () => {
    await client.createTask({ project: 'app', slug: 'linear-req-1', intent: 'mine', by: 'you' })
    await take()
    let asked = 0
    const acted = await retryIntake(client, {
      item: 'linear:req-1',
      by: 'you',
      again: async (one) => {
        asked++
        expect(one.externalId).toBe('req-1')
        return 'handed over again'
      },
    })
    expect(asked).toBe(1)
    expect(acted.said).toBe('handed over again')
  })

  it('a person’s retry gets past a giving-up, which the next look would not', async () => {
    // Tade stops on its own after three tries so a failing source is not
    // hammered every look. A person pressing retry has read why it failed, and
    // being refused because a counter is at three would strand the request
    // Tade was told not to lose.
    const where = {
      item: 'linear:req-1',
      source: 'linear',
      external_id: 'req-1',
      revision: '1',
      project: 'app',
      requester: 'kim',
      watch: 'intake.linear',
      schedule: 'intake-linear',
    }
    await client.log.append({ type: 'intake_received', detail: where })
    await client.log.append({
      type: 'intake_held',
      detail: { ...where, problem: 'the source would not answer', gave_up: true },
    })
    const given = await row()
    expect(given.state).toBe('failure')
    expect(whyNotAct(given, 'retry')).toBeNull()

    const one = candidate()
    const acted = await retryIntake(client, {
      item: 'linear:req-1',
      by: 'you',
      again: async () => {
        const taken = await client.watchFound(
          'intake-linear',
          { key: 'linear:req-1:1', title: 'linear req-1', intake: one },
          { agent: AGENT, again: true },
        )
        return taken.said ?? ''
      },
    })
    expect(acted.said).toContain('app/linear-req-1')
    expect((await readTaskFile(home, 'app/linear-req-1'))?.parked).toBe(true)
    // And the row is a proposal again: carrying it out resets what was failing.
    expect((await row()).state).toBe('proposed')
  })

  it('approve-and-start leaves work waiting on another task for the queue', async () => {
    await take()
    await updateTaskFile(taskFilePath(home, 'app/linear-req-1'), (file) => {
      file.start = { after: [{ task: 'app/base', why: 'base first' }], prompt: '', touches: [] }
    })
    const acted = await approveIntake(client, { item: 'linear:req-1', start: true, by: 'you' })
    expect(acted.said).not.toContain('starts now')
    expect(await client.log.read({ types: ['queue_changed'] })).toEqual([])
  })

  it('says what approving would start, and starts none of it', async () => {
    await take()
    const would = await intakeWouldRun(
      { home, config: client.config, events: (filter) => client.log.read(filter) },
      await row(),
    )
    expect(would.problems).toEqual([])
    expect(would.starts.map((one) => one.task)).toEqual(['app/linear-req-1'])
    expect(would.starts[0]?.parked).toBe(true)
    expect(would.grant.join(' ')).toContain('surfaces.intake.sources.linear')
    // It grants nothing, and the sentence saying so is on every answer.
    expect(would.grant.join(' ')).toContain('It grants nothing')
    // A plan window nobody could read is said, never drawn as room.
    expect(would.limits.join(' ')).toContain('cannot tell from here')
    const said = wouldRunSays(would).join('\n')
    expect(said).toContain('Nothing was started.')
    expect((await readTaskFile(home, 'app/linear-req-1'))?.parked).toBe(true)
  })

  it('says when a proposed task file has gone', async () => {
    await take()
    const one = await row()
    rmSync(join(home, 'projects', 'app', 'tasks', 'linear-req-1'), {
      recursive: true,
      force: true,
    })
    const would = await intakeWouldRun(
      { home, config: client.config, events: (filter) => client.log.read(filter) },
      one,
    )
    expect(would.starts).toEqual([])
    expect(would.problems).toContain(
      'app/linear-req-1 was made for it and its task file is not there now',
    )
  })

  it('warns about shared files and reads project, machine and plan limits', async () => {
    await take()
    await client.createTask({
      project: 'app',
      slug: 'other-work',
      intent: 'other work',
      by: 'you',
      start: { after: [], prompt: '', touches: ['src/shared.ts'] },
    })
    await updateTaskFile(taskFilePath(home, 'app/linear-req-1'), (file) => {
      file.done = 'manual'
      file.produces = 'report'
      file.start = {
        after: [{ task: 'app/base', why: 'base first' }],
        prompt: '',
        touches: ['src/shared.ts'],
      }
    })
    const config: Config = ConfigSchema.parse({
      budget: { usd_per_day: 10 },
      projects: { app: { root: repo.root, budget: { usd_per_day: 5 } } },
    })
    const deps = {
      home,
      config,
      events: (filter: Parameters<typeof client.log.read>[0]) => client.log.read(filter),
    }
    const one = await row()
    const would = await intakeWouldRun(deps, one, [])
    expect(would.warnings.join(' ')).toContain('both change src/shared.ts')
    expect(would.limits.join(' ')).toContain('app: inside its budget for today')
    expect(would.limits.join(' ')).toContain('This machine, every project together')
    expect(would.limits.join(' ')).toContain('every sign-in here is billed')
    const said = wouldRunSays(would).join('\n')
    expect(said).toContain('produces report')
    expect(said).toContain('after app/base — base first')
    expect(said).toContain('warning')
    const planned = await intakeWouldRun(deps, one, ['50% of the month left'])
    expect(planned.limits).toContain('Plan window: 50% of the month left')
  })

  it('says why nothing would start, in the same words the act refuses with', async () => {
    await reopen({ from: '[lee]' })
    await take()
    const one = await row()
    const would = await intakeWouldRun(
      { home, config: client.config, events: (filter) => client.log.read(filter) },
      one,
    )
    expect(would.problems).toEqual([whyNotAct(one, 'approve')])
    expect(wouldRunSays(would).join('\n')).toContain('Nothing would start')
  })

  it('finds a row by the source’s own id as well as by its item key', async () => {
    await take()
    const events = await client.log.read({})
    expect((await inboxItem({ home, events, item: 'req-1' }))?.item).toBe('linear:req-1')
    expect((await inboxItem({ home, events, item: 'linear:req-1' }))?.externalId).toBe('req-1')
    expect(await inboxItem({ home, events, item: 'nope' })).toBeNull()
  })
})
