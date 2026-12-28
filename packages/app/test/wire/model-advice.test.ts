import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  askedIn,
  ConfigSchema,
  loadConfig,
  THINKING_LEVELS,
  waitingItems,
  watchSchedule,
  writeSetting,
} from '@tade/core'
import type { SuggestedSetting } from '@tade/core/model-suggestions'
import { modelAdvisor } from '@tade/extension-models'
import { BETTER_MODEL } from '@tade/extension-models/advice'
import { ExtensionHost } from '@tade/extensions-core'
import { questionRev, type WebActing } from '@tade/web'
import { describe, expect, it, vi } from 'vitest'
import { initialState } from '../../src/model.ts'
import {
  settingsClick,
  settingsKey,
  settingsPanel,
  visibleItems,
  visibleSettings,
} from '../../src/panels/settings/state.ts'
import { ScheduleFold } from '../../src/schedule-fold.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Decisions } from '../../src/wire/decisions.ts'
import { answerModelAdvice, offerModelAdvice } from '../../src/wire/model-inbox.ts'
import { Schedules } from '../../src/wire/schedules.ts'
import { Settings } from '../../src/wire/settings.ts'
import { type PlainDoors, plainActing } from '../../src/wire/web-plain-acts.ts'
import { drawnAt, plainRows } from '../settings-panel.ts'
import { until, windowUnderTest } from './harness.ts'

const snapshot = JSON.parse(
  readFileSync(new URL('../../../extensions/models/test/openrouter.json', import.meta.url), 'utf8'),
)
const old = 'openrouter/openai/gpt-6.3-astra'
const better = 'openrouter/google/gemini-4-neon'
const path = 'workers.sizes.medium.model'

