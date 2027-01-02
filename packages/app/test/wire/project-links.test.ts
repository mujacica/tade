import { ConfigSchema } from '@tade/core'
import type { ProjectCard, ProjectsAnswer, ProjectsCall } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { type AppState, initialState } from '../../src/model.ts'
import type { MenuPanel } from '../../src/panels/menu/state.ts'
import { settingsPanel } from '../../src/panels/settings/state.ts'
import type { ConfirmPanel } from '../../src/panels/small/state.ts'
import { confirmClick } from '../../src/panels/small/state.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { ProjectLinks } from '../../src/wire/project-links.ts'
import type { ProjectsHere } from '../../src/wire/projects-here.ts'

// A project's links on Settings › Projects in the window (#95), as away's project page has them:
// each link with its model and thinking, Change through a model, then a thinking level, then what
// the machine said it would do — confirmed, and only then pressed — Add with the work it is for,
// and Remove at once. Built by hand: what is under test is what goes to the half away and a device
// press (`ProjectsHere`), and what the person is shown before it does.

const CONFIG = ConfigSchema.parse({
  accounts: { work: { harness: 'durable' }, home: { harness: 'durable' } },
  projects: {
    shop: {
      root: '/src/shop',
      links: [{ account: 'work', model: 'claude-opus-5-6', thinking: 'high' }, { account: 'home' }],
    },
  },
})

const MODELS = [
  { id: 'claude-opus-5-6', name: 'Opus 5.6', levels: ['low', 'medium', 'high'] },
  { id: 'claude-sonnet-5', name: 'Sonnet 5', levels: [] },
]

function world() {
  let state: AppState = { ...initialState(), panel: settingsPanel('projects', '', 'shop') }
  const pressed: ProjectsCall[] = []
  const card: ProjectCard = {
    name: 'shop',
    runsOn: '',
    accounts: ['work', 'home'],
    linked: true,
    company: null,
    group: null,
    work: [],
    offers: [
      { account: 'spare', off: '', models: MODELS },
      { account: 'acme', off: 'Acme’s: never carries another company’s', models: [] },
    ],
    uses: [
      { account: 'work', models: MODELS },
      { account: 'home', models: [] },
    ],
  }
  const projects = {
    cardsNow: () => [card],
    groupsNow: () => [
      {
        id: 'retail',
        title: 'Retail',
        company: false,
        projects: ['shop'],
        runs: [],
        owns: [],
        offers: [{ account: 'work', name: 'work', off: '' }],
        tade: null,
      },
    ],
    carry: async (call: ProjectsCall): Promise<ProjectsAnswer> => {
      pressed.push(call)
      const asks = call.do.startsWith('says')
      return {
        projects: [card],
        groups: [],
        tade: { name: 'Tade', projects: [], account: 'work', held: '' },
        several: false,
        accounts: [],
        own: 'you',
        levels: [],
        said: asks ? 'New agents of shop on work will run Sonnet 5, thinking low.' : 'Done.',
        trouble: false,
        ...(asks ? { seen: 'the machine’s words' } : {}),
      }
    },
  } as unknown as ProjectsHere
  const wire = {
    opts: { config: CONFIG },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    now: () => 1_000,
    draw: () => {},
    note: () => {},
  } as unknown as Wiring
  const links = new ProjectLinks(wire, () => projects)
  const menu = () => wire.state.panel as MenuPanel & { subject: { kind: 'project-link' } }
  const choose = async (item: string) => {
    const open = menu()
    expect(open.kind).toBe('menu')
    await links.menus()['project-link']?.choose(open.subject as never, item)
  }
  return { wire, links, pressed, menu, choose }
}

