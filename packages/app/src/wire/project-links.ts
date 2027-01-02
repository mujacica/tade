import {
  LINK_WHEN,
  type LinkRowShown,
  type LinkWhen,
  linksByWork,
  perCompany,
  THINKING_LEVELS,
  whenSaid,
} from '@tade/core'
import type { GroupChange, LinkModel, ProjectsCall } from '@tade/web'
import type { MenuItem, MenuPanel, MenuSubject } from '../panels/menu/state.ts'
import { menuPanel } from '../panels/menu/state.ts'
import {
  GROUP_PRESS,
  type GroupShown,
  LINK_PRESS,
  type LinksShown,
} from '../panels/settings/links.ts'
import type { ConfirmPanel } from '../panels/small/state.ts'
import type { Menus, Submits, Wiring } from './context.ts'
import { flash, notify, why } from './context.ts'
import type { ProjectsHere } from './projects-here.ts'

// A project's links on Settings › Projects in the window, as away's project page has them
// (#95): Change a link's model and thinking where it stands, Add an account with a model, a
// thinking level and the work it is for, and Remove one. What each would do is the machine's
// words — read first through the half away and a device press (`ProjectsHere`), confirmed, and
// done only while those words are still true. Nothing here decides anything about links.

type LinkSubject = Extract<MenuSubject, { kind: 'project-link' }>

/** The kinds of work a new link may be for, as away's Add offers them. */
const WORK: readonly { id: string; label: string; for: ('small' | 'medium' | 'large')[] }[] = [
  { id: 'all', label: 'Every kind of work', for: [] },
  { id: 'large', label: 'Heavy work', for: ['large'] },
  { id: 'medium', label: 'Normal work', for: ['medium'] },
  { id: 'small', label: 'Easy work', for: ['small'] },
]

/** Sizes in words, as away says them (`project-cards.js`' `workSaid`): every one of them, or which. */
const WORK_WORD: Readonly<Record<string, string>> = {
  large: 'Heavy',
  medium: 'Normal',
  small: 'Easy',
}
function workSaid(sizes: readonly string[]): string {
  if (sizes.length === 3) return 'every kind of work'
  const words = sizes.map((one, at) => {
    const word = WORK_WORD[one] ?? one
    return at === 0 ? word : word.toLowerCase()
  })
  return `${words.join(' and ')} work`
}

/** When a link takes work, as its menu offers it (`whenSaid`). */
const WHEN_LABEL: Readonly<Record<LinkWhen, string>> = {
  always: 'Always, in its place in the list',
  full: 'When the plans before it are full',
  asked: 'Only when asked for',
}

const EVERY_MODEL = '-'
const DEFAULT_LEVEL = '-'

export class ProjectLinks {
  private readonly wire: Wiring
  private readonly projects: () => ProjectsHere

  constructor(wire: Wiring, projects: () => ProjectsHere) {
    this.wire = wire
    this.projects = projects
  }

  /** The links of the project the Projects page is on, for the block under its name (`links.ts`). */
  shown(project: string): LinksShown | null {
    const config = this.wire.opts.config
    if (config.projects[project] === undefined) return null
    // A link for several kinds of work is one row, said once with each kind it is for, as away's.
    const byRow = new Map<number, { one: LinkRowShown; sizes: string[] }>()
    for (const work of linksByWork(config, project))
      for (const one of work.rows) {
        const had = byRow.get(one.row) ?? { one, sizes: [] }
        had.sizes.push(work.size)
        byRow.set(one.row, had)
      }
    const card = this.card(project)
    return {
      project,
      links: [...byRow.values()]
        .map(({ one, sizes }) => ({
          row: one.row,
          account: one.account ?? 'default',
          model: one.model,
          thinking: one.thinking,
          work: workSaid(sizes),
          takes: one.takes,
          off: one.off,
        }))
        .sort((a, b) => a.row - b.row),
      offers: card?.offers.map(({ account, off }) => ({ account, off })) ?? [],
    }
  }

  /** A group's Company block on Settings › Project groups (`groupLines`), as away's Groups page has it. */
  group(id: string): GroupShown | null {
    const card = this.projects()
      .groupsNow()
      .find((one) => one.id === id)
    if (card === undefined) return null
    return {
      group: card.id,
      title: card.title,
      company: card.company,
      owns: card.owns,
      offers: card.offers,
      several: perCompany(this.wire.opts.config),
    }
  }

