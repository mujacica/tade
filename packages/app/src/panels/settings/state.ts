import type { Setting, SettingGroup } from '@tade/core'
import type { SuggestedSetting } from '@tade/core/model-suggestions'
import { stepped } from '@tade/core/pure'
// Type-only, so the pure panel model never loads the driver stack behind it.
import type { UpdateLook as UpdatesShown } from '@tade/workbench/programs'
import { normalKey } from '../../keys.ts'
import type { PanelInputs } from '../../panels.ts'
import { close, type PanelOutcome, scrolled, stay, typed } from '../outcome.ts'
import { accountChoice } from './accounts.ts'
import { LOOK_AGAIN } from './domain.ts'
import {
  ACCOUNTS,
  type PageItem,
  pageItems,
  pageOf,
  pageSettings,
  pagesOf,
  UPDATES,
} from './page.ts'
import { scopedGroup, scopeHere, scopesOf } from './scopes.ts'

export type { UpdatesShown }
export { ACCOUNTS, UPDATES }

// Settings: every setting there is, grouped, with the accounts agents run as
// and what is installed on this machine as two pages of their own.
//
// The biggest panel there is, and the one that decides what a setting's
// control even is — so what a key or a click does to it is here, how it is
// laid out is in `view.ts`, how one setting's control is drawn is in
// `control.ts`, and the Updates page is in `updates.ts`.

/** One choice in a dropdown, grouped under a heading. */
export interface Choice {
  value: string
  label: string
  group: string
  /** Said quietly on the right. */
  note?: string
  /** Why it cannot be picked yet. */
  off?: string
  /**
   * The harness that runs it, for a choice that is one harness's own. A model
   * setting only ever offers the models of the harness it is for: one chosen
   * for another harness is a name that harness never heard of.
   */
  harness?: string
  /** Whose model it is, marked as the setting's own is (`modelRowAccount`). */
  account?: string | null
}

/** The choices matching what was typed: every word, in any order. */
export function matchingChoices(choices: readonly Choice[], query: string): Choice[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...choices]
  return choices.filter((choice) => {
    const haystack = `${choice.group} ${choice.label} ${choice.value}`.toLowerCase()
    return words.every((word) => haystack.includes(word))
  })
}

/**
 * Settings, over the window: the five groups down the side (`page.ts`), real
 * controls on the right, saved as you change them.
 */
export interface SettingsPanel {
  kind: 'settings'
  /** One of the groups (`GROUPS`), `accounts` or `updates`. */
  category: string
  /**
   * The name the opening door gave, before `pageOf` folds an old section name
   * into its group. Optional for panels made by older callers; the usage trace
   * uses it to tell two sections that share a group apart.
   */
  requested?: string
  /** Only the rows not at their default, whatever group each is in: `c`, and the box down the side. */
  changed: boolean
  /** The page's `Advanced · n` fold is open. */
  advanced: boolean
  /** One setting in full, by its path, opened with `?`: null while the page is a page. */
  detail: string | null
  /** Which row of the category the keyboard is on. */
  row: number
  /** Lines of the form scrolled past: the panel's place in the one scroll area. */
  scroll: number
  /** Rows of the categories scrolled past, for a side longer than the panel. */
  listScroll: number
  /**
   * Whether the form follows the setting the keyboard is on. It does while you
   * walk it, and stops the moment you scroll it yourself: a page that jumps
   * back to a row every time you read past it is a page nobody can read.
   */
  following: boolean
  /**
   * Which pane of the page the keyboard is in. `scopes` is the selector at the
   * top of a page that is one of many (`scopes.ts`) — the row of projects the
   * Projects page is one of, the row of sources Intake is one of.
   */
  focus: 'categories' | 'form' | 'search' | 'scopes'
  /**
   * Which of those the page is configuring: a project, a source. Empty means
   * the first one there is: which exist is the config's to say, and a name
   * written down here would outlive a project somebody closed. Another page is
   * another list, so going to one starts it again at its first.
   */
  scope: string
  search: string
  /** A text setting being typed into. */
  editing: { path: string; text: string } | null
  /** A list opened from a setting. */
  dropdown: { path: string; query: string; index: number } | null
  /** Waiting for a key to be pressed, and the one pressed so far. */
  capture: { path: string; key: string | null } | null
  /** What the last change did, or why it did not happen. */
  saved: string | null
  error: string | null
  /** An action that is asked twice, asked once: removing an account. */
  confirm: string | null
  /** The account being removed, by its action, until the removal answers. */
  removing: string | null
  busy: false
}

/** Lines a page key moves the form, which is a screenful of an ordinary terminal. */
const PAGE = 10

