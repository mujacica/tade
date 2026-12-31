import { ConfigSchema, TADE } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { ownOf, seenBy, sharedFrom } from '../../src/faces.ts'
import { type AppState, initialState, withProjects, withTasks } from '../../src/model.ts'
import { PLAIN } from '../../src/skin.ts'
import { talkingWith, talkOf } from '../../src/talks.ts'
import { tadeDid } from '../../src/transcript.ts'
import { NO_POINTER } from '../../src/ui.ts'
import { bottomTabs } from '../../src/view/foot.ts'
import { talkedTo } from '../../src/view/line.ts'
import type { Thinker, Wiring } from '../../src/wire/context.ts'
import type { OrchestratorDeps } from '../../src/wire/orchestrator.ts'
import { Orchestrators, teamItems } from '../../src/wire/orchestrators.ts'
import { wireAbout } from '../../src/wire/talk-wire.ts'

// Several orchestrators in one window: whose a line on screen is, what each is told, and that
// what is typed at one stays at it. Every company, project and marker word is made up.

function config(per_company = true) {
  return ConfigSchema.parse({
    orchestrator: { per_company },
    groups: {
      northwind: {
        title: 'Northwind',
        company: true,
        orchestrator: { account: 'nw-thinks' },
      },
      bluefin: { title: 'Bluefin', company: true },
    },
    accounts: { 'nw-thinks': { harness: 'durable', company: 'northwind' } },
    projects: {
      ledger: { root: '/made-up/ledger', group: 'northwind' },
      tides: { root: '/made-up/tides', group: 'bluefin' },
      notebook: { root: '/made-up/notebook' },
    },
  })
}

function several(per_company = true) {
  let state: AppState = initialState()
  const now = 1_000
  const wire = {
    opts: { config: config(per_company), client: { orchestratorSignIn: () => undefined } },
    openedAt: 0,
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    now: () => now,
    draw: () => {},
    note: () => {},
  } as unknown as Wiring
  const told: Record<string, string[]> = {}
  const remembered: Array<{ said: string; whose: unknown }> = []
  const needed: string[] = []
  const thinker = (id: string): Thinker => {
    const heard: string[] = []
    told[id] = heard
    const hear = async (text: string) => {
      heard.push(text)
    }
    return {
      ask: async (text) => {
        heard.push(text)
        return ''
      },
      tell: hear,
      busy: () => false,
      onEvent: () => () => {},
    }
  }
  const all: Orchestrators = new Orchestrators(
    wire,
    (id) =>
      ({
        anchored: (next: AppState) => next,
        said: {
          ready: () => true,
          awaiting: () => null,
          handle: async (said: string) => all.spokenTo().ask(said),
        },
        remember: (said: string) => remembered.push({ said, whose: all.whose(id) }),
        credentialProblem: () => null,
        useConfig: () => {},
        ...(id === TADE
          ? {}
          : {
              need: async () => {
                needed.push(id)
                all.of(id).attach(thinker(id))
              },
            }),
      }) as unknown as OrchestratorDeps,
    (one) => one,
  )
  all.of(TADE).attach(thinker(TADE))
  return {
    all,
    wire,
    told,
    needed,
    remembered,
    state: () => state,
    set: (next: Partial<AppState>) => wire.put({ ...state, ...next }),
  }
}

describe('what each orchestrator is told', () => {
  it('goes to whoever’s the project is, and starts a company’s only then', async () => {
    const one = several()
    expect(one.needed).toEqual([])
    await one.all.about('ledger/fix').tell('quokka: ledger/fix finished')
    await one.all.about('notebook').tell('pangolin: notebook is behind')
    await one.all.about().tell('the disk is low')
    expect(one.needed).toEqual(['northwind'])
    expect(one.told.northwind?.join()).toContain('quokka')
    expect(one.told[TADE]?.join()).toContain('pangolin')
    expect(one.told[TADE]?.join()).not.toContain('quokka')
    // Nobody is told of a company that has no account to run its own on: it is kept there.
    expect(one.all.about('tides').started).toBe(false)
  })

  it('never puts what names a company in Tade’s conversation, and says so on screen', async () => {
    const one = several()
    await one.all.about().tell('axolotl: tides/fix went wrong')
    one.all.of(TADE).note('ledger/fix is done')
    await one.all.about().tell('the disk is low')
    const heard = one.told[TADE]?.join() ?? ''
    expect(heard).toContain('the disk is low')
    expect(heard).not.toContain('axolotl')
    expect(heard).not.toContain('ledger')
    expect(JSON.stringify(one.state().transcript.entries)).toContain('not told to the orchestrator')
  })

  it('is everything, to the one there is, where there is one for every project', async () => {
    const one = several(false)
    await one.all.about('ledger/fix').tell('ledger/fix finished')
    await one.all.about('tides').tell('tides is behind')
    expect(one.told[TADE]).toHaveLength(2)
    expect(one.needed).toEqual([])
    expect(one.all.shown()).toEqual([])
    expect(one.all.facts().orchestrators).toBeUndefined()
  })
})