  /** A press on the block: the first menu of a change or an add, or a removal said and done. */
  async press(control: string): Promise<boolean> {
    const grouped = GROUP_PRESS.exec(control)
    if (grouped) {
      const [, verb, group = '', account = ''] = grouped
      const change: GroupChange =
        verb === 'apart' || verb === 'ordinary'
          ? { do: 'company', group, on: verb === 'apart' }
          : verb === 'each'
            ? { do: 'orchestrators', each: true }
            : { do: 'give', account, company: verb === 'give' ? group : null }
      // What it would do and what stops, read first and confirmed, as away's Groups page does.
      await this.says({ do: 'says-group', change }, group)
      return true
    }
    const pressed = LINK_PRESS.exec(control)
    if (!pressed) return false
    const [, verb, project = '', rest = ''] = pressed
    if (verb === 'add') {
      this.ask({ kind: 'project-link', project, row: 0, account: rest, step: 'model', chosen: {} })
      return true
    }
    const link = this.shown(project)?.links.find((one) => String(one.row) === rest)
    if (link === undefined) {
      notify(this.wire, `${project}’s links have changed since you looked: look again`)
      this.wire.draw()
      return true
    }
    if (verb === 'change') {
      this.ask({
        kind: 'project-link',
        project,
        row: link.row,
        account: link.account,
        step: 'model',
        chosen: {},
      })
      return true
    }
    // Taking a link away only narrows where its code goes, so it is read and done at once, as away's is.
    await this.carry({
      do: 'unlink',
      project,
      account: link.account,
      ...(link.model === '' ? {} : { model: link.model }),
    })
    return true
  }

  menus(): Menus {
    return {
      'project-link': {
        title: (subject) => titleOf(subject),
        items: (subject) => this.items(subject),
        choose: (subject, item) => this.choose(subject, item),
      },
    }
  }

  submits(): Submits {
    return {
      confirm: async (panel) => {
        if (panel.purpose !== 'link' || panel.press === undefined) return
        await this.done(panel, JSON.parse(panel.press) as ProjectsCall)
      },
    }
  }

  private items(subject: LinkSubject): MenuItem[] {
    const models = this.models(subject)
    const link =
      subject.row === 0
        ? null
        : (this.shown(subject.project)?.links.find((one) => one.row === subject.row) ?? null)
    if (subject.step === 'model') {
      const now = link?.model ?? ''
      return [
        { id: EVERY_MODEL, label: 'Every model it has', ...(now === '' ? { note: 'now' } : {}) },
        ...(now !== '' && !models.some((one) => one.id === now)
          ? [{ id: now, label: now, note: 'now' }]
          : []),
        ...models.map((one, at) => ({
          id: one.id,
          label: one.name,
          ...(one.id === now ? { note: 'now' } : {}),
          ...(at === 0 ? { divider: true } : {}),
        })),
        ...(models.length === 0
          ? [{ id: 'none', label: 'Its models were never read', off: '—' }]
          : []),
      ]
    }
    if (subject.step === 'thinking') {
      const model = subject.chosen.model ?? ''
      const has = models.find((one) => one.id === model)?.levels ?? []
      const now = link?.thinking ?? ''
      return [
        { id: DEFAULT_LEVEL, label: 'Default', note: now === '' ? 'now' : 'high, or its route’s' },
        ...THINKING_LEVELS.map((level, at) => ({
          id: level,
          label: level,
          ...(level === now ? { note: 'now' } : {}),
          // Only the levels the chosen model says it has, where it said (`thinkingPick`).
          ...(has.length > 0 && !has.includes(level) ? { off: `${model} lacks it` } : {}),
          ...(at === 0 ? { divider: true } : {}),
        })),
      ]
    }
    if (subject.step === 'work') return WORK.map((one) => ({ id: one.id, label: one.label }))
    const takes = link?.takes
    return LINK_WHEN.map((when) => ({
      id: when,
      label: WHEN_LABEL[when],
      ...(takes === whenSaid(when) ? { note: 'now' } : {}),
    }))
  }