/**
 * One row of the Updates page, in the order the page draws them — which is
 * the order the keyboard walks them, since both come from `updateActions`.
 *
 * Not every row is a button. A program Tade cannot offer a command for is
 * still a row the keyboard stops on, because a page that only stops on
 * buttons is a page whose last programs cannot be scrolled to.
 */
export interface UpdateAction {
  /** `updates:check`, `updates:reload`, `updates:update:<command>`, `updates:row:<command>`. */
  id: string
  /** What the button says. Empty for a row that is not one. */
  label: string
  /** The program it is about, `tade` for Tade itself, null for the page. */
  about: string | null
  /** The exact command it would run, for the one that runs one. */
  command?: string
}

/**
 * Everything on the Updates page the keyboard can be on, in drawing order.
 *
 * Checking is always offered — it is the only thing on the page that touches
 * the network, and it never happens until it is pressed. Updating is offered
 * only where Tade knows the exact command, because a button that guesses at
 * `brew upgrade` is worse than one that is not there; everything else is a
 * row with nothing to press.
 */
export function updateActions(look: UpdatesShown | null, busy: boolean): UpdateAction[] {
  const actions: UpdateAction[] = [
    { id: 'updates:check', label: busy ? 'Checking…' : 'Check for updates', about: null },
  ]
  if (!look) return actions
  if ('command' in look.tade.update) {
    actions.push({
      id: 'updates:update:tade',
      label: 'Update Tade…',
      about: 'tade',
      command: look.tade.update.command,
    })
  }
  actions.push({ id: 'updates:reload', label: 'Reload Tade…', about: 'tade' })
  for (const program of look.programs) {
    const update = program.update
    actions.push(
      'command' in update
        ? {
            id: `updates:update:${program.need.command}`,
            label: `Update ${program.need.title}…`,
            about: program.need.command,
            command: update.command,
          }
        : { id: `updates:row:${program.need.command}`, label: '', about: program.need.command },
    )
  }
  return actions
}

/**
 * The Settings page, on a category — on one project of the Projects page or one
 * source of Intake's, or, given words, on everything that matches them whatever
 * category each lives in.
 *
 * The last two are how somewhere else in the window sends you here. A
 * project's Configure is the Projects page with that project chosen: one page
 * showing its root, its name, its brief, where its agents work, what it
 * pushes, what it may spend and its own answers to the check rules — the same
 * rows, in the same place, written by the same writer. A second page that
 * configured a project would be a second answer to what a project's settings
 * are.
 */
export function settingsPanel(category = 'agents', search = '', scope = ''): SettingsPanel {
  return {
    kind: 'settings',
    category: pageOf(category),
    requested: category,
    changed: false,
    // A page asked for by a section nobody can see while it is folded, opens
    // with its fold open: `voice` is the everyday rows, `task-bumps` the fold.
    advanced: category === 'task-bumps',
    detail: null,
    row: 0,
    scroll: 0,
    listScroll: 0,
    following: true,
    focus: 'form',
    scope,
    search,
    editing: null,
    dropdown: null,
    capture: null,
    saved: null,
    error: null,
    confirm: null,
    removing: null,
    busy: false,
  }
}

/**
 * The settings a panel is showing: a page's, a search's, the changed ones, or
 * one setting's detail — in the order the page draws them (`pageItems`).
 */
export function visibleSettings(panel: SettingsPanel, groups: readonly SettingGroup[]): Setting[] {
  return pageSettings(panel, groups)
}

/** Everything the keyboard can be on: the settings, the fold, the pages reached from here, the offer to ask. */
export function visibleItems(panel: SettingsPanel, groups: readonly SettingGroup[]): PageItem[] {
  return pageItems(panel, groups)
}

/** The scoped group a page is configuring one of at a time — Projects, Intake — or null. */
export function scopedHere(
  panel: SettingsPanel,
  groups: readonly SettingGroup[],
): SettingGroup | null {
  if (panel.search !== '' || panel.changed || panel.detail !== null) return null
  const page = pagesOf(groups).find((one) => one.id === panel.category)
  const section = page?.sections.find((one) => one.scoped)
  return section ? scopedGroup(section.id, groups) : null
}

/** What `ask-tade` hands the window: the words a search did not find. */
export const ASK_TADE = 'ask-tade'

/**
 * Choices a setting offers in a list: its own options, or the models of the
 * harness whose model it is — never another harness's, and never a list
 * gathered across them. A model that came back with no harness on it was
 * offered before anybody asked which: it is left in, as it always was.
 */
