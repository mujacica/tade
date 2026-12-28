import type { TadeEvent } from '@tade/core'
import { ExtensionHost, type TadeExtension } from '@tade/extensions-core'
import type { Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { type FakeTerminal, type Repo, screenOf, until, windowUnderTest } from './harness.ts'

// The projects a watch can see, which are the projects there are — now, not
// when the extensions loaded.
//
// A watch names its project and looks it up at every look, so which projects
// exist has to be asked of the config each time. It was read once, when the
// extensions loaded, and the answer never changed while the window stayed up:
// three watches turned on in a project that had been open for an hour spent
// the afternoon saying `✗ could not look: there is no project called
// zahlenzauber (there is tade, tade-web)`, once every ten minutes.
//
// Its other half is the opposite case. A watch outlives the project it names —
// closing one pauses its schedules and opening it resumes them, never removes
// them — so a look at a closed project is a look at nothing. That is not a failed look, and not a
// quiet one either: it is skipped, unsaid, until the project is opened again.

/** What the watch did, for a test to read. */
interface Sky {
  /** The project each look was made about, in order. */
  looked: string[]
  found: { key: string; title: string }[]
  /** A quiet fact a look comes back with: nothing to look at, and not a failure. */
  said: string | null
}

function weather(sky: Sky): TadeExtension {
  return {
    name: 'weather',
    title: 'Weather',
    description: 'Whether it is raining.',
    watches: [
      {
        id: 'rain',
        title: 'Rain',
        means: 'Looks for rain over a project.',
        every: '10m',
        offers: 'ask',
        check: async (ctx) => {
          sky.looked.push(ctx.watching.name)
          return { found: [...sky.found], ...(sky.said ? { said: sky.said } : {}) }
        },
      },
    ],
  }
}

const TICK = 10 * 60_000 + 1_000

describe('the window, and the projects its watches look at', () => {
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

  /** A window with the weather extension loaded and one project, `app`, open. */
  async function watching(sky: Sky) {
    terminal.columns = 140
    terminal.rows = 50
    const clock = { at: Date.now() }
    const extensions = await ExtensionHost.load({
      builtin: [weather(sky)],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const window = await start({
      extensions,
      now: () => clock.at,
      thinker: { ask: async () => 'ok', tell: async () => {} },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    // How many times a watch looked, as the window counts it: a look that says
    // what the last one said is not a line in the journal (`quietLook`).
    const { wire } = window as unknown as { wire: Wiring }
    const lookedBy = (schedule: string) => wire.live?.watchedOf(schedule).looked ?? 0
    return { clock, window, lookedBy }
  }

  /** How many times a sentence starts a line on screen. */
  const times = (said: string) =>
    screenOf(terminal.written).filter((row) => row.includes(said)).length

  /** Every look written down, and what it said about itself. */
  const looks = async (): Promise<TadeEvent[]> => client.events({ types: ['watch_checked'] })

  /** A line the person themselves said, which is what closing a project needs. */
  const theySaid = (text: string) =>
    client.log.append({ type: 'said', task: null, detail: { text } })

  it('looks at a project opened after the watch was turned on, on its next look', async () => {
    const sky: Sky = { looked: [], found: [], said: null }
    const { clock, window } = await watching(sky)
    const opened = mkrepo()
    opened.commit('first')

    // Opened while the window is up, which is the whole of it: the extensions
    // loaded knowing about `app` and nothing else.
    expect(
      await window
        .configTools()
        .openProject({ path: opened.root, name: 'zahlenzauber', create: false }),
    ).toContain('Opened zahlenzauber')
    await window.queueTools().schedule({
      name: 'Rain',
      project: 'zahlenzauber',
      said: 'watch the rain there',
      watch: 'weather.rain',
      by: 'you',
    })

    clock.at += TICK
    await until('it looked at the new project', () => sky.looked.includes('zahlenzauber'))
    // And nothing went wrong: no red line, and no look written down as one.
    expect(times('could not look')).toBe(0)
    expect((await looks()).filter((event) => event.detail.problem)).toEqual([])
  })

  it('neither looks nor speaks for a project that is closed, and picks up where it was', async () => {
    const sky: Sky = { looked: [], found: [], said: 'nothing pushed yet' }
    const { clock, window, lookedBy } = await watching(sky)
    const opened = mkrepo()
    opened.commit('first')
    await window
      .configTools()
      .openProject({ path: opened.root, name: 'zahlenzauber', create: false })
    await window.queueTools().schedule({
      name: 'Rain',
      project: 'zahlenzauber',
      said: 'watch the rain there',
      watch: 'weather.rain',
      by: 'you',
    })
    // The same watch over a project that stays open: what paces the hour
    // below, so "nothing happened" is counted against looks that did.
    await window.queueTools().schedule({
      name: 'Drizzle',
      project: 'app',
      said: 'watch the rain here',
      watch: 'weather.rain',
      by: 'you',
    })
    const rain = client.schedules().find((one) => one.project === 'zahlenzauber')?.id ?? ''
    const drizzle = client.schedules().find((one) => one.project === 'app')?.id ?? ''
    const of = (project: string) => sky.looked.filter((name) => name === project).length
    const rainLines = async () =>
      (await client.events({ types: ['watch_checked', 'schedule_fired'] })).filter(
        (event) => event.detail.schedule === rain,
      ).length
    clock.at += TICK
    await until('it looked once', () => of('zahlenzauber') === 1)
    await until('and said so', () => times('Rain in zahlenzauber: nothing pushed yet') === 1)

    // Closed. Its watch stays where it is — closing a project is not
    // forgetting its work — and from here it is skipped rather than looked with.
    await theySaid('close zahlenzauber, we are done with it')
    expect(
      await window.configTools().closeProject({
        project: 'zahlenzauber',
        said: 'close zahlenzauber, we are done with it',
      }),
    ).toContain('Closed zahlenzauber')
    const before = await rainLines()

    // An hour of looks over `app`, and none over zahlenzauber: nothing fired,
    // nothing written, nothing asked of the extension, and nothing said — not
    // even once that it is closed, which is what somebody closing it just did.
    for (let n = 0; n < 4; n++) {
      const paced = of('app')
      clock.at += TICK
      await until('another look over app went by', () => of('app') > paced)
    }
    expect(await rainLines()).toBe(before)
    expect(lookedBy(rain)).toBe(1)
    expect(of('zahlenzauber')).toBe(1)
    expect(times('not open')).toBe(0)
    expect(times('could not look')).toBe(0)
    // Paused by closing, never removed, and opening it again resumes it.
    expect(client.schedules().find((one) => one.id === rain)?.paused).toBe(true)

    // Opened again: the same schedule looks, once, and finding what it found
    // before the close it says nothing new — the last look is the last real one.
    await window
      .configTools()
      .openProject({ path: opened.root, name: 'zahlenzauber', create: false })
    expect(client.schedules().find((one) => one.id === rain)?.paused).toBe(false)
    clock.at += TICK
    await until('looking again', () => of('zahlenzauber') === 2)
    await until('both looks counted', () => lookedBy(rain) === 2 && lookedBy(drizzle) === of('app'))
    const paced = of('app')
    clock.at += TICK
    await until('one more look over app', () => of('app') > paced)
    expect(times('Rain in zahlenzauber: nothing pushed yet')).toBe(1)
    expect(times('could not look')).toBe(0)
  })

  it('pauses a closed project’s schedules, and opening it again resumes them', async () => {
    const sky: Sky = { looked: [], found: [], said: null }
    const { clock, window } = await watching(sky)
    await window.queueTools().schedule({
      name: 'Drizzle',
      project: 'app',
      said: 'watch the rain here',
      watch: 'weather.rain',
      by: 'you',
    })
    const opened = mkrepo()
    opened.commit('first')
    await window.configTools().openProject({ path: opened.root, name: 'etenderi', create: false })
    const soon = () => new Date(clock.at + 60_000).toISOString()
    await window.queueTools().schedule({
      name: 'Recheck',
      project: 'etenderi',
      said: 'recheck the parent deletes in a minute',
      when: { at: soon() },
      agent: 'Recheck the parent deletes.',
    })
    await window.queueTools().schedule({
      name: 'Brief',
      project: 'etenderi',
      said: 'ask me in a minute',
      when: { at: soon() },
      ask: 'Anything in etenderi?',
    })
    // One somebody paused themselves, which opening must leave paused.
    await window.queueTools().schedule({
      name: 'Mine',
      project: 'etenderi',
      said: 'ask me in a minute, but not yet',
      when: { at: soon() },
      ask: 'Mine?',
    })
    await client.changeSchedule({ id: 'mine', change: 'pause', by: 'you' })
    const paused = () =>
      client
        .schedules()
        .filter((one) => one.paused)
        .map((one) => one.id)
        .sort()

    await theySaid('close etenderi, we are done with it')
    const closed = await window
      .configTools()
      .closeProject({ project: 'etenderi', said: 'close etenderi, we are done with it' })
    expect(closed).toContain('Its 2 schedules are paused, not removed')
    expect(paused()).toEqual(['brief', 'mine', 'recheck'])

    // Due while closed: nothing fires and nothing is said, red or otherwise.
    const fired = async () =>
      (await client.events({ types: ['schedule_fired'] }))
        .map((event) => event.detail.schedule)
        .filter((id) => id !== 'drizzle')
    for (let n = 0; n < 2; n++) {
      const paced = sky.looked.length
      clock.at += TICK
      await until('a look over app', () => sky.looked.length > paced)
    }
    expect(await fired()).toEqual([])
    expect(times('could not run')).toBe(0)
    expect(times('config.yaml')).toBe(0)

    // Opened again: the two closing paused are back on, and they run.
    const again = await window
      .configTools()
      .openProject({ path: opened.root, name: 'etenderi', create: false })
    expect(again).toContain('The 2 schedules closing it paused are back on')
    expect(paused()).toEqual(['mine'])
    clock.at += TICK
    await until('both ran', async () => (await fired()).length === 2)
    expect((await fired()).sort()).toEqual(['brief', 'recheck'])
  })

  it('says plainly that a schedule left running in a closed project started nothing', async () => {
    const sky: Sky = { looked: [], found: [], said: null }
    const { clock, window } = await watching(sky)
    await window.queueTools().schedule({
      name: 'Drizzle',
      project: 'app',
      said: 'watch the rain here',
      watch: 'weather.rain',
      by: 'you',
    })
    const opened = mkrepo()
    opened.commit('first')
    await window.configTools().openProject({ path: opened.root, name: 'etenderi', create: false })
    await window.queueTools().schedule({
      name: 'Recheck',
      project: 'etenderi',
      said: 'recheck the parent deletes in a minute',
      when: { at: new Date(clock.at + 60_000).toISOString() },
      agent: 'Recheck the parent deletes.',
    })
    await theySaid('close etenderi')
    await window.configTools().closeProject({ project: 'etenderi', said: 'close etenderi' })
    // As a project closed before closing paused anything left it: still on.
    await client.changeSchedule({ id: 'recheck', change: 'resume', by: 'you' })

    clock.at += TICK
    await until(
      'it said so, plainly',
      () => times('Recheck: etenderi is not open, so nothing was started') === 1,
    )
    expect(times('could not run')).toBe(0)
    expect(times('config.yaml')).toBe(0)
    const fired = await client.events({ types: ['schedule_fired'] })
    expect(fired.filter((event) => event.detail.schedule === 'recheck')).toEqual([])
    // And paused as closing would have, so it is said once and comes back on opening.
    await until(
      'paused',
      () => client.schedules().find((one) => one.id === 'recheck')?.paused === true,
    )
    for (let n = 0; n < 2; n++) {
      const paced = sky.looked.length
      clock.at += TICK
      await until('a look over app', () => sky.looked.length > paced)
    }
    expect(times('etenderi is not open, so nothing was started')).toBe(1)
    await window.configTools().openProject({ path: opened.root, name: 'etenderi', create: false })
    expect(client.schedules().find((one) => one.id === 'recheck')?.paused).toBe(false)
  })

  it('says a project with nothing to check has nothing to check, and draws no red line', async () => {
    const sky: Sky = {
      looked: [],
      found: [],
      said: 'app has no remote: there is nothing to push to',
    }
    const { clock, window, lookedBy } = await watching(sky)
    await window.queueTools().schedule({
      name: 'Rain',
      project: 'app',
      said: 'watch the rain here',
      watch: 'weather.rain',
      by: 'you',
    })
    clock.at += TICK
    await until(
      'it said so, in Tade’s own voice',
      () => times('Rain in app: app has no remote') === 1,
    )
    // A project with no forge and no CI is a fact about that project, not a
    // failure to look at one: written down as a look that said something,
    // never as a look that could not happen.
    const written = await looks()
    expect(written.map((event) => event.detail.said)).toContain(
      'app has no remote: there is nothing to push to',
    )
    expect(written.filter((event) => event.detail.problem)).toEqual([])
    expect(times('could not look')).toBe(0)
    expect(screenOf(terminal.written).some((row) => /! Rain/.test(row))).toBe(false)

    // And it stays said once for as long as it stays true, on screen and in
    // the journal.
    await until('the first look counted', () => lookedBy('rain') === 1)
    for (let n = 2; n <= 4; n++) {
      clock.at += TICK
      await until(`look ${n} went by`, () => lookedBy('rain') === n)
    }
    expect(await looks()).toHaveLength(1)
    expect(times('Rain in app: app has no remote')).toBe(1)
  })
})