describe('model suggestions through the settings and Inbox doors', () => {
  const fixture = windowUnderTest()
  async function world() {
    const { home, client, repo } = fixture
    const file = join(home, 'config.yaml')
    writeSetting(file, path, old)
    const config = ConfigSchema.parse({
      projects: { app: { root: repo.root } },
      workers: { sizes: { medium: old } },
    })
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(snapshot))
    const extensions = await ExtensionHost.load({
      home,
      env: {},
      fetch,
      builtin: [modelAdvisor()],
      routing: config,
      config: { extensions: { models: { places: ['medium'] } }, projects: config.projects },
    })
    let state = { ...initialState(), panel: settingsPanel('models') } as ReturnType<
      typeof initialState
    >
    const wire = {
      opts: { config, client, home, extensions },
      get state() {
        return state
      },
      put: (next: typeof state) => {
        state = next
      },
      live: null,
      draw: () => {},
      now: Date.now,
    } as unknown as Wiring
    const noop = () => {}
    const nothing = async () => {}
    const settings = new Settings(wire, {
      loadAccounts: noop,
      refreshModels: nothing,
      lookAtWhatIsInstalled: noop,
      tellThinking: async () => null,
      moveThinker: noop,
      openSetup: () => false,
      silence: noop,
      ask: noop,
      accountAction: nothing,
      updateAction: nothing,
      testMicrophone: nothing,
      openFile: nothing,
      copy: async () => false,
      releases: () => false,
      modelLevels: () => ({ [old]: THINKING_LEVELS }),
      holdSleep: noop,
      setupChanged: noop,
      away: () => ({ follow: noop, carry: nothing }),
    })
    const look = () =>
      extensions.look(BETTER_MODEL, {
        project: 'app',
        input: {},
        since: null,
        turnedOn: new Date().toISOString(),
      })
    const current = async () => {
      const got = await loadConfig(file)
      return got.ok ? got.config.workers.sizes.medium?.model : null
    }
    const open = async () =>
      waitingItems({
        tasks: [],
        asked: askedIn(
          await client.events({
            types: ['question_asked', 'question_answered'],
          }),
        ),
        now: Date.now(),
      })
    const changed = () => client.events({ types: ['config_changed'] })
    const write = settings.write.bind(settings)
    return { fetch, wire, settings, look, current, open, changed, write }
  }

  it('applies a displayed suggestion with Settings.write, without making the button the person’s words', async () => {
    const w = await world()
    const panel = settingsPanel('models')
    expect(w.fetch).not.toHaveBeenCalled()
    const groups = await w.settings.advisedRows()
    const inputs = w.settings.inputs()
    const rows = visibleSettings(panel, inputs.settings)
    // Where the keys are on it: the page's items, which lead with its link to Accounts.
    const row = visibleItems(panel, inputs.settings).findIndex(
      (one) => one.kind === 'setting' && one.setting.path === path,
    )
    expect(groups.flatMap((one) => one.settings).find((one) => one.path === path)).toMatchObject({
      suggestions: {
        current: old,
        choices: [
          expect.objectContaining({ value: better, figures: '59 index · $0.71/task' }),
          expect.any(Object),
          expect.any(Object),
        ],
      },
    })
    const advised = rows.find((one) => one.path === path) as SuggestedSetting
    expect(advised.suggestions?.current).toBe(old)
    const drawn = drawnAt('models', {
      settings: [{ ...groups.find((one) => one.id === 'models')!, settings: [advised] }],
    })
    expect(plainRows(drawn).join('\n')).toContain('59 index · $0.71/task')
    expect(
      drawn.hits.some(
        (hit) => hit.target.kind === 'control' && hit.target.id === `suggest:${path}=${better}`,
      ),
    ).toBe(true)
    const viaKey = settingsKey({ ...panel, row }, '1', '1', inputs)
    const viaClick = settingsClick(panel, `suggest:${path}=${better}`, inputs)
    expect(viaKey.choice).toBe(viaClick.choice)
    await w.settings.submits().settings?.(panel, viaClick.choice)
    expect(await w.current()).toBe(better)
    await until('model setting journalled', async () => (await w.changed()).length === 1)
    const [line] = await w.changed()
    expect(line?.detail).toMatchObject({ path, was: old, now: better, by: 'window' })
    expect(line?.detail.said).toBeUndefined()
    await expect(
      w.settings.change({ path, value: old, said: 'switch the medium task model' }),
    ).rejects.toThrow(/Nothing they have said/)
  })

  it('offers one Inbox comparison even from concurrent schedules; Not now writes no model and does not repeat', async () => {
    const w = await world()
    const { found } = await w.look()
    const offered = await Promise.all([
      offerModelAdvice(w.wire, found),
      offerModelAdvice(w.wire, found),
    ])
    expect(offered).toEqual([1, 0])
    const [item] = await w.open()
    expect(item).toMatchObject({ owner: 'person', options: ['Switch via OpenRouter', 'Not now'] })
    expect(item?.says).toContain(`Medium tasks: ${old} (55 index, $1.94/task) → ${better}`)
    expect(await w.current()).toBe(old)
    await answerModelAdvice(w.wire, w.write, item?.asked ?? '', 1, 'you')
    expect(await w.open()).toEqual([])
    expect(await w.changed()).toEqual([])
    expect(await offerModelAdvice(w.wire, found)).toBe(0)
    expect(await w.current()).toBe(old)
  })

  it('routes the scheduled finding to the Inbox and answers it through the paired Settings act', async () => {
    const w = await world()
    const client = fixture.client
    expect(client.schedules()).toEqual([])
    const watch = w.wire.opts.extensions?.watches().find((one) => one.id === BETTER_MODEL)
    if (!watch) throw new Error('Model Advisor did not offer its watch')
    const schedule = watchSchedule(
      watch,
      { id: 'better-model', name: 'Better model', project: 'app', by: 'you' },
      Date.now(),
    )
    const told = vi.fn(async () => {})
    // The window's own fold of what a watch did, fed the journal when asked.
    const fold = new ScheduleFold()
    let read = 0
    const scheduling = {
      ...w.wire,
      live: {
        watchedOf: fold.watchedOf.bind(fold),
        quietLook: fold.quietLook.bind(fold),
        quietOf: fold.quietOf.bind(fold),
        refresh: async () => {
          for (const event of await client.events({ types: ['watch_checked', 'watch_found'] })) {
            if (event.seq <= read) continue
            read = event.seq
            fold.add(event)
          }
        },
      },
    } as unknown as Wiring
    const schedules = new Schedules(scheduling, {
      news: () => {},
      orchestrator: () => ({ started: true, tell: told, note: () => {} }),
      advanceQueue: () => {},
    })
    await client.setSchedule(schedule, 'you')
    expect(await schedules.lookWith({ ...schedule, paused: false })).toContain(
      '1 model comparison in your Inbox',
    )
    expect(await schedules.lookWith({ ...schedule, paused: false })).toContain('found nothing')
    expect(told).not.toHaveBeenCalled()
    expect(await w.current()).toBe(old)
    const events = await client.events({ types: ['question_asked', 'watch_found'] })
    const [question] = askedIn(events)
    expect(events.filter((one) => one.type === 'watch_found')).toHaveLength(1)
    expect(question).toBeDefined()
    const working = { ...w.wire, live: { queueFacts: () => ({ events }) } } as unknown as Wiring
    const acting = plainActing({ settings: w.settings, known: () => [] } as unknown as PlainDoors)
    const inbox = new Decisions(working, {
      acting: () => acting as WebActing,
      rows: () => [],
      revOf: () => null,
      decideProposal: async () => '',
      note: () => {},
      tell: told,
      steer: async () => {},
    })
    const answer = await inbox.answerAsked(
      { id: question!.id, was: questionRev(question!), picked: 0, words: '' },
      'device 1234',
    )
    expect(answer.said).toContain('Saved')
    expect(await w.current()).toBe(better)
    expect(await w.open()).toEqual([])
    await until('device’s setting write journalled', async () => (await w.changed()).length === 1)
    expect((await w.changed())[0]?.detail.by).toBe('device 1234')
  })

  it('refuses a switch after the slot’s reasoning effort changed while the offer was pending', async () => {
    const w = await world()
    await offerModelAdvice(w.wire, (await w.look()).found)
    const id = (await w.open())[0]?.asked ?? ''
    await w.write('workers.sizes.medium.thinking', 'max', 'window')
    await expect(answerModelAdvice(w.wire, w.write, id, 0, 'you')).rejects.toThrow(
      /no longer applies/,
    )
    expect(await w.current()).toBe(old)
    expect(await w.open()).toHaveLength(1)
  })

  it('accepts only an explicit option on an open offer, and logs a paired switch as the device’s', async () => {
    const w = await world()
    await offerModelAdvice(w.wire, (await w.look()).found)
    const id = (await w.open())[0]?.asked ?? ''
    await expect(answerModelAdvice(w.wire, w.write, id, null, 'you')).rejects.toThrow(
      /Choose Switch/,
    )
    await expect(answerModelAdvice(w.wire, w.write, id, 0, 'device 1234')).resolves.toContain(
      'Saved',
    )
    expect(await w.current()).toBe(better)
    expect(await w.open()).toEqual([])
    await expect(answerModelAdvice(w.wire, w.write, id, 0, 'you')).rejects.toThrow(
      /no longer waiting/,
    )
    await until('device’s model switch journalled', async () => (await w.changed()).length === 1)
    expect((await w.changed())[0]?.detail.by).toBe('device 1234')
  })
})