export function choicesFor(setting: Setting, models: readonly Choice[]): Choice[] {
  if (setting.type.kind === 'model') {
    const { harness, account } = setting.type
    return models.filter(
      (model) =>
        model.harness === undefined || (model.harness === harness && model.account === account),
    )
  }
  if (setting.type.kind === 'choice') {
    const about = setting.type.about ?? {}
    return setting.type.options.map((option) => ({
      value: option,
      label: about[option]?.label ?? option,
      group: about[option]?.group ?? setting.title,
      ...(about[option]?.note ? { note: about[option].note } : {}),
    }))
  }
  return []
}

/** Radios for a short list; a dropdown for a long one, or for models. */
export function usesDropdown(setting: Setting): boolean {
  return (
    setting.type.kind === 'model' ||
    (setting.type.kind === 'choice' &&
      (setting.type.list === true || setting.type.options.length > 3))
  )
}

/** A write for the app to carry out: path and value, unset when empty. */
export function writeOf(path: string, value: string): string {
  return `write:${path}\u0000${value}`
}

/**
 * Two things to do, in the order they are written: what leaving a field
 * saves, and then what the click that left it meant.
 *
 * One outcome carries one choice, and leaving a field is genuinely two acts —
 * save this, then go there. Rather than widen the type every panel shares for
 * the one panel that needs it, the acts are joined by a separator and split
 * again by whoever carries them out.
 */
const ALSO = '\u001e'

/** Closing the page, as an act that can follow a write. */
export const DONE = 'done'

/** The acts one choice holds, in the order they are to be done. */
export function actsOf(choice: string): string[] {
  return choice.split(ALSO)
}

/**
 * What opening a setting an extension's own page fills in (`setUpIn`) asks the
 * window for: that page, where it is a row per name, rather than a line here.
 */
export const SET_UP = 'set-up:'

/** A text setting opened: its line to type into, or the page that fills it in. */
function typeInto(panel: SettingsPanel, setting: Setting): PanelOutcome {
  if (setting.type.kind === 'text' && setting.type.setUpIn) {
    return {
      panel: { ...panel, editing: null, dropdown: null, saved: null, error: null },
      submit: true,
      choice: `${SET_UP}${setting.path}`,
    }
  }
  return stay({ ...panel, editing: { path: setting.path, text: setting.value } })
}

const settle = (panel: SettingsPanel, path: string, value: string): PanelOutcome => ({
  panel: { ...panel, editing: null, dropdown: null, capture: null, error: null },
  submit: true,
  choice: writeOf(path, value),
})

/**
 * Leaving a field saves what is in it.
 *
 * The page says "Saved as you change it", and every other control here keeps
 * that promise the moment it is pressed: a switch, a radio, an arrow. A field
 * did not — it wrote on enter and on nothing else — so clicking Done, the
 * next setting, another category, or the window behind the page threw away
 * what had been typed and went on saying "Saved" underneath it. A pasted
 * Sentry DSN was the worst of it, because the field was masked and there was
 * nothing on screen to say it had gone: what that looks like is a value that
 * resets itself.
 *
 * Escape is still how you throw one away. It means "never mind" everywhere
 * else in the window, and a field you can only leave by saving is a field you
 * cannot change your mind about.
 *
 * Nothing is written when nothing changed, so sitting on a field and clicking
 * off it is not a save: a live setting would be applied again, and an
 * extension handed its config again, for a value nobody touched.
 */
function leavingField(panel: SettingsPanel, rows: readonly Setting[]): string | null {
  if (!panel.editing) return null
  const text = panel.editing.text.trim()
  const was = rows.find((row) => row.path === panel.editing?.path)
  if (was && was.value === text) return null
  return writeOf(panel.editing.path, text)
}

/**
 * A click's outcome, with the write that leaving the open field makes in
 * front of it. Closing the page becomes an act rather than an empty panel:
 * one that is already gone is one nothing can be submitted from, and a write
 * that fails should leave the page open with the reason on it.
 */
function alsoWriting(panel: SettingsPanel, outcome: PanelOutcome, write: string): PanelOutcome {
  const after = outcome.panel === null ? DONE : outcome.submit ? outcome.choice : undefined
  const next = outcome.panel === null ? panel : (outcome.panel as SettingsPanel)
  return {
    panel: { ...next, editing: null, saved: null, error: null },
    submit: true,
    choice: after === undefined ? write : `${write}${ALSO}${after}`,
  }
}

/**
 * What copying takes from the Settings page: the value of the setting the
 * keyboard is on, or what has been typed into it where it is open for
 * editing. The panel only says what to copy — putting it on the clipboard is
 * the window's, as it is for the file editor.
 *
 * A credential copies like anything else. It refused to, back when a key was
 * kept somewhere nothing could read it back; now it is a line in a file you
 * can open, so a rule here protected nothing and made moving a key to a
 * second machine a retype.
 */
