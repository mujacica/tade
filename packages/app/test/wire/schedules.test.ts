import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CAPPED_KEY,
  ConfigSchema,
  PAUSED_BY_CAP,
  SEER_IS_SENTRYS,
  taskDir,
  watchedFrom,
  watchSchedule,
} from '@tade/core'
import { ExtensionHost } from '@tade/extensions-core'
import { readTaskFile, type Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import { RAIL } from '../../src/layout.ts'
import { DECISIONS_ACTIONS, waitingAnswers } from '../../src/view/decisions.ts'
import type { Wiring } from '../../src/wire/context.ts'
import type { Decisions } from '../../src/wire/decisions.ts'
import type { Schedules } from '../../src/wire/schedules.ts'
import {
  type FakeTerminal,
  type Repo,
  SPAWNING_MS,
  screenOf,
  until,
  windowUnderTest,
} from './harness.ts'

// A schedule that comes due, and a watch — which is a schedule that looks
// before it acts, whether it finds work to start or something to say.

describe('the window, and what it watches', () => {
  let terminal: FakeTerminal
  let client: Workbench
  let repo: Repo
  let home: string
  const { start, click, find, beats } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
    repo = wired.repo
    home = wired.home
  })

  it('runs a schedule when it comes due: its agent starts, or the orchestrator is asked', async () => {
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
    // One that decides itself, which is the old way: its agent starts as
    // soon as there is room. Left to the orchestrator: `proposals.test.ts`.
    const answer = await tools.schedule({
      name: 'Release notes',
      project: 'app',
      said: 'draft the release notes in a moment, without asking anybody',
      when: { at: soon },
      agent: 'Draft the release notes from what merged today.',
      decides: 'itself',
    })
    expect(answer).toMatch(/^Release notes \(release-notes\): once, .+, starts an agent\. Next: /)
    // An ask starts nothing, so there is nothing for anybody to decide.
    await expect(
      tools.schedule({
        name: 'Ping',
        project: 'app',
        said: 'ask me later',
        when: { at: soon },
        ask: 'Anything?',
        decides: 'itself',
      }),
    ).rejects.toThrow(/starts none/)
    await tools.schedule({
      name: 'Morning brief',
      project: 'app',
      said: 'in a moment, tell me what happened',
      when: { at: soon },
      ask: 'Say what the agents did, and what needs the person first.',
    })
    await until('both in the queue', () =>
      screenOf(terminal.written).some((row) => row.includes('Morning brief')),
    )

    await until(
      'its agent started',
      () => client.runs().some((run) => run.task.startsWith('app/release-notes-')),
      SPAWNING_MS,
    )
    await until('the orchestrator asked', () =>
      told.some((text) => text.includes('It is time for "Morning brief"')),
    )
    const fired = await client.events({ types: ['schedule_fired'] })
    expect(fired.map((event) => event.detail.schedule).sort()).toEqual([
      'morning-brief',
      'release-notes',
    ])
    // Once is once: nothing comes due again.
    await beats(3)
    expect(await client.events({ types: ['schedule_fired'] })).toHaveLength(2)
  })

  it('keeps where a schedule posts, says it, and asks the orchestrator to answer there', async () => {
    terminal.columns = 120
    terminal.rows = 40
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
    // A channel named as somebody names it: #general, read as `channel:general`.
    const answer = await tools.schedule({
      name: 'Notes here',
      project: 'app',
      said: 'in a moment, post notes in #general',
      when: { at: soon },
      ask: 'Write the notes.',
      posts: { place: '#general', thread: 'new' },
    })
    expect(answer).toContain('Each run posts a thread of its own in #general.')
    expect(client.schedules().find((one) => one.id === 'notes-here')?.posts).toEqual({
      place: 'channel:general',
      thread: 'new',
    })
    // A place that is none is refused, and nothing is kept.
    await expect(
      tools.schedule({
        name: 'Nowhere',
        project: 'app',
        said: 'post it nowhere',
        when: { at: soon },
        ask: 'x',
        posts: { place: '#no-such-channel' },
      }),
    ).rejects.toThrow(/no channel here/)
    expect(client.schedules().some((one) => one.id === 'nowhere')).toBe(false)
    await until('the orchestrator asked', () =>
      told.some((text) => text.includes('It is time for "Notes here"')),
    )
    const said = told.find((text) => text.includes('It is time for "Notes here"')) ?? ''
    expect(said).toMatch(/tade_thread post, thread run:notes-here:\d{4}-\d{2}-\d{2}T/)
    const [fired] = await client.events({ types: ['schedule_fired'] })
    expect(fired?.detail).toMatchObject({ home: 'channel:general' })
  })

  it('runs a schedule with no project: an ask posts in its channel, an agent is a thread agent there', async () => {
    terminal.columns = 120
    terminal.rows = 40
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
    // "Check my disk every morning": nobody's project, posting in #general.
    await tools.schedule({
      name: 'Disk check',
      project: 'here',
      said: 'check my disk every morning',
      when: { at: soon },
      ask: 'How much disk is free?',
      posts: { place: '#general', thread: 'new' },
    })
    await tools.schedule({
      name: 'Disk dig',
      project: 'here',
      said: 'and have an agent look at what is big',
      when: { at: soon },
      agent: 'Find what is taking the disk.',
    })
    await until('both asked', () =>
      ['Disk check', 'Disk dig'].every((name) =>
        told.some((text) => text.includes(`It is time for "${name}"`)),
      ),
    )
    const asked = told.find((text) => text.includes('It is time for "Disk check"')) ?? ''
    expect(asked).toMatch(/tade_thread post, thread run:disk-check:\d{4}-\d{2}-\d{2}T/)
    const dig = told.find((text) => text.includes('It is time for "Disk dig"')) ?? ''
    expect(dig).toMatch(
      /with no project\. Its run is the thread topic:[0-9a-f]{8}: start its agent/,
    )
    expect(dig).toContain('Find what is taking the disk.')
    const fired = await client.events({ types: ['schedule_fired'] })
    expect(fired.map((one) => one.detail.home)).toEqual(['channel:general', 'channel:general'])
    // Nothing was made in a project: no task, and no agent started unasked.
    expect(await client.events({ types: ['task_created'] })).toEqual([])
  })

  it('turns a watch on from the Extensions panel, puts what it finds to the orchestrator once, and says when it cannot look', async () => {
    // The side at the 30 columns a 120-column window gave it before the
    // default became 43 (`DEFAULTS.sidebarWidth`): what is read below is the
    // side itself, and its heading in the room a narrow side leaves.
    writeFileSync(join(home, 'window.json'), JSON.stringify({ focused: null, sidebarWidth: 30 }))
    terminal.columns = 120
    terminal.rows = 50
    let clock = Date.now()
    const found: { key: string; title: string }[] = []
    let radar: string | null = null
    /** A quiet fact a look comes back with: nothing to look at, and not a failure. */
    let quiet: string | null = null
    const told: string[] = []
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
              check: async () => {
                if (radar) throw new Error(radar)
                return { found, ...(quiet ? { said: quiet } : {}) }
              },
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
    const window = await start({
      extensions,
      now: () => clock,
      thinker: {
        ask: async () => 'ok',
        tell: async (text: string) => {
          told.push(text)
        },
      },
    })
    await until('the rail’s foot', () =>
      screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
    )
    const extensionsButton = find('[ ▦ ]')
    click(extensionsButton.col + 1, extensionsButton.row)
    await until('the watch offered', () =>
      screenOf(terminal.written).some((row) => row.includes('Turn on ]')),
    )
    const watch = find('Turn on ]')
    click(watch.col + 2, watch.row)
    await until('it is on, and says when it looks', () =>
      screenOf(terminal.written).some((row) =>
        row.includes('Rain is on in app: it looks every hour, first at'),
      ),
    )
    expect(screenOf(terminal.written).some((row) => row.includes('Show ]'))).toBe(true)
    expect(client.schedules()).toMatchObject([
      {
        id: 'rain',
        name: 'Rain',
        project: 'app',
        by: 'you',
        when: { every: '1h' },
        does: { kind: 'watch', watch: 'weather.rain', found: 'agent', most: 2 },
      },
    ])

    // Asked to look now, it says what it found, nothing included.
    const tools = window.queueTools()
    expect(await tools.change({ schedule: 'rain', change: 'start' })).toBe(
      'Rain looked: found nothing.',
    )

    // On its clock: the first two new things are made — parked, everything
    // their agents would be told kept — and put to the orchestrator to decide;
    // the third waits for the next look. Nothing starts.
    found.push(
      { key: 'shed', title: 'rain over the shed' },
      { key: 'yard', title: 'rain over the yard' },
      { key: 'roof', title: 'rain over the roof' },
    )
    clock += 3_600_000 + 1_000
    await until('the orchestrator told about the first two', () =>
      told.some((text) => text.includes('(weather.rain), found 2 new things to start work on')),
    )
    const first = told.find((text) => text.includes('found 2 new things')) ?? ''
    expect(first).toContain('"Rain", a watch the person turned on in app')
    expect(first).toContain('- app/bring-in-shed: rain over the shed (key shed)')
    // One look, two findings: each is the other's relation, and says it waits too.
    expect(first).toContain(
      '  - app/bring-in-yard, parked, waiting for your decision too: rain over the yard (found by the same watch)',
    )
    expect(first).toContain('1 more waits for its next look.')
    expect(first).toContain('tade_proposal_decide')
    expect(client.runs()).toEqual([])
    for (const task of ['app/bring-in-shed', 'app/bring-in-yard']) {
      expect((await readTaskFile(home, task))?.parked).toBe(true)
    }
    const file = readFileSync(join(taskDir(home, 'app/bring-in-shed'), 'task.yaml'), 'utf8')
    expect(file).toContain('by: schedule:rain')
    // The panel is over the conversation, which is where Tade says what a
    // watch found: close it, and there it is.
    terminal.press('\x1b')
    await until('said where you would look', () =>
      screenOf(terminal.written).some((row) =>
        row.includes('Rain found 3 new: app/bring-in-shed and app/bring-in-yard wait'),
      ),
    )

    // The orchestrator decides each, and each goes through the queue's own door.
    await expect(
      tools.decide({ task: 'app/bring-in-shed', decision: 'later', because: 'x' }),
    ).rejects.toThrow('later is not a decision: start, after, steer, leave')
    await expect(
      tools.decide({ task: 'app/bring-in-shed', decision: 'start', because: ' ' }),
    ).rejects.toThrow(/say why in a sentence/)
    await expect(
      tools.decide({ task: 'app/refunds', decision: 'start', because: 'why not' }),
    ).rejects.toThrow(/is not work put to you to decide/)
    await tools.decide({
      task: 'app/bring-in-shed',
      decision: 'start',
      because: 'nothing else is bringing it in',
    })
    await until(
      'its agent started',
      () => client.runs().some((run) => run.task === 'app/bring-in-shed'),
      SPAWNING_MS,
    )
    await expect(
      tools.decide({ task: 'app/bring-in-yard', decision: 'after', because: 'one at a time' }),
    ).rejects.toThrow(/after needs on/)
    expect(
      await tools.decide({
        task: 'app/bring-in-yard',
        decision: 'after',
        because: 'one person at the line at a time',
        on: 'app/bring-in-shed',
      }),
    ).toContain('app/bring-in-yard waits on app/bring-in-shed')
    expect((await readTaskFile(home, 'app/bring-in-yard'))?.parked).toBeFalsy()
    expect(client.runs().some((run) => run.task === 'app/bring-in-yard')).toBe(false)
    // Decided once is decided: asked again, it says so rather than deciding twice.
    await expect(
      tools.decide({ task: 'app/bring-in-shed', decision: 'leave', because: 'changed my mind' }),
    ).rejects.toThrow(/already settled/)

    // The one that waited is found by the next look, and what is already on
    // the same thing is named with where it stands.
    // It is what the last look left, not news: said as that, and written as nothing new.
    expect(await tools.change({ schedule: 'rain', change: 'start' })).toBe(
      'Rain took 1 of what it found before: app/bring-in-roof waits for the orchestrator to decide.',
    )
    const roofLook = (await client.events({ types: ['watch_checked'] })).at(-1)
    expect(roofLook?.detail).toMatchObject({ found: 3, fresh: [], left: 0 })
    await until('the orchestrator told about the roof', () =>
      told.some((text) => text.includes('- app/bring-in-roof: rain over the roof')),
    )
    const second = told.find((text) => text.includes('- app/bring-in-roof')) ?? ''
    expect(second).toMatch(
      / {2}- app\/bring-in-shed, [^:]+: rain over the shed \(found by the same watch\)/,
    )
    expect(second).toMatch(
      / {2}- app\/bring-in-yard, [^:]+: rain over the yard \(found by the same watch\)/,
    )
    // Handed to the agent already on it: told, with what this one would have read.
    await expect(
      tools.decide({
        task: 'app/bring-in-roof',
        decision: 'steer',
        because: 'one line',
        on: 'app/bring-in-yard',
        message: 'the roof too',
      }),
    ).rejects.toThrow(/no agent is running on app\/bring-in-yard/)
    expect(
      await tools.decide({
        task: 'app/bring-in-roof',
        decision: 'steer',
        because: 'it is the same washing line',
        on: 'app/bring-in-shed',
        message: 'Bring in what is on the roof as well.',
      }),
    ).toContain("app/bring-in-shed's agent is told, and app/bring-in-roof is dropped")
    expect(await readTaskFile(home, 'app/bring-in-roof')).toBeNull()
    const shedContext = readFileSync(join(taskDir(home, 'app/bring-in-shed'), 'context.md'), 'utf8')
    expect(shedContext).toContain('by schedule:rain')
    expect(shedContext).toContain('rain over the roof')
    // Every decision written down, with its reason in the decider's own words.
    const decided = await client.events({ types: ['proposal_decided'] })
    expect(
      decided.map((event) => [event.task, event.detail.decision, event.detail.on ?? null]),
    ).toEqual([
      ['app/bring-in-shed', 'start', null],
      ['app/bring-in-yard', 'after', 'app/bring-in-shed'],
      ['app/bring-in-roof', 'steer', 'app/bring-in-shed'],
    ])
    expect(decided[2]?.detail).toMatchObject({
      key: 'roof',
      because: 'it is the same washing line',
    })
    // Found again, none of it is new: a finding is offered once, whatever became of it.
    expect(await tools.change({ schedule: 'rain', change: 'start' })).toBe(
      'Rain looked: nothing new.',
    )
    expect(await tools.describe()).toContain('last looked')

    // A look that had nothing to look at may say so, and it is said on the same
    // terms: when it starts being true, not at every look while it stays true.
    // Never as trouble — nobody has to do anything about a branch nobody has
    // pushed except push it — which is the whole reason it is not a `problem`.
    found.length = 0
    quiet = 'nothing pushed yet'
    const quietly = () =>
      screenOf(terminal.written).filter((row) => row.includes('Rain in app: nothing pushed yet'))
        .length
    // The second says what the first said, so it is counted rather than
    // written (`quietLook`): waited for by the window's count of looks.
    const { wire } = window as unknown as { wire: Wiring }
    const lookedSoFar = () => wire.live?.watchedOf('rain').looked ?? 0
    clock += 3_600_000
    await until('said once', () => quietly() === 1)
    const before = lookedSoFar()
    clock += 3_600_000
    await until('looked again', () => lookedSoFar() === before + 1, 15_000)
    expect(
      (await client.events({ types: ['watch_checked'] })).filter((event) => event.detail.said),
    ).toHaveLength(1)
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(quietly()).toBe(1)
    quiet = null

    // What it could not look at is said when it starts going wrong, not at every look.
    radar = 'the radar is down'
    const wrong = () =>
      screenOf(terminal.written).filter((row) => row.includes('Rain could not look')).length
    clock += 3_600_000
    await until('said once', () => wrong() === 1)
    clock += 3_600_000
    await until(
      'looked again',
      async () =>
        (await client.events({ types: ['watch_checked'] })).filter((event) => event.detail.problem)
          .length === 2,
      15_000,
    )
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(wrong()).toBe(1)
    terminal.press('\x1b')
    await until('marked in the schedules', () =>
      screenOf(terminal.written).some((row) => /! Rain/.test(row)),
    )
    // The reason on its own row down the side, in words, with a `×` to say you
    // have read it. Down the side, and not the transcript line saying the same
    // thing: the whole point is a warning that stops being drawn.
    // Read the sidebar itself, not a fixed slice of the whole row: the Inbox
    // rail appears when work waits and moves the heading seven columns right.
    // Rows without a sidebar divider are the strip or transcript, not the side.
    const sideRow = (line: string) => {
      const from = /[│┃]/.test(line[RAIL.boxes] ?? '') ? RAIL.boxes + 1 : 0
      const edge = line.slice(from).search(/[│┃]/)
      return { from, text: edge < 0 ? '' : line.slice(from, from + edge) }
    }
    const side = () => screenOf(terminal.written).map((line) => sideRow(line).text)
    const said = () => side().findIndex((one) => one.includes('the radar is down'))
    await until('the reason down the side', () => said() >= 0)
    const at = said()
    const { from, text } = sideRow(screenOf(terminal.written)[at] ?? '')
    click(from + text.indexOf('×'), at)
    // Hushed, the reason goes and the mark does not: the watch still cannot
    // look, and the heading still counts it.
    await until('hushed', () => said() < 0)
    // Waited for, not read once: the frame that drops the reason need not be the
    // one that has drawn the heading again (red on CI's ubuntu shard 2 at 5887c5212).
    await until('still marked', () => side().some((one) => /! Rain/.test(one)))
    // And the heading still counts it, in the room a narrow side leaves for it.
    await until('still counted', () => side().some((one) => /AUTOMATIONS.*!1/.test(one)))
  })

  it('says once what a gate is missing, and not again in a later window', async () => {
    const gate = () =>
      ExtensionHost.load({
        builtin: [
          {
            name: 'looker',
            title: 'Looker',
            description: 'Looks at finished work.',
            ready: () => 'its browser is not installed',
            watches: [
              {
                id: 'finished',
                title: 'Finished work',
                means: 'Looks at finished work.',
                every: '1h',
                standing: true,
                gates: true,
                check: async () => ({ found: [] }),
                agent: () => ({ title: 'never', prompt: 'never' }),
              },
            ],
          },
        ],
        config: { extensions: {}, projects: { app: { root: repo.root } } },
        home,
      })
    await client.log.append({
      type: 'gate_missing',
      task: null,
      detail: { gate: 'looker', problem: 'something else' },
    })
    await start({ extensions: await gate(), thinker: { ask: async () => 'ok' } })
    await until('said in the conversation', () =>
      screenOf(terminal.written).some((row) => row.includes('Looker checks nothing yet')),
    )
    await beats(3)
    const lines = await client.events({ types: ['gate_missing'] })
    expect(lines.map((one) => one.detail.problem)).toEqual([
      'something else',
      'its browser is not installed',
    ])
    expect(client.schedules()).toEqual([])
  })

  it('writes a standing watch once, and never again over somebody removing it', async () => {
    let key: string | null = null
    const weather = (id: string, standing: boolean) => ({
      id,
      title: id === 'rain' ? 'Rain' : 'Frost',
      means: 'Looks at the sky.',
      every: '1h',
      standing,
      check: async () => ({ found: [] }),
      agent: () => ({ title: 'never', prompt: 'never' }),
    })
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'weather',
          title: 'Weather',
          description: 'Whether it is raining.',
          // With no key it is not ready, and nothing that stands is written.
          ready: () => (key ? null : 'it needs a key'),
          watches: [weather('rain', true), weather('frost', false)],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const window = await start({ extensions, thinker: { ask: async () => 'ok' } })
    await until('the first frame', () => terminal.written.includes('refunds'))
    // Not ready: no schedule at all, which is the whole of the degradation.
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(client.schedules()).toEqual([])

    key = 'k'
    await extensions.reconfigure({})
    await until(
      'the standing watch is on',
      () => client.schedules().some((one) => one.id === 'weather-rain-app'),
      15_000,
    )
    expect(client.schedules()).toMatchObject([
      {
        id: 'weather-rain-app',
        name: 'Rain',
        project: 'app',
        by: 'extension:weather',
        when: { every: '1h' },
        does: { kind: 'watch', watch: 'weather.rain', found: 'agent', most: 2 },
      },
    ])
    // Said where you would look, so a schedule nobody asked for can be found.
    await until('said in the conversation', () =>
      screenOf(terminal.written).some((row) => row.includes('Rain is on in app')),
    )
    // A watch that does not stand is not written, however long it is open.
    expect(
      client
        .schedules()
        .some((one) => one.does.kind === 'watch' && one.does.watch === 'weather.frost'),
    ).toBe(false)

    await window.queueTools().change({ schedule: 'weather-rain-app', change: 'remove' })
    expect(client.schedules()).toEqual([])
    // Removed is a decision, and it stays made: the file is append-only, so
    // the id it held is still a fact after the schedule itself is gone.
    await beats(3)
    expect(client.schedules()).toEqual([])
  })

  it('leaves a moved default in a closed project untouched until the project is open', async () => {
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
              means: 'Looks at the sky.',
              every: '2h',
              standing: false,
              check: async () => ({ found: [] }),
              agent: () => ({ title: 'never', prompt: 'never' }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const window = await start({ extensions, thinker: { ask: async () => 'ok' } })
    const { schedules, wire } = window as unknown as { schedules: Schedules; wire: Wiring }
    const noted: unknown[] = []
    wire.note = (err) => noted.push(err)
    // Written where `setSchedule` would, while `hello` was still open.
    const kept = (client as unknown as { kept: { set(one: unknown, by: string): unknown } }).kept
    kept.set(
      {
        id: 'weather-rain-hello',
        name: 'Rain',
        project: 'hello',
        said: '',
        when: { every: '1h' },
        does: { kind: 'watch', watch: 'weather.rain', input: {}, found: 'agent', most: 1 },
        missed: 'once',
        by: 'extension:weather',
        created: new Date().toISOString(),
      },
      'extension:weather',
    )
    const before = client.schedules()
    const followDefaults = (schedules as unknown as { followDefaults(): Promise<void> })
      .followDefaults

    await followDefaults.call(schedules)

    expect(noted).toEqual([])
    expect(client.schedules()).toEqual(before)

    // Closing kept the schedule, so opening the project lets the next pass
    // bring it to the watch's new default.
    const config = ConfigSchema.parse({
      projects: { app: { root: repo.root }, hello: { root: repo.root } },
    })
    wire.opts.config = config
    client.config = config
    await followDefaults.call(schedules)

    expect(noted).toEqual([])
    expect(client.schedules()).toMatchObject([
      { id: 'weather-rain-hello', project: 'hello', when: { every: '2h' } },
    ])
  })

  it('writes a remote-standing watch only in a project whose git remote exists', async () => {
    const connected = mkrepo({ remote: true, home })
    const local = mkrepo({ home })
    const projects = {
      connected: { root: connected.root },
      local: { root: local.root },
    }
    const config = ConfigSchema.parse({ projects })
    client.config = config
    const weather = (id: string, needsRemote: boolean) => ({
      id,
      title: id === 'rain' ? 'Rain' : 'Frost',
      means: 'Looks at the sky.',
      every: '1h',
      standing: true,
      needsRemote,
      check: async () => ({ found: [] }),
      agent: () => ({ title: 'never', prompt: 'never' }),
    })
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'weather',
          title: 'Weather',
          description: 'Whether it is raining.',
          watches: [weather('rain', true), weather('frost', false)],
        },
      ],
      config: { extensions: {}, projects },
      home,
    })
    await start({ extensions, config, cwd: connected.root, thinker: { ask: async () => 'ok' } })
    await until(
      'the standing watches the projects can look with are on',
      () =>
        client.schedules().some((one) => one.id === 'weather-rain-connected') &&
        client.schedules().some((one) => one.id === 'weather-frost-local'),
      15_000,
    )
    await beats(2)
    expect(
      client
        .schedules()
        .map((one) => one.id)
        .sort(),
    ).toEqual(['weather-frost-connected', 'weather-frost-local', 'weather-rain-connected'])
  })

  it('turns a watch on for the orchestrator: what it finds is told, and what cannot be kept is refused', async () => {
    const told: string[] = []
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
              means: 'Looks for rain.',
              every: '30m',
              input: {
                type: 'object',
                properties: { heavier: { type: 'number', description: 'in mm' } },
              },
              check: async () => ({
                found: [
                  {
                    key: 'shed',
                    title: 'rain over the shed',
                    links: [{ title: 'radar', url: 'https://radar.example/shed' }],
                  },
                  { key: 'yard', title: 'rain over the yard' },
                ],
              }),
              agent: () => ({ title: 'never', prompt: 'never' }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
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
    const tools = window.queueTools()
    await expect(
      tools.schedule({ name: 'Snow', project: 'app', said: '', watch: 'weather.snow' }),
    ).rejects.toThrow('there is no watch called weather.snow (there is weather.rain)')
    // Turning a watch on through this door is the same act as through the
    // watch tool, so it is held to the same words: a rule with an unguarded
    // door beside it is worse than no rule.
    await expect(
      tools.schedule({ name: 'Rain', project: 'app', said: '', watch: 'weather.rain' }),
    ).rejects.toThrow(/Nothing they have said names Rain/)
    await client.log.append({
      type: 'said',
      task: null,
      detail: { text: 'tell me when it rains — turn the rain watch on' },
    })
    await expect(
      tools.schedule({
        name: 'Rain',
        project: 'app',
        said: '',
        watch: 'weather.rain',
        input: { heavier: 'lots' },
      }),
    ).rejects.toThrow('heavier should be a number')
    await expect(
      tools.schedule({ name: 'Rain', project: 'app', said: '', watch: 'weather.rain', most: 0 }),
    ).rejects.toThrow('a whole number, 1 or more')
    await expect(
      tools.schedule({
        name: 'Rain',
        project: 'app',
        said: '',
        watch: 'weather.rain',
        ask: 'is it raining?',
      }),
    ).rejects.toThrow('with one of')

    expect(
      await tools.schedule({
        name: 'Rain',
        project: 'app',
        said: 'tell me when it rains',
        watch: 'weather.rain',
        input: { heavier: 2 },
        found: 'ask',
      }),
    ).toMatch(
      /^Rain \(rain\): every 30 minutes, looks with weather\.rain, and tells the orchestrator what it finds\. Next: /,
    )
    expect(await tools.change({ schedule: 'rain', change: 'start' })).toBe(
      'Rain found 2 new: the orchestrator is told.',
    )
    await until('the orchestrator told', () =>
      told.some((text) =>
        text.includes('"Rain", a watch you turned on in app (weather.rain), found 2 new things:'),
      ),
    )
    const message = told.find((text) => text.includes('"Rain", a watch')) ?? ''
    expect(message).toContain('- rain over the shed (https://radar.example/shed)')
    expect(message).toContain('start work only on what they ask for')
    expect(client.runs()).toEqual([])
    // Told once: found again, it is not new.
    expect(await tools.change({ schedule: 'rain', change: 'start' })).toBe(
      'Rain looked: nothing new.',
    )
  })

  it('posts what a quiet watch finds in its thread, tells the orchestrator nothing, and posts it once', async () => {
    // `mcp.poll` is one (THREADS.md §3.8): its findings raise a thread's count
    // and nothing else, unless its automation is made loud.
    const told: string[] = []
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'pager',
          title: 'Pager',
          description: 'Incidents.',
          watches: [
            {
              id: 'incidents',
              title: 'Incidents',
              means: 'Posts new incidents.',
              every: '15m',
              offers: 'ask',
              quiet: true,
              check: async () => ({ found: [{ key: 'P1', title: 'Disk full' }] }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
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
    const tools = window.queueTools()
    await client.log.append({
      type: 'said',
      task: null,
      detail: { text: 'tell me about new incidents' },
    })
    await tools.schedule({
      name: 'Incidents',
      project: 'app',
      said: 'tell me about new incidents',
      watch: 'pager.incidents',
    })
    expect(await tools.change({ schedule: 'incidents', change: 'start' })).toBe(
      'Incidents found 1 new: posted in its thread.',
    )
    const found = watchedFrom(await client.events(), 'incidents').findings
    expect(found.map((one) => [one.key, one.told])).toEqual([['P1', 'its thread']])
    // Found again, it is not new: the key is kept.
    expect(await tools.change({ schedule: 'incidents', change: 'start' })).toBe(
      'Incidents looked: nothing new.',
    )
    await beats(2)
    expect(told.filter((text) => text.includes('Incidents'))).toEqual([])
  })

  it('lets the orchestrator read the watches, and turn one only where they asked', async () => {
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
              check: async () => ({ found: [] }),
              agent: () => ({ title: 'never', prompt: 'never' }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const window = await start({ extensions, thinker: { ask: async () => 'ok' } })
    await until('the first frame', () => terminal.written.includes('refunds'))
    const watches = window.watchTools()
    const theySaid = (text: string) =>
      client.log.append({ type: 'said', task: null, detail: { text } })

    // Reading is ungated, and says what each one costs and where it stands.
    const listed = await watches.watches('')
    expect(listed).toContain('weather.rain')
    expect(listed).toContain('app: off')
    expect(listed).toContain(
      'proposes an agent on each thing it finds, and the orchestrator decides whether it starts',
    )
    expect(await watches.watches('nothing like this')).toContain('Nothing matches')

    // Nobody asked: refused, and the refusal says what to ask for.
    await expect(
      watches.change({ watch: 'weather.rain', project: 'app', on: true, said: '' }),
    ).rejects.toThrow(/asks for it/)
    await theySaid('how are the watches getting on?')
    await expect(
      watches.change({ watch: 'weather.rain', project: 'app', on: true, said: 'they want it on' }),
    ).rejects.toThrow(/Nothing they have said names Rain/)
    expect(client.schedules()).toEqual([])

    // A watch Tade does not have, and a project it does not have, are each
    // refused in their own words rather than written anyway.
    await expect(
      watches.change({ watch: 'weather.snow', project: 'app', on: true, said: 'watch for snow' }),
    ).rejects.toThrow(/no watch called weather.snow/)
    await expect(
      watches.change({ watch: 'weather.rain', project: 'nope', on: true, said: 'watch for rain' }),
    ).rejects.toThrow(/not a project/)

    // Off is the direction that needs the words most, so it takes them too.
    // Turned on by the person, as the button on the Extensions page does it.
    await client.setSchedule(
      watchSchedule(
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
      ),
      'you',
    )
    await expect(
      watches.change({ watch: 'weather.rain', project: 'app', on: false, said: 'off with it' }),
    ).rejects.toThrow(/Nothing they have said names Rain/)
    expect(client.schedules()).toMatchObject([{ id: 'rain', paused: false }])

    // Named, it goes off — paused rather than removed, so nothing it has
    // already found is forgotten and turning it back on starts no work twice.
    await theySaid('turn off the rain watch')
    expect(
      await watches.change({
        watch: 'weather.rain',
        project: 'app',
        on: false,
        said: 'turn off the rain watch',
      }),
    ).toContain('is off in app')
    expect(client.schedules()).toMatchObject([{ id: 'rain', paused: true }])
    expect(await watches.watches('rain')).toContain('app: off, paused')

    // And back on is the same schedule resumed, not a second one.
    expect(
      await watches.change({
        watch: 'weather.rain',
        project: 'app',
        on: true,
        said: 'turn the rain watch back on',
      }),
    ).toContain('Rain is back on in app')
    expect(client.schedules()).toMatchObject([{ id: 'rain', paused: false }])
  })

  it('looks once, not every beat, with a watch whose project is not open', async () => {
    // ipax, 24–26 Nov: `hello` closed there, and its outside watch was looked
    // at again at every beat — seven million looks written down, and a journal
    // too big to open. The quiet "nothing to watch" look is said once.
    let checked = 0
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
              means: 'Asks the radar, which is somewhere else.',
              every: '1h',
              about: 'repository' as const,
              check: async () => {
                checked++
                return { found: [] }
              },
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    await start({ extensions, thinker: { ask: async () => 'ok' } })
    await until('the first frame', () => terminal.written.includes('refunds'))
    // Made while `hello` was open, which it no longer is: a closed project
    // keeps its watches, so this is what the window holds — written where
    // `setSchedule` would, past the check that the project is open now.
    const kept = (client as unknown as { kept: { set(one: unknown, by: string): unknown } }).kept
    kept.set(
      {
        id: 'rain-hello',
        name: 'Rain',
        project: 'hello',
        said: '',
        when: { every: '1h' },
        does: { kind: 'watch', watch: 'weather.rain', input: {}, found: 'ask', most: 1 },
        missed: 'skip',
        by: 'you',
        created: new Date().toISOString(),
      },
      'you',
    )
    const looks = async () =>
      (await client.events({ types: ['watch_checked'] })).filter(
        (one) => one.detail.schedule === 'rain-hello',
      ).length
    await beats(12)
    expect(await looks()).toBeLessThanOrEqual(1)
    expect(checked).toBe(0)
  })

  it('writes where a watch’s next look starts once, and not again at every look it stays there', async () => {
    // 26 Nov: a watch over every branch has every branch's commit as its
    // cursor, which barely moves — and it was written again at every look,
    // 387 MB of a 765 MB journal and 15–20 MB a day.
    const started: (string | null)[] = []
    let cursor = 'every-branch'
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
              means: 'Asks the radar from where it last got to.',
              every: '1h',
              offers: 'ask',
              check: async (ctx) => {
                started.push(ctx.since)
                return { found: [], since: cursor }
              },
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const window = await start({ extensions, thinker: { ask: async () => 'ok' } })
    const { schedules, wire } = window as unknown as { schedules: Schedules; wire: Wiring }
    await schedules.turnWatch('weather.rain', 'app', true, 'you')
    const tools = window.queueTools()
    const look = async (n: number) => {
      await tools.change({ schedule: 'rain', change: 'start' })
      await until(`look ${n} folded`, () => wire.live?.watchedOf('rain').looked === n)
    }
    for (const n of [1, 2, 3]) await look(n)
    cursor = 'moved'
    for (const n of [4, 5]) await look(n)

    const lines = (await client.events({ types: ['watch_checked'] })).filter(
      (one) => one.detail.schedule === 'rain',
    )
    const said = lines.map(({ detail }) =>
      'since' in detail ? detail.since : detail.sinceSame === true ? 'stayed' : 'nothing',
    )
    // A look that stayed where the last one did and found nothing is not
    // written (`quietLook`): the line that moved carries the two before it,
    // and the last look is held until the window closes or the next line.
    expect(said).toEqual(['every-branch', 'moved'])
    expect(lines.map(({ detail }) => detail.quiet ?? 0)).toEqual([0, 2])
    expect(watchedFrom(lines, 'rain').looked).toBe(4)
    expect(wire.live?.watchedOf('rain').looked).toBe(5)
    // Every look still starts where the last one got to, as the window folds
    // it and as the whole journal says it.
    expect(started).toEqual([null, 'every-branch', 'every-branch', 'every-branch', 'moved'])
    expect(watchedFrom(lines, 'rain').since).toBe('moved')
    expect(wire.live?.watchedOf('rain').since).toBe('moved')
  })

  it('pauses a watch past its hourly cap: said in its thread and the Inbox, back on only by the person', async () => {
    // THREADS.md §8 row 2.2: twelve findings in a rolling hour unless the
    // schedule says; past it the watch pauses, never silently, and what it
    // found past that waits for the look after the person resumes it.
    const found = Array.from({ length: 5 }, (_, n) => ({ key: `e${n}`, title: `error ${n}` }))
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
              means: 'Tells every drop.',
              every: '1h',
              offers: 'ask',
              check: async () => ({ found }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const window = await start({ extensions, thinker: { ask: async () => 'ok' } })
    const { schedules, wire } = window as unknown as { schedules: Schedules; wire: Wiring }
    await schedules.turnWatch('weather.rain', 'app', true, 'you')
    // A cap of three, so a look of five goes past it.
    const one = client.schedules().find((each) => each.id === 'rain')
    if (one?.does.kind !== 'watch') throw new Error('no watch')
    await client.setSchedule({ ...one, does: { ...one.does, cap: 3 } }, 'you')
    const tools = window.queueTools()
    await tools.change({ schedule: 'rain', change: 'start' })
    await until(
      'paused by its cap',
      () => client.schedules().find((each) => each.id === 'rain')?.paused === true,
    )

    const told = (await client.events({ types: ['watch_found'] })).filter(
      (each) => each.detail.schedule === 'rain',
    )
    expect(told.map((each) => each.detail.key)).toEqual(['e0', 'e1', 'e2'])
    // Said in its thread: its project's default thread, where it tells.
    const [paused] = (await client.events({ types: ['schedule_changed'] })).filter(
      (each) => each.detail.change === 'pause',
    )
    expect(paused?.detail).toMatchObject({
      schedule: 'rain',
      by: PAUSED_BY_CAP,
      thread: 'general:app',
      home: 'project:app',
    })
    expect(String(paused?.detail.says)).toBe(
      'Rain is paused: 5 new at once, and the most it starts in an hour is 3. Nothing is lost: resume it and it carries on from where it stopped',
    )
    // And in the Inbox, as held for the person: a pause, never failed or stuck.
    const decisions = (window as unknown as { heart: { decisions: Decisions } }).heart.decisions
    await until('in the Inbox', () =>
      decisions.waiting().some((each) => each.key === `${CAPPED_KEY}rain`),
    )
    const item = decisions.waiting().find((each) => each.key === `${CAPPED_KEY}rain`)
    expect(item).toMatchObject({ kind: 'held', group: 'asks', owner: 'person' })
    expect(item && waitingAnswers(item)).toEqual(['Resume'])

    // The orchestrator cannot resume it on its own word.
    await expect(tools.change({ schedule: 'rain', change: 'resume' })).rejects.toThrow(
      "the person's word",
    )
    expect(client.schedules().find((each) => each.id === 'rain')?.paused).toBe(true)

    // The person's press resumes it, out of the Inbox, and the rest is told.
    await decisions.actions()[DECISIONS_ACTIONS.pick]?.(`0 ${CAPPED_KEY}rain`)
    await until(
      'resumed',
      () => client.schedules().find((each) => each.id === 'rain')?.paused === false,
    )
    expect(decisions.waiting().some((each) => each.key === `${CAPPED_KEY}rain`)).toBe(false)
    const resumedLine = async () =>
      (await client.events({ types: ['schedule_changed'] })).find(
        (each) => each.detail.change === 'resume',
      )
    await until('the resume written', async () => (await resumedLine()) !== undefined)
    const resumed = await resumedLine()
    expect(resumed?.detail).toMatchObject({ by: 'you', thread: 'general:app' })
    await tools.change({ schedule: 'rain', change: 'start' })
    await until(
      'the rest told',
      async () =>
        (await client.events({ types: ['watch_found'] })).filter(
          (each) => each.detail.schedule === 'rain',
        ).length === 5,
    )
    expect(wire.live?.watchedOf('rain').seen.size).toBe(5)
    expect(client.schedules().find((each) => each.id === 'rain')?.paused).toBe(false)
  })

  it('never pauses on a backlog it found before: only what arrived counts to its cap', async () => {
    // 28 Dec: a Sentry watch paused on 21 issues at once (right), was resumed,
    // and paused again at every look after on the 19 it had left (wrong).
    const found = Array.from({ length: 5 }, (_, n) => ({ key: `e${n}`, title: `error ${n}` }))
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
              means: 'Tells every drop.',
              every: '1h',
              offers: 'ask',
              check: async () => ({ found }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const window = await start({ extensions, thinker: { ask: async () => 'ok' } })
    const { schedules } = window as unknown as { schedules: Schedules }
    await schedules.turnWatch('weather.rain', 'app', true, 'you')
    const one = client.schedules().find((each) => each.id === 'rain')
    if (one?.does.kind !== 'watch') throw new Error('no watch')
    await client.setSchedule({ ...one, does: { ...one.does, cap: 2 } }, 'you')
    const tools = window.queueTools()
    const paused = () => client.schedules().find((each) => each.id === 'rain')?.paused === true
    // Five at once past a cap of two: a flood, so it pauses.
    await tools.change({ schedule: 'rain', change: 'start' })
    await until('paused by its cap', paused)
    await client.changeSchedule({ id: 'rain', change: 'resume', by: 'you' })
    // Resumed, it works through the three it left, two an hour, and never pauses on them.
    expect(await tools.change({ schedule: 'rain', change: 'start' })).toBe(
      'Rain took 2 of what it found before: the orchestrator is told; 1 more waits for its next look.',
    )
    expect(paused()).toBe(false)
    const looks = (await client.events({ types: ['watch_checked'] })).filter(
      (each) => each.detail.schedule === 'rain',
    )
    expect(looks.map((each) => each.detail.fresh)).toEqual([['e0', 'e1', 'e2', 'e3', 'e4'], []])
  })

  it('looks with no watch Tade no longer has, keeps its schedule, and says so once a window', async () => {
    // `sentry.seer` went with Seer (`goneWatch`). A schedule written for it
    // before is the person's to remove: never looked with, by a beat or a
    // doorbell, and said once rather than failing every look for ever.
    const window = await start({ thinker: { ask: async () => 'ok' } })
    const { schedules } = window as unknown as { schedules: Schedules }
    const deps = (schedules as unknown as { deps: { news(said: string): void } }).deps
    const told: string[] = []
    const news = deps.news
    deps.news = (said) => {
      told.push(said)
      news(said)
    }
    await until('the first frame', () => terminal.written.includes('refunds'))
    // Written where `setSchedule` would, as it was while Tade still had it.
    const kept = (client as unknown as { kept: { set(one: unknown, by: string): unknown } }).kept
    kept.set(
      {
        id: 'seer-app',
        name: 'Seer',
        project: 'app',
        said: '',
        when: { every: '1h' },
        does: { kind: 'watch', watch: 'sentry.seer', input: {}, found: 'ask', most: 1 },
        missed: 'skip',
        by: 'you',
        created: new Date().toISOString(),
      },
      'you',
    )
    const gone = () => told.filter((said) => said.startsWith('Seer no longer'))
    await until('said', () => gone().length > 0, SPAWNING_MS)
    schedules.wake('seer-app', '1170820242')
    await beats(12)

    expect(gone()).toEqual([
      `Seer no longer looks in app: ${SEER_IS_SENTRYS} — remove it in the queue.`,
    ])
    const looks = (await client.events({ types: ['watch_checked'] })).filter(
      (one) => one.detail.schedule === 'seer-app',
    )
    expect(looks).toEqual([])
    expect(client.schedules().map((one) => one.id)).toContain('seer-app')
  })
})
