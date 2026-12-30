import { ConfigSchema, checkProposal, undecidedProposals, watchSchedule } from '@tade/core'
import { ExtensionHost, type Finding } from '@tade/extensions-core'
import { readTaskFile, type Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import {
  type FakeTerminal,
  type Repo,
  SPAWNING_MS,
  screenOf,
  until,
  windowUnderTest,
} from './harness.ts'

// What a schedule or a watch would start, put to the orchestrator first:
// made parked, told now with what may already be on the same thing, and
// started only by a decision. A watch's whole round — two findings, each the
// other's relation, decided start, after and steer — is in `schedules.test.ts`
// with the rest of that watch; here is a schedule's run, what happens when
// there is nobody to decide, and the two kinds of parked work that were once
// left to a person: a check a watch proposes, which is the orchestrator's now,
// and work from outside this machine, which stays the person's to approve.

describe('the window, and what a schedule or a watch puts to the orchestrator', () => {
  let terminal: FakeTerminal
  let client: Workbench
  let repo: Repo
  let home: string
  const { start } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
    repo = wired.repo
    home = wired.home
  })

  it('puts a schedule’s run to the orchestrator, parked, and starts it on its decision', async () => {
    terminal.columns = 120
    terminal.rows = 60
    const told: string[] = []
    const window = await start({
      thinker: {
        ask: async () => 'ok',
        tell: async (text: string) => {
          told.push(text)
        },
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    const tools = window.queueTools()
    const soon = new Date(Date.now() + 1_500).toISOString()
    const answer = await tools.schedule({
      name: 'Release notes',
      project: 'app',
      said: 'draft the release notes in a moment',
      when: { at: soon },
      agent: 'Draft the release notes from what merged today.',
    })
    // Whether its agent starts is the orchestrator's to decide, unless it says otherwise.
    expect(answer).toMatch(
      /^Release notes \(release-notes\): once, .+, proposes an agent to the orchestrator\. Next: /,
    )
    await until('put to the orchestrator', () =>
      told.some((text) =>
        text.includes('It is time for "Release notes", a schedule you made in app to run once'),
      ),
    )
    const fired = await client.events({ types: ['schedule_fired'] })
    expect(fired).toHaveLength(1)
    expect(fired[0]?.detail).toMatchObject({ schedule: 'release-notes', proposed: true })
    const proposed = fired[0]?.task ?? ''
    expect((await readTaskFile(home, proposed))?.parked).toBe(true)
    const message = told.find((text) => text.includes('"Release notes"')) ?? ''
    expect(message).toContain(`- ${proposed}: Release notes`)
    expect(message).toContain('Nothing Tade can see is working on anything like it.')
    expect(client.runs()).toEqual([])
    await until('said where you would look', () =>
      screenOf(terminal.written).some((row) =>
        row.includes(`Release notes ran: ${proposed} waits for the orchestrator`),
      ),
    )
    // Decided, it starts — through the queue, like any queued work.
    await tools.decide({ task: proposed, decision: 'start', because: 'it is release day' })
    await until(
      'its agent started',
      () => client.runs().some((run) => run.task === proposed),
      SPAWNING_MS,
    )
    expect(
      (await client.events({ types: ['proposal_decided'] })).map((event) => event.detail),
    ).toEqual([
      {
        schedule: 'release-notes',
        decision: 'start',
        because: 'it is release day',
        by: 'orchestrator',
      },
    ])
    expect(undecidedProposals(await client.events({}))).toEqual([])
  })

  /** A watch whose findings start work, turned on in app by the person. */
  const raining = async (found: { key: string; title: string }[]) => {
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'weather',
          title: 'Weather',
          description: 'Whether it is raining.',
          watches: [
            {
              id: 'rain',
              title: 'Rain',
              means: 'Looks for rain, and starts an agent to bring the washing in.',
              every: '1h',
              check: async () => ({ found }),
              agent: (finding) => ({
                title: `bring in ${finding.key}`,
                prompt: `It is raining: ${finding.title}.`,
                context: 'The washing is on the line.',
              }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const schedule = watchSchedule(
      {
        id: 'weather.rain',
        title: 'Rain',
        every: '1h',
        offers: 'agent',
        standing: false,
        problem: null,
      },
      { id: 'rain', name: 'Rain', project: 'app', by: 'you' },
      Date.now(),
    )
    return { extensions, schedule }
  }

  it('keeps what a watch would start parked when no orchestrator is running, and says so', async () => {
    terminal.columns = 160
    const { extensions, schedule } = await raining([{ key: 'shed', title: 'rain over the shed' }])
    // No orchestrator at all: there is nobody to decide, and nothing may start instead.
    const window = await start({ extensions })
    await until('the first frame', () => terminal.written.includes('refunds'))
    await client.setSchedule(schedule, 'you')
    const tools = window.queueTools()
    expect(await tools.change({ schedule: 'rain', change: 'start' })).toBe(
      'Rain found 1 new: app/bring-in-shed waits parked for the orchestrator, which is not running yet.',
    )
    await until('said out loud', () =>
      screenOf(terminal.written).some((row) =>
        row.includes('no orchestrator is running to decide'),
      ),
    )
    expect((await readTaskFile(home, 'app/bring-in-shed'))?.parked).toBe(true)
    expect(client.runs()).toEqual([])
    // Not dropped: the journal still has it waiting, which is what the next
    // briefing reads, and the key is kept so it is never offered twice.
    expect(undecidedProposals(await client.events({})).map((one) => one.task)).toEqual([
      'app/bring-in-shed',
    ])
    expect(await tools.change({ schedule: 'rain', change: 'start' })).toBe(
      'Rain looked: nothing new.',
    )
  })

  it('says so when the orchestrator cannot be told, and starts work itself only where the schedule says it decides', async () => {
    terminal.columns = 160
    const found = [{ key: 'shed', title: 'rain over the shed' }]
    const { extensions, schedule } = await raining(found)
    const window = await start({
      extensions,
      thinker: {
        ask: async () => 'ok',
        tell: async () => {
          throw new Error('pi is gone')
        },
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    await client.setSchedule(schedule, 'you')
    const tools = window.queueTools()
    expect(await tools.change({ schedule: 'rain', change: 'start' })).toBe(
      'Rain found 1 new: app/bring-in-shed waits for the orchestrator to decide.',
    )
    await until('said out loud', () =>
      screenOf(terminal.written).some((row) => row.includes('could not be told (pi is gone)')),
    )
    expect((await readTaskFile(home, 'app/bring-in-shed'))?.parked).toBe(true)
    expect((await readTaskFile(home, 'app/bring-in-shed'))?.size).toBeUndefined()
    expect(client.runs()).toEqual([])

    // A schedule that decides itself starts what it finds the old way, as
    // soon as there is room — the person's choice, written on the schedule.
    if (schedule.does.kind !== 'watch') throw new Error('a watch')
    await client.setSchedule(
      { ...schedule, does: { ...schedule.does, decides: 'itself', size: 'small' } },
      'you',
    )
    found.push({ key: 'yard', title: 'rain over the yard' })
    expect(await tools.change({ schedule: 'rain', change: 'start' })).toBe(
      'Rain found 1 new: queued app/bring-in-yard.',
    )
    expect((await readTaskFile(home, 'app/bring-in-yard'))?.parked).toBeFalsy()
    expect((await readTaskFile(home, 'app/bring-in-yard'))?.size).toBe('small')
    expect((await client.events({ types: ['watch_found'] })).at(-1)?.detail).not.toHaveProperty(
      'proposed',
    )
  })

  /** A watch whose findings are about a task already here (`WatchAgent.resumes`): a comment on its review. */
  const commented = async (found: { key: string; title: string }[], resumes: string) => {
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'forge',
          title: 'Forge',
          description: 'Comments on reviews.',
          watches: [
            {
              id: 'comments',
              title: 'Comments',
              means: 'Hands a comment on a review back to the task that opened it.',
              every: '1h',
              check: async () => ({ found }),
              agent: (finding) => ({
                title: `answer ${finding.key}`,
                prompt: 'Somebody commented on the review you opened: answer it.',
                context: 'The retry has no backoff.',
                resumes,
              }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const schedule = watchSchedule(
      {
        id: 'forge.comments',
        title: 'Comments',
        every: '1h',
        offers: 'agent',
        standing: false,
        problem: null,
      },
      { id: 'comments', name: 'Comments', project: 'app', by: 'you' },
      Date.now(),
    )
    return { extensions, schedule }
  }

  it('hands a finding about a task already here to that task’s agent, and makes no new work', async () => {
    terminal.columns = 160
    const { extensions, schedule } = await commented(
      [{ key: 'c1', title: 'a reviewer wrote on #412' }],
      'app/refunds',
    )
    const window = await start({ extensions })
    await until('the first frame', () => terminal.written.includes('refunds'))
    await client.startAgent({ task: 'app/refunds' as never, cwd: repo.root, prompt: 'go' })
    await until(
      'its agent runs',
      () => client.runs().some((run) => run.task === 'app/refunds'),
      SPAWNING_MS,
    )
    await client.setSchedule(schedule, 'you')
    const said = await window.queueTools().change({ schedule: 'comments', change: 'start' })
    expect(said).toContain("app/refunds's agent is told: a reviewer wrote on #412")
    const found = await client.events({ types: ['watch_found'] })
    expect(found.map((one) => [one.task, one.detail.key])).toEqual([['app/refunds', 'c1']])
    // Its context file has what was found, and no task was made for it.
    const { readFile } = await import('node:fs/promises')
    const { taskContextPath } = await import('@tade/workbench')
    expect(await readFile(taskContextPath(home, 'app/refunds'), 'utf8')).toContain(
      'The retry has no backoff.',
    )
    expect(undecidedProposals(await client.events({}))).toEqual([])
    // Found once: the next look offers it to nobody.
    expect(await window.queueTools().change({ schedule: 'comments', change: 'start' })).toBe(
      'Comments looked: nothing new.',
    )
  })

  it('makes ordinary work of it where the task it names is not here', async () => {
    terminal.columns = 160
    const { extensions, schedule } = await commented(
      [{ key: 'c2', title: 'a reviewer wrote on #9' }],
      'app/gone',
    )
    const window = await start({ extensions })
    await until('the first frame', () => terminal.written.includes('refunds'))
    await client.setSchedule(schedule, 'you')
    expect(await window.queueTools().change({ schedule: 'comments', change: 'start' })).toBe(
      'Comments found 1 new: app/answer-c2 waits parked for the orchestrator, which is not running yet.',
    )
  })

  /** A watch shaped like jev.mistakes: its work is a check, always put to a decision. */
  const mistakes = async (found: Finding[]) => {
    const mistake = {
      project: 'app',
      name: 'test_missing',
      what: 'A change was made without a test that covers it.',
      seen: [{ task: 'app/refunds' }, { task: 'app/search' }],
      by: 'verdicts' as const,
    }
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'judge',
          title: 'Judge',
          description: 'Reads changes.',
          watches: [
            {
              id: 'mistakes',
              title: 'Mistakes made twice',
              means: 'Proposes a check for a mistake confirmed twice.',
              every: '1h',
              check: async () => ({ found }),
              // What jev.mistakes answers with (`WatchAgent.parked`).
              agent: () => ({ ...checkProposal(mistake), parked: true }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const schedule = watchSchedule(
      {
        id: 'judge.mistakes',
        title: 'Mistakes made twice',
        every: '1h',
        offers: 'agent',
        standing: true,
        problem: null,
      },
      { id: 'mistakes', name: 'Mistakes made twice', project: 'app', by: 'you' },
      Date.now(),
    )
    return { extensions, schedule }
  }

  const confirmed = {
    key: 'test_missing',
    title: 'test_missing was confirmed real about app/refunds, app/search: a check is proposed',
  }

  it('puts a check a watch proposes to the orchestrator, and starts it on its decision', async () => {
    terminal.columns = 160
    const told: string[] = []
    const { extensions, schedule } = await mistakes([confirmed])
    const window = await start({
      extensions,
      thinker: {
        ask: async () => 'ok',
        tell: async (text: string) => {
          told.push(text)
        },
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    await client.setSchedule(schedule, 'you')
    const tools = window.queueTools()
    const task = 'app/check-for-test-missing'
    // Not parked for somebody to pick up: put to the orchestrator, like any watch's work.
    expect(await tools.change({ schedule: 'mistakes', change: 'start' })).toBe(
      `Mistakes made twice found 1 new: ${task} waits for the orchestrator to decide.`,
    )
    await until('put to the orchestrator', () => told.some((text) => text.includes(task)))
    const message = told.find((text) => text.includes(task)) ?? ''
    expect(message).toContain(
      '"Mistakes made twice", a watch the person turned on in app (judge.mistakes), found something new',
    )
    expect(message).toContain(`- ${task}: ${confirmed.title} (key test_missing)`)
    expect(message).toContain('Nothing Tade can see is working on anything like it.')
    expect(message).toContain('Decide it with tade_proposal_decide')
    expect((await client.events({ types: ['watch_found'] })).at(-1)).toMatchObject({
      task,
      detail: { schedule: 'mistakes', key: 'test_missing', proposed: true },
    })
    expect((await readTaskFile(home, task))?.parked).toBe(true)
    expect(undecidedProposals(await client.events({})).map((one) => one.task)).toEqual([task])
    // The queue looks and leaves it: nothing but a decision starts it.
    expect(await tools.advance()).not.toContain(task)
    expect(client.runs()).toEqual([])

    await tools.decide({
      task,
      decision: 'start',
      because: 'nothing else is changing the commit hook or the tests',
    })
    await until(
      'its agent started',
      () => client.runs().some((run) => run.task === task),
      SPAWNING_MS,
    )
    expect(
      (await client.events({ types: ['proposal_decided'] })).map((event) => event.detail),
    ).toEqual([
      {
        schedule: 'mistakes',
        key: 'test_missing',
        decision: 'start',
        because: 'nothing else is changing the commit hook or the tests',
        by: 'orchestrator',
      },
    ])
    const parks = await client.events({ types: ['state_change'], task })
    expect(parks.map((one) => [one.detail.state, one.detail.by])).toEqual([
      ['parked', 'schedule:mistakes'],
      ['resumed', 'orchestrator'],
    ])
    expect(undecidedProposals(await client.events({}))).toEqual([])
  })

  it('puts a check to the orchestrator even where the schedule decides itself', async () => {
    terminal.columns = 160
    const { extensions, schedule } = await mistakes([confirmed])
    const window = await start({
      extensions,
      thinker: { ask: async () => 'ok', tell: async () => {} },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    if (schedule.does.kind !== 'watch') throw new Error('a watch')
    // The schedule may start what it finds by rule; a check is never one of those.
    await client.setSchedule({ ...schedule, does: { ...schedule.does, decides: 'itself' } }, 'you')
    const tools = window.queueTools()
    expect(await tools.change({ schedule: 'mistakes', change: 'start' })).toBe(
      'Mistakes made twice found 1 new: app/check-for-test-missing waits for the orchestrator to decide.',
    )
    expect((await readTaskFile(home, 'app/check-for-test-missing'))?.parked).toBe(true)
    expect(await tools.advance()).toEqual([])
    expect(client.runs()).toEqual([])
  })

  it('decides a check the orchestrator proposed itself, which has no schedule behind it', async () => {
    const window = await start({ thinker: { ask: async () => 'ok', tell: async () => {} } })
    await until('the first frame', () => terminal.written.includes('refunds'))
    // As `tade_propose_check` made one before it went: a task the
    // orchestrator made, parked, and marked as a proposal on its own line.
    const made = await client.createTask({
      project: 'app',
      slug: 'check-no-floating-promises',
      intent: 'Add a lint rule for floating promises.',
      by: 'orchestrator',
      start: { after: [], prompt: 'Add a lint rule for floating promises.', touches: [] },
      proposed: { title: 'check for no-floating-promises' },
    })
    await client.parkTask(made.id, true, { by: 'orchestrator' })
    expect(undecidedProposals(await client.events({}))).toMatchObject([
      { task: made.id, schedule: null, key: null, title: 'check for no-floating-promises' },
    ])
    const tools = window.queueTools()
    await tools.decide({
      task: made.id,
      decision: 'start',
      because: 'nothing else is on the lint config',
    })
    await until(
      'its agent started',
      () => client.runs().some((run) => run.task === made.id),
      SPAWNING_MS,
    )
    expect(
      (await client.events({ types: ['proposal_decided'] })).map((event) => event.detail),
    ).toEqual([
      { decision: 'start', because: 'nothing else is on the lint config', by: 'orchestrator' },
    ])
  })

  /**
   * A proposal of the orchestrator's own, parked for a decision — made parked, in one step: made
   * startable and parked a moment later, the window's queue started it in between now and then on
   * CI ("already settled: it has started" for both decisions), and the test read that as a race.
   */
  const parked = async (name: string): Promise<string> => {
    const made = await client.createTask({
      project: 'app',
      slug: `check-${name}`,
      intent: `Add a check for ${name}.`,
      by: 'orchestrator',
      start: { after: [], prompt: `Add a check for ${name}.`, touches: [] },
      proposed: { title: `check for ${name}` },
      parked: true,
    })
    return made.id
  }

  // 2 December, 15:08: one proposal was decided "leave" and, 439 ms later,
  // "steer" from another machine. Both read "not settled" before either had
  // been written down, and both were carried out.
  it('refuses a second decision that arrives while the first is being carried out, every time', async () => {
    const window = await start({ thinker: { ask: async () => 'ok', tell: async () => {} } })
    await until('the first frame', () => terminal.written.includes('refunds'))
    const tools = window.queueTools()
    const proposed: string[] = []
    for (const name of ['one', 'two', 'three']) {
      proposed.push(await parked(name))
    }
    for (const [at, task] of proposed.entries()) {
      const first = tools.decide({ task, decision: 'leave', because: 'not worth it' })
      // At once, a moment later, and part way through.
      if (at > 0) await new Promise((resolve) => setTimeout(resolve, at * 15))
      const second = tools.decide({ task, decision: 'start', because: 'worth it' })
      const came = await Promise.allSettled([first, second])
      expect(came.map((one) => one.status)).toEqual(['fulfilled', 'rejected'])
      expect(String((came[1] as PromiseRejectedResult).reason)).toMatch(/already settled/)
      // And once more, long after.
      await expect(tools.decide({ task, decision: 'start', because: 'worth it' })).rejects.toThrow(
        /already settled/,
      )
    }
    const decided = await client.events({ types: ['proposal_decided'] })
    expect(decided.map((event) => [event.task, event.detail.decision])).toEqual(
      proposed.map((task) => [task, 'leave']),
    )
    expect(client.runs()).toEqual([])
  })

  it('lets a second decision through where the first could not be carried out', async () => {
    const window = await start({ thinker: { ask: async () => 'ok', tell: async () => {} } })
    await until('the first frame', () => terminal.written.includes('refunds'))
    const tools = window.queueTools()
    const task = await parked('one')
    const came = await Promise.allSettled([
      tools.decide({
        task,
        decision: 'steer',
        on: 'app/nobody',
        message: 'take this',
        because: 'it is there already',
      }),
      tools.decide({ task, decision: 'leave', because: 'not worth it' }),
    ])
    expect(came.map((one) => one.status)).toEqual(['rejected', 'fulfilled'])
  })

  it('says on the removal that a decision of leave took the work away, and whose it was', async () => {
    // On 25 Dec parked leftovers went with no tool call beside them that said
    // so: a `task_removed` reading `forced` and nothing else.
    const window = await start({ thinker: { ask: async () => 'ok', tell: async () => {} } })
    await until('the first frame', () => terminal.written.includes('refunds'))
    const task = await parked('one')
    await window.queueTools().decide({ task, decision: 'leave', because: 'not worth it' })
    const [gone] = await client.events({ types: ['task_removed'], task })
    expect(gone?.detail).toMatchObject({ by: 'orchestrator', why: 'proposal decided leave' })
  })

  it('leaves work from outside this machine parked for the person, and never puts it to the orchestrator', async () => {
    const config = ConfigSchema.parse({
      projects: { app: { root: repo.root } },
      surfaces: {
        intake: {
          enabled: true,
          sources: { linear: { accept: true, projects: ['app'], from: ['kim'] } },
        },
      },
    })
    client.config = config
    const told: string[] = []
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'door',
          title: 'Door',
          description: 'Requests handed in.',
          watches: [
            {
              id: 'linear',
              title: 'Handed in',
              means: 'Takes requests handed in at the door.',
              every: '5m',
              check: async () => ({
                found: [
                  {
                    key: 'linear:req-1:1',
                    title: 'linear req-1',
                    intake: {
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
                    },
                  },
                ],
              }),
              agent: () => ({
                title: 'linear req-1',
                prompt: 'A request came in from linear (req-1).',
              }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const window = await start({
      extensions,
      config,
      thinker: {
        ask: async () => 'ok',
        tell: async (text: string) => {
          told.push(text)
        },
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    await client.setSchedule(
      watchSchedule(
        {
          id: 'door.linear',
          title: 'Handed in',
          every: '5m',
          offers: 'agent',
          standing: false,
          problem: null,
        },
        { id: 'door-linear', name: 'Handed in', project: 'app', by: 'you' },
        Date.now(),
      ),
      'you',
    )
    const tools = window.queueTools()
    const look = await tools.change({ schedule: 'door-linear', change: 'start' })
    const found = (await client.events({ types: ['watch_found'] })).at(-1)
    const task = found?.task ?? ''
    expect(task).not.toBe('')
    // The look says what the grant said, never that it queued work nothing may start.
    expect(look).toContain('parked for a person to approve')
    expect(look).not.toContain(`queued ${task}`)
    // The owner's grant decided it is a proposal for the person: parked, and not the orchestrator's.
    expect(found?.detail).not.toHaveProperty('proposed')
    expect((await readTaskFile(home, task))?.parked).toBe(true)
    expect(undecidedProposals(await client.events({}))).toEqual([])
    expect(told.some((text) => text.includes(task))).toBe(false)
    await expect(
      tools.decide({ task, decision: 'start', because: 'it looks fine' }),
    ).rejects.toThrow(/is not work put to you to decide/)
    expect(await tools.advance()).not.toContain(task)
    expect(client.runs()).toEqual([])
  })
})