function copyHere(panel: SettingsPanel, items: readonly PageItem[]): PanelOutcome {
  const rows = items.flatMap((one) => (one.kind === 'setting' ? [one.setting] : []))
  const at = items[panel.row]
  const path = panel.editing?.path ?? (at?.kind === 'setting' ? at.setting.path : undefined)
  const setting = rows.find((row) => row.path === path)
  if (!setting) return stay(panel)
  const value = panel.editing?.text ?? setting.value
  if (value === '') return stay({ ...panel, saved: null, error: `${setting.title} is not set.` })
  // Which setting, never the text of it: the window reads the value back the
  // same way this did, so the one place that decides a value may be copied is
  // also the last place that could have carried one somewhere it should not go.
  return { panel: { ...panel, saved: null, error: null }, submit: true, choice: `copy:${path}` }
}

/**
 * A keystroke on the Settings page.
 *
 * The form is the one scroll area every other panel is, so the two halves of
 * moving in it are kept apart: walking it with the keyboard brings the page
 * back to the row you are on, and scrolling it yourself — the wheel, the bar,
 * a page key — leaves the keyboard where it was. That is `following`, and it
 * is answered here rather than at each of the dozen places a key moves the
 * row, because a rule every one of them has to remember is one half of them
 * forgot.
 */
export function settingsKey(
  panel: SettingsPanel,
  key: string | undefined,
  data: string,
  inputs: PanelInputs,
): PanelOutcome {
  const outcome = settingsPress(panel, key, data, inputs)
  const next = outcome.panel
  if (next?.kind !== 'settings') return outcome
  const walked =
    next.row !== panel.row || next.category !== panel.category || next.focus !== panel.focus
  if (!walked) return outcome
  // An act asked twice is asked again once the keyboard has left its row.
  const confirm = next.confirm?.startsWith('groups.') ? null : next.confirm
  return { ...outcome, panel: { ...next, confirm, following: true } }
}