describe('what is said', () => {
  it('goes to the one in front, and is written down as said to it', async () => {
    const one = several()
    one.all.show('northwind')
    one.all.front().say('what is late?')
    await expect.poll(() => one.told.northwind?.length).toBe(1)
    expect(one.told[TADE]).toEqual([])
    expect(one.remembered).toEqual([{ said: 'what is late?', whose: { with: 'northwind' } }])
    const said = JSON.stringify(talkOf(one.state(), 'northwind').transcript.entries)
    expect(said).toContain('what is late?')
    expect(JSON.stringify(talkOf(one.state(), TADE).transcript.entries)).not.toContain('late')
  })

  it('from a device says why there, where that one cannot start', async () => {
    const one = several()
    const bluefin = one.all.of('bluefin') as unknown as { deps: { need(): Promise<void> } }
    bluefin.deps.need = () => Promise.reject(new Error('Bluefin has no account to run on yet.'))
    await one.all.talkWith('bluefin')?.talk.askRemote('hello?', { how: 'local' })
    const said = JSON.stringify(talkOf(one.state(), 'bluefin').transcript.entries)
    expect(said).toContain('Bluefin has no account to run on yet. Nothing was sent.')
    expect(JSON.stringify(one.state().transcript.entries)).not.toContain('Bluefin')
  })

  it('stays on the line it was typed on, open or not', () => {
    const one = several()
    one.set({ dictation: 'half a sentence for Tade' })
    one.all.show('northwind')
    expect(one.state().dictation).toBe('')
    one.set({ dictation: 'and one for Northwind' })
    one.all.show(TADE)
    expect(one.state().dictation).toBe('half a sentence for Tade')
    one.set({ dictation: null, orchestratorDraft: 'closed now' })
    one.all.show('northwind')
    expect(one.state().dictation).toBeNull()
    expect(one.state().orchestratorDraft).toBe('and one for Northwind')
  })

  it('is on screen where whoever’s it is, without moving what is in front', () => {
    const one = several()
    one.set({ transcriptScroll: 5, dictation: 'typing' })
    const wire = wireAbout(one.wire, 'ledger/fix')
    wire.put({ ...wire.state, transcript: tadeDid(wire.state.transcript, 'started ledger/fix', 1) })
    expect(one.state()).toMatchObject({ talking: TADE, transcriptScroll: 5, dictation: 'typing' })
    expect(JSON.stringify(one.state().transcript.entries)).not.toContain('ledger')
    expect(JSON.stringify(talkOf(one.state(), 'northwind').transcript.entries)).toContain('ledger')
  })
})