describe('a project’s links on the window’s Settings › Projects', () => {
  it('lists each link with its model, thinking and work, and the accounts it could add', () => {
    const shown = world().links.shown('shop')
    expect(shown?.links.map((one) => [one.row, one.account, one.model, one.thinking])).toEqual([
      [1, 'work', 'claude-opus-5-6', 'high'],
      [2, 'home', '', ''],
    ])
    expect(shown?.links.map((one) => one.work)).toEqual([
      'every kind of work',
      'every kind of work',
    ])
    expect(shown?.offers).toEqual([
      { account: 'spare', off: '' },
      { account: 'acme', off: 'Acme’s: never carries another company’s' },
    ])
  })

  it('changes a link’s model and thinking: asks each, says what it changes, and presses only once confirmed', async () => {
    const it_ = world()
    await it_.links.press('link-change:shop:1')
    const items = (it_.links.menus()['project-link']?.items(it_.menu().subject as never) ?? []).map(
      (one) => one.label,
    )
    expect(items).toEqual(['Every model it has', 'Opus 5.6', 'Sonnet 5'])
    await it_.choose('claude-sonnet-5')
    // The thinking menu offers every level beside a model that never said which it has.
    const levels = it_.links.menus()['project-link']?.items(it_.menu().subject as never) ?? []
    expect(levels.filter((one) => one.off).length).toBe(0)
    await it_.choose('low')
    // Then when it takes work, the one it has now marked.
    const whens = it_.links.menus()['project-link']?.items(it_.menu().subject as never) ?? []
    expect(whens.map((one) => [one.id, one.note])).toEqual([
      ['always', 'now'],
      ['full', undefined],
      ['asked', undefined],
    ])
    await it_.choose('asked')
    expect(it_.pressed).toEqual([
      {
        do: 'says-relink',
        project: 'shop',
        row: 1,
        account: 'work',
        model: 'claude-sonnet-5',
        thinking: 'low',
        was: 'claude-opus-5-6',
        when: 'asked',
      },
    ])
    const asked = it_.wire.state.panel as ConfirmPanel
    expect(asked.kind).toBe('confirm')
    expect(asked.says).toContain('Sonnet 5, thinking low')
    // Leaving it presses nothing, and the Settings page comes back.
    expect(confirmClick(asked, 'keep').panel?.kind).toBe('settings')
    await it_.links.submits().confirm?.({ ...asked, busy: true }, undefined)
    expect(it_.pressed.at(-1)).toEqual({
      do: 'relink',
      project: 'shop',
      row: 1,
      account: 'work',
      model: 'claude-sonnet-5',
      thinking: 'low',
      was: 'claude-opus-5-6',
      when: 'asked',
      seen: 'the machine’s words',
    })
    expect(it_.wire.state.panel?.kind).toBe('settings')
  })

  it('offers only the levels a model said it has', async () => {
    const it_ = world()
    await it_.links.press('link-change:shop:1')
    await it_.choose('claude-opus-5-6')
    const levels = it_.links.menus()['project-link']?.items(it_.menu().subject as never) ?? []
    expect(levels.find((one) => one.id === 'max')?.off).toBeTruthy()
    expect(levels.find((one) => one.id === 'low')?.off).toBeUndefined()
  })

  it('adds an account with a model, a level and the work it is for, two steps as away does', async () => {
    const it_ = world()
    await it_.links.press('link-add:shop:spare')
    await it_.choose('-')
    await it_.choose('-')
    await it_.choose('large')
    await it_.choose('full')
    expect(it_.pressed).toEqual([
      { do: 'says', project: 'shop', account: 'spare', for: ['large'], when: 'full' },
    ])
    const asked = it_.wire.state.panel as ConfirmPanel
    await it_.links.submits().confirm?.(asked, undefined)
    expect(it_.pressed.at(-1)).toEqual({
      do: 'link',
      project: 'shop',
      account: 'spare',
      for: ['large'],
      when: 'full',
      seen: 'the machine’s words',
    })
  })

  it('removes a link at once, naming its model, since taking one away only narrows', async () => {
    const it_ = world()
    await it_.links.press('link-remove:shop:1')
    expect(it_.pressed).toEqual([
      { do: 'unlink', project: 'shop', account: 'work', model: 'claude-opus-5-6' },
    ])
    expect(await it_.links.press('share-revoke:x')).toBe(false)
  })

  it('keeps a group apart, and gives it an account, each once what it would change was read', async () => {
    const it_ = world()
    expect(it_.links.group('retail')).toMatchObject({ title: 'Retail', company: false })
    expect(it_.links.group('harbor')).toBeNull()
    await it_.links.press('group-apart:retail:')
    expect(it_.pressed).toEqual([
      { do: 'says-group', change: { do: 'company', group: 'retail', on: true } },
    ])
    const asked = it_.wire.state.panel as ConfirmPanel
    expect(asked).toMatchObject({ kind: 'confirm', purpose: 'link', path: 'retail' })
    await it_.links.submits().confirm?.(asked, undefined)
    expect(it_.pressed.at(-1)).toEqual({
      do: 'group',
      change: { do: 'company', group: 'retail', on: true },
      seen: 'the machine’s words',
    })
    await it_.links.press('group-give:retail:work')
    expect(it_.pressed.at(-1)).toEqual({
      do: 'says-group',
      change: { do: 'give', account: 'work', company: 'retail' },
    })
    await it_.links.press('group-take:retail:work')
    expect(it_.pressed.at(-1)).toEqual({
      do: 'says-group',
      change: { do: 'give', account: 'work', company: null },
    })
  })
})