  private async choose(subject: LinkSubject, item: string): Promise<void> {
    if (subject.step === 'model') {
      const model = item === EVERY_MODEL ? '' : item
      this.ask({ ...subject, step: 'thinking', chosen: { model } })
      return
    }
    const thinking = subject.step === 'thinking' ? (item === DEFAULT_LEVEL ? '' : item) : undefined
    const chosen = thinking === undefined ? subject.chosen : { ...subject.chosen, thinking }
    if (subject.row === 0 && subject.step === 'thinking') {
      this.ask({ ...subject, step: 'work', chosen })
      return
    }
    if (subject.step === 'work') {
      const work = WORK.find((one) => one.id === item)?.for ?? []
      this.ask({ ...subject, step: 'when', chosen: { ...chosen, for: work } })
      return
    }
    if (subject.step === 'thinking') {
      this.ask({ ...subject, step: 'when', chosen })
      return
    }
    const when = LINK_WHEN.find((one) => one === item)
    const opt = (key: 'model' | 'thinking', value: string | undefined) =>
      value ? { [key]: value } : {}
    if (subject.row === 0) {
      const work = chosen.for ?? []
      await this.says({
        do: 'says',
        project: subject.project,
        account: subject.account,
        ...opt('model', chosen.model),
        ...opt('thinking', chosen.thinking),
        ...(work.length > 0 ? { for: work } : {}),
        ...(when ? { when } : {}),
      })
      return
    }
    const link = this.shown(subject.project)?.links.find((one) => one.row === subject.row)
    await this.says({
      do: 'says-relink',
      project: subject.project,
      row: subject.row,
      account: subject.account,
      ...opt('model', chosen.model),
      ...opt('thinking', chosen.thinking),
      ...(link?.model ? { was: link.model } : {}),
      ...(when ? { when } : {}),
    })
  }

  /** What a change would do, read first and put in front of somebody to confirm. */
  private async says(call: ProjectsCall, about = ''): Promise<void> {
    const answer = await this.projects().carry(call, 'you')
    if (answer.trouble || answer.seen === undefined) {
      notify(this.wire, answer.said ?? 'It could not say what that would change.')
      this.wire.draw()
      return
    }
    const press: ProjectsCall =
      call.do === 'says-relink'
        ? { ...call, do: 'relink', seen: answer.seen }
        : call.do === 'says'
          ? { ...call, do: 'link', seen: answer.seen }
          : call.do === 'says-group'
            ? { do: 'group', change: call.change, seen: answer.seen }
            : call
    const panel: ConfirmPanel = {
      kind: 'confirm',
      purpose: 'link',
      task: null,
      path: 'project' in call ? call.project : about,
      says: answer.said ?? answer.seen,
      press: JSON.stringify(press),
      field: 'remove',
      busy: false,
      error: null,
    }
    const back = this.settingsOpen()
    this.wire.put({ ...this.wire.state, panel: back ? { ...panel, back } : panel })
    this.wire.draw()
  }

  /** The press, once it was confirmed: done while what was read is still true, or said why not. */
  private async done(panel: ConfirmPanel, call: ProjectsCall): Promise<void> {
    const answer = await this.projects().carry(call, 'you')
    if (answer.trouble) {
      this.wire.put({
        ...this.wire.state,
        panel: { ...panel, busy: false, error: answer.said ?? 'It was not changed.' },
      })
      return
    }
    this.back(panel)
    flash(this.wire, answer.said ?? 'Changed.')
  }

  private async carry(call: ProjectsCall): Promise<void> {
    try {
      const answer = await this.projects().carry(call, 'you')
      if (answer.trouble) notify(this.wire, answer.said ?? 'It was not changed.')
      else flash(this.wire, answer.said ?? 'Changed.')
    } catch (err) {
      notify(this.wire, why(err))
    }
    this.wire.draw()
  }

  /** The Settings page a menu or the confirmation was opened over, so it comes back when they close. */
  private settingsOpen(): MenuPanel['back'] {
    const open = this.wire.state.panel
    if (open?.kind === 'settings') return open
    return (open as { back?: MenuPanel['back'] } | null)?.back
  }

  private back(panel: ConfirmPanel): void {
    this.wire.put({ ...this.wire.state, panel: panel.back ?? null })
  }

  private ask(subject: LinkSubject): void {
    const back = this.settingsOpen()
    const menu = { ...menuPanel(subject, titleOf(subject)), ...(back ? { back } : {}) }
    this.wire.put({ ...this.wire.state, panel: menu })
    this.wire.draw()
  }

  private card(project: string) {
    return this.projects()
      .cardsNow()
      .find((one) => one.name === project)
  }

  private models(subject: LinkSubject): LinkModel[] {
    const card = this.card(subject.project)
    const account = subject.account
    return (
      card?.uses.find((one) => (one.account ?? 'default') === account)?.models ??
      card?.offers.find((one) => one.account === account)?.models ??
      []
    )
  }
}

function titleOf(subject: LinkSubject): string {
  const what = subject.row === 0 ? `Add ${subject.account}` : `${subject.account}`
  const step = subject.step === 'when' ? 'takes work' : subject.step
  return `${what} · ${step}`
}