describe('the ones there are, on screen', () => {
  const answered = (one: ReturnType<typeof several>, id: string, at: number) => {
    const wire = wireAbout(one.wire, id === 'northwind' ? 'ledger' : null)
    const { transcript } = wire.state
    wire.put({
      ...wire.state,
      transcript: {
        ...transcript,
        entries: [
          ...transcript.entries,
          { kind: 'said', text: 'done', streaming: false, by: 'orchestrator', at },
        ],
      },
    })
  }

  it('are tabs by name, Tade first, marked where something new was said', () => {
    const one = several()
    answered(one, 'northwind', 500)
    const shown = one.all.shown()
    expect(shown.map(({ name, on, fresh }) => [name, on, fresh])).toEqual([
      ['Tade', true, false],
      ['Northwind', false, true],
      ['Bluefin', false, false],
    ])
    const row = bottomTabs(one.state(), 120, PLAIN, NO_POINTER, [], null, 0, undefined, shown)
    expect(row.text).toMatch(/Tade.*Northwind •.*Bluefin/)
    expect(row.hits.map((hit) => hit.target)).toContainEqual({
      kind: 'action',
      name: 'talk-with:northwind',
    })
    // Choosing one moves no project, says who the line goes to, and it is not new any more.
    one.set({ project: 'notebook' })
    one.all.actions()['talk-with:']?.('northwind')
    expect(one.state()).toMatchObject({ talking: 'northwind', project: 'notebook' })
    expect(talkedTo({ orchestrators: one.all.shown() })).toBe('Northwind')
    one.all.show(TADE)
    expect(one.all.shown().map((each) => each.fresh)).toEqual([false, false, false])
  })

  it('each say who works for them beside their tab, and an agent chosen there opens its own menu', async () => {
    const one = several()
    one.set(
      withTasks(withProjects(one.state(), ['ledger', 'tides', 'notebook']), [
        { task: 'ledger/refunds', state: 'working', lane: 'ledger/refunds/agent' },
        { task: 'ledger/audit', state: 'review', finished: { by: 'agent', summary: '' } },
        { task: 'tides/maps', state: 'working', lane: 'tides/maps/agent' },
        { task: 'notebook/ideas', state: 'blocked', waiting: true },
      ]),
    )
    const row = bottomTabs(
      one.state(),
      120,
      PLAIN,
      NO_POINTER,
      [],
      null,
      0,
      undefined,
      one.all.shown(),
    )
    expect(row.hits.map((hit) => hit.target)).toContainEqual({
      kind: 'menu',
      subject: { kind: 'team', orchestrator: 'northwind' },
    })
    const team = one.all.menus().team
    // Northwind's projects' agents alone, what is active first.
    const items = team?.items({ kind: 'team', orchestrator: 'northwind' }) ?? []
    expect(items.map((item) => [item.id, item.note])).toEqual([
      // Its own to-do list and documents first, over the projects that are its.
      ['todos', 'what was asked of it'],
      ['documents', 'what its agents wrote'],
      ['ledger/refunds', 'working'],
      ['ledger/audit', 'done'],
    ])
    expect(team?.items({ kind: 'team', orchestrator: TADE }).map((item) => item.id)).toEqual([
      'todos',
      'documents',
      'notebook/ideas',
    ])
    expect(team?.items({ kind: 'team', orchestrator: 'bluefin' }).map((item) => item.id)).toEqual([
      'todos',
      'documents',
      'tides/maps',
    ])
    const opened: string[] = []
    one.all.agentMenu = (task) => opened.push(task)
    await team?.choose({ kind: 'team', orchestrator: 'northwind' }, 'ledger/audit')
    expect(opened).toEqual(['ledger/audit'])
    one.all.todos = (id) => opened.push(`todos of ${id}`)
    await team?.choose({ kind: 'team', orchestrator: 'northwind' }, 'todos')
    expect(opened.at(-1)).toBe('todos of northwind')
    one.all.documents = (id) => opened.push(`documents of ${id}`)
    await team?.choose({ kind: 'team', orchestrator: 'northwind' }, 'documents')
    expect(opened.at(-1)).toBe('documents of northwind')
    // One that nobody works for says so, rather than being an empty menu.
    expect(teamItems([], 0)).toEqual([{ id: '', label: 'No agents work for it', off: '—' }])
  })

  it('go back to the one there is when the setting does, and nothing is lost', () => {
    const one = several()
    one.set({ project: 'ledger' })
    one.all.show('northwind')
    answered(one, 'northwind', 500)
    one.wire.opts.config = config(false)
    one.all.configured()
    expect(one.state().talking).toBe(TADE)
    one.wire.opts.config = config(true)
    one.all.configured()
    // The open project's own comes in front again, as it was.
    expect(one.state().talking).toBe('northwind')
    expect(JSON.stringify(one.state().transcript.entries)).toContain('done')
  })

  it('are each face’s own to look at, with the words every face’s', () => {
    const one = several()
    answered(one, 'northwind', 500)
    const heart = { ...one.state(), dictation: 'typed at the machine' }
    const phone = seenBy(heart, { ...ownOf(heart), talking: 'northwind' })
    expect(JSON.stringify(phone.transcript.entries)).toContain('done')
    expect(phone.dictation).toBeNull()
    const kept = sharedFrom({ ...phone, known: ['ledger'] }, heart)
    expect(kept).toMatchObject({ talking: TADE, known: ['ledger'] })
    expect(kept.dictation).toBe('typed at the machine')
    expect(talkOf(kept, 'northwind')).toEqual(talkOf(heart, 'northwind'))
    expect(talkingWith(talkingWith(heart, 'northwind'), TADE).dictation).toBe(heart.dictation)
  })
})