function settingsPress(
  panel: SettingsPanel,
  key: string | undefined,
  data: string,
  inputs: PanelInputs,
): PanelOutcome {
  const groups = inputs.settings ?? []
  const items = visibleItems(panel, groups)
  const rows = items.flatMap((one) => (one.kind === 'setting' ? [one.setting] : []))
  const item = items[panel.row]
  const here = item?.kind === 'setting' ? item.setting : undefined

  // Pressing the key you want is the whole of choosing it.
  if (panel.capture) {
    if (key === 'escape') return stay({ ...panel, capture: null })
    if (key === 'enter' && panel.capture.key)
      return settle(panel, panel.capture.path, panel.capture.key)
    if (key && key !== 'enter') return stay({ ...panel, capture: { ...panel.capture, key } })
    return stay(panel)
  }

  // Copying, after the capture above because while a key is being chosen every
  // key is the one being chosen. With its modifiers in one order, because a
  // terminal reports them in its own — and the same two keys the file editor
  // copies with, since a window that copies differently in each of its panels
  // is a window you have to learn twice.
  if (key !== undefined) {
    const named = normalKey(key)
    if (named === 'ctrl+shift+c' || named === 'super+c') return copyHere(panel, items)
  }

  if (panel.dropdown) {
    const setting = rows.find((row) => row.path === panel.dropdown?.path)
    const found = setting
      ? matchingChoices(choicesFor(setting, inputs.choices ?? []), panel.dropdown.query)
      : []
    if (key === 'escape') return stay({ ...panel, dropdown: null })
    if (key === 'down' || key === 'up') {
      const step = key === 'down' ? 1 : -1
      const index =
        (panel.dropdown.index + step + Math.max(1, found.length)) % Math.max(1, found.length)
      return stay({ ...panel, dropdown: { ...panel.dropdown, index } })
    }
    if (key === 'enter') {
      const picked = found[panel.dropdown.index]
      return picked ? settle(panel, panel.dropdown.path, picked.value) : stay(panel)
    }
    if (key === 'backspace') {
      return stay({
        ...panel,
        dropdown: {
          ...panel.dropdown,
          query: [...panel.dropdown.query].slice(0, -1).join(''),
          index: 0,
        },
      })
    }
    const text = typed(data, key)
    if (text) {
      return stay({
        ...panel,
        dropdown: { ...panel.dropdown, query: panel.dropdown.query + text, index: 0 },
      })
    }
    return stay(panel)
  }

  if (panel.editing) {
    if (key === 'escape') return stay({ ...panel, editing: null })
    if (key === 'enter') return settle(panel, panel.editing.path, panel.editing.text.trim())
    if (key === 'backspace') {
      return stay({
        ...panel,
        editing: { ...panel.editing, text: [...panel.editing.text].slice(0, -1).join('') },
      })
    }
    if (key === 'ctrl+u') return stay({ ...panel, editing: { ...panel.editing, text: '' } })
    // A paste is text like any other here — `typed` reads the markers a
    // terminal wraps one in, so a key too long to type arrives whole, and the
    // break at the end of a copied line neither submits the field nor puts a
    // second line in one that has room for one.
    const text = typed(data, key)
    if (text) {
      return stay({ ...panel, editing: { ...panel.editing, text: panel.editing.text + text } })
    }
    return stay(panel)
  }

  if (panel.focus === 'search') {
    if (key === 'escape' || key === 'enter' || key === 'down' || key === 'tab') {
      return stay({ ...panel, focus: 'form', row: 0, ...(key === 'escape' ? { search: '' } : {}) })
    }
    if (key === 'backspace')
      return stay({ ...panel, search: [...panel.search].slice(0, -1).join(''), row: 0 })
    const text = typed(data, key)
    if (text) return stay({ ...panel, search: panel.search + text, row: 0 })
    return stay(panel)
  }

  // Escape steps back out of what was opened on the page before it closes it:
  // a setting's detail, then the Changed filter, and only then the page.
  if (key === 'escape') {
    if (panel.detail !== null) return back(panel, groups)
    if (panel.changed) return stay({ ...panel, changed: false, row: 0, scroll: 0 })
    return close
  }
  if (key === 'ctrl+f' || data === '/') return stay({ ...panel, focus: 'search' })
  // Only what is not at its default, wherever it lives — the box down the side.
  if (data === 'c' && panel.detail === null) return changedOnly(panel, !panel.changed)
  // What one setting is, in full: its default, who may change it, every project's own answer.
  if (data === '?' && here && panel.focus === 'form') return detailOf(panel, here.path)
  // Its own answer taken away: in a setting's detail, and on a project's page, where the
  // answer of its group or the machine then applies.
  if (data === 'r' && here && here.value !== '' && panel.focus === 'form')
    if (panel.detail !== null || here.answered) return settle(panel, here.path, '')

  // The selector at the top of a page that is one of many: ←→ walks them, and
  // ↓ goes into that one's settings. A pane of its own, kept above the form
  // rather than in it, because a selector that scrolls away is one you cannot
  // see the answer of while you read the rows under it.
  if (panel.focus === 'scopes') {
    const section = scopedHere(panel, groups)?.id ?? ''
    const names = scopesOf(section, groups).map((one) => one.id)
    const here = scopeHere(panel.scope, section, groups) ?? ''
    const at = Math.max(0, names.indexOf(here))
    if (key === 'left' || key === 'right') {
      const next = names[(at + (key === 'right' ? 1 : -1) + names.length) % names.length]
      return next === undefined ? stay(panel) : stay({ ...panel, scope: next, row: 0, scroll: 0 })
    }
    if (key === 'down' || key === 'enter' || key === 'tab')
      return stay({ ...panel, focus: 'form', row: 0 })
    if (key === 'up') return stay({ ...panel, focus: 'search' })
    return stay(panel)
  }

  if (panel.focus === 'categories') {
    const ids: string[] = pagesOf(groups).map((group) => group.id)
    const at = Math.max(0, ids.indexOf(sideOfPanel(panel)))
    if (key === 'down' || key === 'up') {
      const next = ids[(at + (key === 'down' ? 1 : -1) + ids.length) % ids.length] ?? panel.category
      return stay(onPage(panel, next))
    }
    if (key === 'right' || key === 'tab' || key === 'enter')
      return stay({ ...panel, focus: 'form', row: 0 })
    return stay(panel)
  }

  // The form.
  const own = !panel.search && !panel.changed && panel.detail === null
  const count =
    own && panel.category === ACCOUNTS
      ? (inputs.accountActions ?? []).length
      : own && panel.category === UPDATES
        ? (inputs.updateActions ?? []).length
        : items.length
  if (key === 'tab' || key === 'shift+tab') return stay({ ...panel, focus: 'categories' })
  // A page key reads on rather than walking: the form goes by a screenful and
  // the keyboard stays where it was, which is the wheel's half of the move
  // said with a key. Space is not one of them here — on a page of switches it
  // is what throws the one you are on.
  if (key === 'pageDown' || key === 'pageUp')
    return scrolled(panel, key === 'pageDown' ? PAGE : -PAGE)
  if (key === 'down')
    return stay({ ...panel, row: Math.min(Math.max(0, count - 1), panel.row + 1) })
  if (key === 'up') {
    if (panel.row > 0) return stay({ ...panel, row: panel.row - 1 })
    const selector = scopedHere(panel, groups) !== null
    return stay({ ...panel, focus: selector ? 'scopes' : 'search' })
  }
  if (panel.category === ACCOUNTS && own) {
    const action = (inputs.accountActions ?? [])[panel.row]
    return key === 'enter' && action ? accountChoice(panel, action.id, action.folder) : stay(panel)
  }
  if (panel.category === UPDATES && own) {
    const action = (inputs.updateActions ?? [])[panel.row]
    return key === 'enter' && action
      ? { panel: { ...panel, saved: null, error: null }, submit: true, choice: action.id }
      : stay(panel)
  }
  if (item?.kind === 'fold')
    return key === 'enter' || key === 'right' || key === 'left' || key === 'space'
      ? stay({ ...panel, advanced: !panel.advanced })
      : stay(panel)
  if (item?.kind === 'link') return key === 'enter' ? stay(onPage(panel, item.to)) : stay(panel)
  if (item?.kind === 'ask') return key === 'enter' ? askTade(panel) : stay(panel)
  if (!here) return key === 'left' ? stay({ ...panel, focus: 'categories' }) : stay(panel)
  // A search finds a setting; enter goes to it, on its own page, where the rows
  // around it are the ones it belongs with. Its arrows still change it here.
  if (panel.search && key === 'enter') return goTo(panel, here.path, groups)
  const suggested =
    !panel.search && /^[1-3]$/.test(data)
      ? (here as SuggestedSetting).suggestions?.choices[Number(data) - 1]
      : undefined
  return suggested ? chooseSuggestion(panel, here.path, suggested.value) : operate(panel, here, key)
}

/** The page `category` is, from its top, nothing filtered and nothing open. */
function onPage(panel: SettingsPanel, category: string): SettingsPanel {
  return {
    ...panel,
    category,
    requested: category,
    row: 0,
    scroll: 0,
    scope: '',
    search: '',
    changed: false,
    detail: null,
    advanced: false,
    editing: null,
    dropdown: null,
  }
}

/** The side's row the panel is on: its page's own, or the group it is reached from. */
function sideOfPanel(panel: SettingsPanel): string {
  return panel.category === ACCOUNTS
    ? 'agents'
    : panel.category === UPDATES
      ? 'tade-itself'
      : panel.category
}

/** The Changed filter, on or off, from the first row. */
function changedOnly(panel: SettingsPanel, on: boolean): PanelOutcome {
  return stay({
    ...panel,
    changed: on,
    detail: null,
    search: '',
    row: 0,
    scroll: 0,
    focus: 'form',
    editing: null,
    dropdown: null,
  })
}

/** One setting's detail, opened on its first row. */
function detailOf(panel: SettingsPanel, path: string): PanelOutcome {
  return stay({
    ...panel,
    detail: path,
    row: 0,
    scroll: 0,
    focus: 'form',
    editing: null,
    dropdown: null,
  })
}

/** Out of a setting's detail, back on the row it was opened from. */
function back(panel: SettingsPanel, groups: readonly SettingGroup[]): PanelOutcome {
  const was = { ...panel, detail: null, editing: null, dropdown: null }
  const at = visibleItems(was, groups).findIndex(
    (one) => one.kind === 'setting' && one.setting.path === panel.detail,
  )
  return stay({ ...was, row: Math.max(0, at), scroll: 0 })
}

/**
 * A setting found by a search, on its own page: the group it lives in, the
 * project it is about, and the fold open where it is behind it.
 */
function goTo(panel: SettingsPanel, path: string, groups: readonly SettingGroup[]): PanelOutcome {
  for (const page of pagesOf(groups)) {
    for (const section of page.sections) {
      const setting = section.settings.find((one) => one.path === path)
      if (!setting) continue
      const there = {
        ...onPage(panel, page.id),
        scope: setting.scope ?? '',
        advanced: setting.advanced === true,
        focus: 'form' as const,
      }
      const at = visibleItems(there, groups).findIndex(
        (one) => one.kind === 'setting' && one.setting.path === path,
      )
      return stay({ ...there, row: Math.max(0, at) })
    }
  }
  return stay(panel)
}

/** The words a search did not find, handed to Tade, and the page closed so its answer is seen. */
function askTade(panel: SettingsPanel): PanelOutcome {
  return { panel, submit: true, choice: `${ASK_TADE}:${panel.search.trim()}` }
}

function chooseSuggestion(panel: SettingsPanel, path: string, value: string): PanelOutcome {
  return {
    panel: { ...panel, editing: null, dropdown: null, error: null },
    submit: true,
    choice: `suggest:${path}=${value}`,
  }
}

/** An act pressed: done, or asked once more first where it says to (`sure`). */
function acted(panel: SettingsPanel, setting: Setting): PanelOutcome {
  if (setting.type.kind !== 'act') return stay(panel)
  if (setting.type.sure !== '' && panel.confirm !== setting.path)
    return stay({ ...panel, confirm: setting.path, saved: null, error: null })
  return settle({ ...panel, confirm: null }, setting.path, '')
}

/** What a key does to the setting the keyboard is on. */
function operate(panel: SettingsPanel, setting: Setting, key: string | undefined): PanelOutcome {
  const type = setting.type
  switch (type.kind) {
    case 'act':
      return key === 'enter' || key === 'space' ? acted(panel, setting) : stay(panel)
    case 'flag':
      if (key === 'enter' || key === 'space' || key === 'left' || key === 'right') {
        return settle(panel, setting.path, setting.value === 'true' ? 'false' : 'true')
      }
      return stay(panel)
    case 'number': {
      if (key === 'left') return settle(panel, setting.path, stepped(setting, -1))
      if (key === 'right') return settle(panel, setting.path, stepped(setting, 1))
      if (key === 'enter')
        return stay({ ...panel, editing: { path: setting.path, text: setting.value } })
      return stay(panel)
    }
    case 'text':
    case 'hours':
      return key === 'enter' ? typeInto(panel, setting) : stay(panel)
    case 'key':
      return key === 'enter'
        ? stay({ ...panel, capture: { path: setting.path, key: null } })
        : stay(panel)
    case 'model':
      return key === 'enter'
        ? stay({ ...panel, dropdown: { path: setting.path, query: '', index: 0 } })
        : stay(panel)
    case 'choice': {
      if (usesDropdown(setting)) {
        return key === 'enter'
          ? stay({ ...panel, dropdown: { path: setting.path, query: '', index: 0 } })
          : stay(panel)
      }
      if (key === 'left' || key === 'right') {
        const at = Math.max(0, type.options.indexOf(setting.value || setting.fallback))
        const next =
          type.options[
            (at + (key === 'right' ? 1 : -1) + type.options.length) % type.options.length
          ]
        return next ? settle(panel, setting.path, next) : stay(panel)
      }
      return stay(panel)
    }
  }
}

export function settingsClick(
  panel: SettingsPanel,
  control: string,
  inputs: PanelInputs,
): PanelOutcome {
  const rows = visibleSettings(panel, inputs.settings ?? [])
  const groups = inputs.settings ?? []
  // Every click but one on the field already open is leaving that field, and
  // leaving a field saves it. Answered once here rather than in each of a
  // dozen cases below, so the next case anybody adds cannot forget it.
  const write =
    panel.editing && control !== `edit:${panel.editing.path}` ? leavingField(panel, rows) : null
  const outcome = clicked(panel, control, inputs, rows, groups)
  return write === null ? outcome : alsoWriting(panel, outcome, write)
}

/** The page's rows by path, as `underHand` finds one. */
const itemIds = (panel: SettingsPanel, groups: readonly SettingGroup[]) =>
  visibleItems(panel, groups).map((one) => ({
    id: one.kind === 'setting' ? one.setting.path : '',
  }))

/** The keyboard on the press that was clicked, where it is one the keys walk. */
function underHand(
  panel: SettingsPanel,
  presses: readonly { id: string }[],
  control: string,
): SettingsPanel {
  const at = presses.findIndex((press) => press.id === control)
  return at < 0 || panel.search ? panel : { ...panel, row: at, focus: 'form' }
}

function clicked(
  panel: SettingsPanel,
  control: string,
  inputs: PanelInputs,
  rows: readonly Setting[],
  groups: readonly SettingGroup[],
): PanelOutcome {
  const [verb, ...rest] = control.split(':')
  const arg = rest.join(':')
  const setting = rows.find((row) => row.path === arg.split('=')[0])
  // The away view's own controls, drawn under its switch on the Away page:
  // carried out by the subject that holds the listener, and the page stays.
  if (verb?.startsWith('away-')) return { panel, submit: true, choice: control }
  // A live link's Revoke, under Settings › Shares' switch: carried out by whoever keeps them.
  if (verb === 'share-revoke') return { panel, submit: true, choice: control }
  // Allow and Block under what a project's agents reached for: written by the settings wire.
  if (verb === 'reached-allow' || verb === 'reached-block')
    return { panel, submit: true, choice: control }
  // Change, Remove and Add on a project's links: carried out by its links' subject (`project-links.ts`).
  if (verb === 'link-change' || verb === 'link-remove' || verb === 'link-add')
    return { panel, submit: true, choice: control }
  // A group kept apart, made ordinary, or an account given or taken: the same subject's.
  if (verb?.startsWith('group-')) return { panel, submit: true, choice: control }
  switch (verb) {
    case 'done':
      return close
    case 'open-file':
      return { panel, submit: true, choice: 'open-file' }
    // A press puts the keyboard where the hand was, as Updates does below: left
    // behind, the next Enter pressed whatever row the keyboard was last on —
    // pi's sign-in, at the top of Accounts, after a click on Claude Code's.
    case 'account':
      return accountChoice(
        underHand(panel, inputs.accountActions ?? [], control),
        control,
        inputs.accountActions?.find((one) => one.id === control)?.folder,
      )
    case 'updates': {
      // Both the row and the button: clicking a button on a page of them
      // should put the keyboard where the click was, so the next Enter
      // presses what is under the hand.
      const at = (inputs.updateActions ?? []).findIndex((action) => action.id === control)
      const moved = {
        ...panel,
        saved: null,
        error: null,
        ...(at >= 0 ? { row: at, focus: 'form' as const } : {}),
      }
      return { panel: moved, submit: true, choice: control }
    }
    case LOOK_AGAIN:
      return { panel: { ...panel, saved: null, error: null }, submit: true, choice: LOOK_AGAIN }
    case 'search':
      return stay({ ...panel, focus: 'search' })
    case 'category':
      return stay({ ...onPage(panel, arg), focus: 'form' })
    case 'changed':
      return changedOnly(panel, !panel.changed)
    case 'fold':
      return stay({ ...panel, advanced: !panel.advanced, focus: 'form' })
    case 'detail':
      return detailOf(panel, arg)
    case 'back':
      return back(panel, groups)
    case 'reset':
      return setting ? settle(panel, setting.path, '') : stay(panel)
    case ASK_TADE:
      return askTade(panel)
    case 'go':
      return goTo(panel, arg, groups)
    // Which project or source the page is configuring. The page starts again at
    // its first row: the rows are a different one's, so the row the keyboard
    // was on is not a row any more.
    case 'scope':
      return stay({
        ...panel,
        scope: arg,
        row: 0,
        scroll: 0,
        focus: 'scopes',
        editing: null,
        dropdown: null,
      })
    case 'row': {
      const at = visibleItems(panel, groups).findIndex(
        (one) => one.kind === 'setting' && one.setting.path === arg,
      )
      return stay({ ...panel, row: Math.max(0, at), focus: 'form' })
    }
    case 'suggest': {
      const value = arg.split('=')[1]
      return setting && value !== undefined
        ? chooseSuggestion(
            {
              ...panel,
              row: visibleItems(panel, groups).findIndex(
                (one) => one.kind === 'setting' && one.setting.path === setting.path,
              ),
              focus: 'form',
            },
            setting.path,
            value,
          )
        : stay(panel)
    }
    case 'set': {
      const [path, value] = arg.split('=')
      return path !== undefined && value !== undefined ? settle(panel, path, value) : stay(panel)
    }
    case 'act':
      return setting
        ? acted(underHand(panel, itemIds(panel, groups), setting.path), setting)
        : stay(panel)
    case 'toggle':
      return setting
        ? settle(panel, setting.path, setting.value === 'true' ? 'false' : 'true')
        : stay(panel)
    case 'step': {
      const [path, delta] = arg.split('=')
      const target = rows.find((row) => row.path === path)
      if (!target || path === undefined) return stay(panel)
      return settle(panel, path, stepped(target, Number(delta)))
    }
    case 'edit':
      // Clicking into the field you are already typing in is not a reason to
      // start it again: the text you have put there is the text that stays.
      if (panel.editing?.path === setting?.path) return stay(panel)
      // Typing into a field is being on that setting: the line under it is its own.
      return setting
        ? typeInto(
            {
              ...panel,
              focus: 'form',
              row: Math.max(
                0,
                visibleItems(panel, groups).findIndex(
                  (one) => one.kind === 'setting' && one.setting.path === setting.path,
                ),
              ),
            },
            setting,
          )
        : stay(panel)
    case 'drop':
      return setting
        ? stay({
            ...panel,
            dropdown:
              panel.dropdown?.path === setting.path
                ? null
                : { path: setting.path, query: '', index: 0 },
          })
        : stay(panel)
    case 'choose':
      return panel.dropdown ? settle(panel, panel.dropdown.path, arg) : stay(panel)
    case 'capture':
      return setting ? stay({ ...panel, capture: { path: setting.path, key: null } }) : stay(panel)
    case 'capture-use':
      return panel.capture?.key ? settle(panel, panel.capture.path, panel.capture.key) : stay(panel)
    case 'capture-suggest':
      return panel.capture
        ? stay({ ...panel, capture: { ...panel.capture, key: arg } })
        : stay(panel)
    case 'capture-cancel':
      return stay({ ...panel, capture: null })
    default:
      // A click anywhere else in the panel closes what was open inside it.
      return stay({ ...panel, dropdown: null, editing: null })
  }
}
