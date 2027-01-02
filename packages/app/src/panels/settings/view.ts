import { visibleWidth } from '@earendil-works/pi-tui/dist/utils.js'
import type { Setting, SettingGroup } from '@tade/core'
import type { SuggestedSetting } from '@tade/core/model-suggestions'
import {
  cardOf,
  changedHere,
  KEY_CANNOT_CARRY,
  KEYS_AND_AGENTS,
  modelListSaid,
  printable,
  projectOverrides,
  providerTitle,
  settingLabel,
  windowUsed,
} from '@tade/core/pure'
import { BUMP_COUNT_WINDOW, bumpDetector } from '../../bump-history.ts'
import { type Hit, sameTarget, type Target } from '../../hits.ts'
import { blank, box, NO_POINTER, type Pointer, Row } from '../../ui.ts'
import { awayLines } from '../away/view.ts'
import { cap, padTo, sideWidth, withFocus, wrapTo } from '../cells.ts'
import type { PanelContext, PanelDrawing, SharesShown } from '../context.ts'
import { BAR, beside, column, type Line, panelSize, TWO_PANE, tabRow } from '../frame.ts'
import { accountActions, harnessesShown } from './accounts.ts'
import { bumpLines } from './bumps.ts'
import { connectLines, connectsHere } from './connect.ts'
import {
  capture,
  control,
  controlOf,
  fitsInline,
  optionsOf,
  settingsDropdown,
  spellsOut,
  valueTooWide,
} from './control.ts'
import { detailLines, detailTitle } from './detail.ts'
import { domainLines } from './domain.ts'
import { groupLines, isGroupCalled, isShownAs, linksLines } from './links.ts'
import { pageGroup, pagesOf } from './page.ts'
import { isOtherFolders, reachedLines } from './reached.ts'
import { scopeHere } from './scopes.ts'
import { drawSide } from './side.ts'
import {
  ACCOUNTS,
  ASK_TADE,
  type SettingsPanel,
  scopedHere,
  UPDATES,
  visibleItems,
  visibleSettings,
} from './state.ts'
import { drawUpdates } from './updates.ts'

// How the Settings panel is laid out: the categories down the side, the group
// you are on beside them, and every setting as a name and a control. What one
// control looks like is in `control.ts`, and the Updates page in `updates.ts`.

/** Columns kept blank between a setting's name and its control, at every width. */
const GAP = 2

/**
 * How a group's rows are laid out: what the name gets, what is left for the
 * control, and whether the two fit on one line at all.
 *
 * One layout for the whole group rather than one per row, because a column of
 * controls that each start somewhere else is the thing this panel was rebuilt
 * to stop. The name column is the longest name there is, and never more than
 * half of what there is, so a long name gives up columns rather than the
 * control it belongs to — and what is still too long is cut with an ellipsis,
 * which is what says a word was cut.
 */
export interface FormLayout {
  /** Columns the name gets, before the gap. */
  label: number
  /** Columns the control has, after the gap. */
  control: number
  /** What is said beside anything that waits for a restart; null where there is no room. */
  restart: string | null
  /** Columns that note takes, which a setting that does not wait may use. */
  note: number
  /** The control sits under its name, indented, rather than beside it. */
  stacked: boolean
}

export function formLayout(
  form: number,
  rows: readonly Setting[],
  labelOf: (setting: Setting) => string = (setting) => setting.title,
): FormLayout {
  const waits = rows.some((setting) => !setting.live)
  // Said in words where they fit, and as the mark alone where they do not:
  // that a setting waits for a restart is not something to leave out.
  const restart = !waits ? null : form >= 56 ? '↻ on restart' : form >= 22 ? '↻' : null
  const note = restart ? visibleWidth(restart) + 3 : 0
  // Measured on what will be drawn, which is not always the title: a list that
  // crosses projects says which project each row is about.
  const longest = Math.max(0, ...rows.map((setting) => visibleWidth(labelOf(setting))))
  const most = Math.max(8, Math.floor((form - 1 - GAP - note) / 2))
  const label = Math.max(8, Math.min(longest, most))
  const control = form - 1 - label - GAP - note
  if (control >= 16) return { label, control, restart, note, stacked: false }
  // Too narrow for two columns: the name takes the line and the control the
  // next one, which is the one shape that cannot overlap at any width.
  return {
    label: Math.max(4, form - 3 - (restart ? visibleWidth(restart) + 1 : 0)),
    control: Math.max(4, form - 4),
    restart,
    note: 0,
    stacked: true,
  }
}

/** What a control may use: its column, and the note's columns where it has no note. */
function roomFor(layout: FormLayout, setting: Setting): number {
  return layout.control + (setting.live ? layout.note : 0)
}

/**
 * Which of many the page is configuring — a project, an intake source — as a
 * tab each, under the word for them: the shape the projects along the top of
 * the window have, which is what somebody already knows how to use.
 *
 * The lead word is the group's own (`scoped.word`): `for` a project, the word
 * the Spend page's ranges use for this page over that one of them, and `from`
 * a source. Lit where the keyboard is on the selector, so walking into it with
 * ↑ shows which it is on.
 */
function scopeRow(
  panel: SettingsPanel,
  ctx: PanelContext,
  form: number,
  group: SettingGroup,
  chosen: string | null,
): Line[] {
  const scopes = group.scoped?.scopes ?? []
  if (scopes.length === 0) {
    return [
      new Row(form, ctx.skin)
        .space()
        .text(cap(group.scoped?.none ?? '', form - 2), ctx.skin.hint)
        .build(),
    ]
  }
  const pointer =
    panel.focus === 'scopes' ? withFocus(ctx.pointer, `scope:${chosen ?? ''}`) : ctx.pointer
  return tabRow(
    () => new Row(form, ctx.skin, pointer),
    ctx.skin,
    group.scoped?.word ?? '',
    scopes.map((one) => ({ id: one.id, label: one.title })),
    chosen ?? '',
    'scope',
    form,
  )
}

/** Whether the pointer is on this setting: its row, or any control of it. */
function onSetting(hover: Target | null, path: string): boolean {
  if (hover?.kind !== 'control') return false
  const arg = hover.id.split(':').slice(1).join(':')
  return arg === path || arg.startsWith(`${path}=`)
}

export function settings(panel: SettingsPanel, ctx: PanelContext): PanelDrawing {
  const { skin } = ctx
  // The room there is, never a number somebody typed: it used to stop at
  // twenty-eight rows however tall the terminal, which is where "the Settings
  // window is too small" came from.
  const { width, height, inner, rows: tall } = panelSize(ctx, { max: TWO_PANE })
  // Each side keeps a column for its own bar, so the two are the same object
  // the rest of the window uses and the text never runs under one.
  const side = sideWidth(inner) + BAR
  const names = side - BAR
  const form = inner - side - 1 - BAR
  const pointer = ctx.pointer
  const plain = (text: string) => text

  // ── the side: search, the Changed filter, the five groups and Tade itself ──
  const aside = drawSide(panel, ctx, names)

  // ── the head of the form: the heading, and then the settings ──
  const page = pageGroup(panel.category, ctx.settings)
  const items = visibleItems(panel, ctx.settings)
  const own = panel.search === '' && !panel.changed && panel.detail === null
  const found = items.filter((one) => one.kind === 'setting').length
  const heading = new Row(form, skin, pointer).space()
  if (panel.detail !== null) {
    // Where it lives, then what it is: `Projects › What agents push`.
    const [where, what] = detailTitle(panel.detail, ctx.settings)
    if (where) heading.text(`${where} › `, skin.hint)
    heading.text(cap(what, form - 4), skin.brand)
    if (form >= 40)
      heading.right((r) => r.text('esc back', skin.hint, { kind: 'control', id: 'back' }).space())
  } else if (panel.search) {
    const many = `${found} setting${found === 1 ? '' : 's'}`
    heading.text(found === 0 ? 'Nothing' : many, skin.brand)
    heading.text(
      cap(` for “${panel.search}”${found > 1 ? ' — best first' : ''}`, form - 14),
      skin.hint,
    )
  } else if (panel.changed) {
    heading.text(`${found} changed`, skin.brand)
    heading.text(cap(' — not at their default, wherever each lives', form - 14), skin.hint)
  } else {
    const title =
      panel.category === ACCOUNTS
        ? 'Accounts'
        : panel.category === UPDATES
          ? 'Updates'
          : (page?.title ?? '')
    heading.text(cap(title, form - 2), skin.brand)
    const question = page?.question
    if (question && form - visibleWidth(title) >= visibleWidth(question) + 6)
      heading.right((r) => r.text(question, skin.hint).space())
  }
  const formHead: Line[] = [heading.build()]
  // The group's summary card: the state that matters, the safety rows always
  // among it, on one line the width of the form (settings redesign §3, §4).
  if (own && page) {
    const card = cardOf(page)
      .map((line) => (line.label === '' ? line.said : `${line.label} ${line.said}`))
      .join(' · ')
    if (card !== '')
      formHead.push(
        blank(form),
        new Row(form, skin)
          .space()
          .text(skin.surface(` ${cap(card, form - 4)} `))
          .build(),
      )
  }
  // A page that is one of many — Projects, Intake — is one at a time, and which
  // one is a row of them above the form: the shape the projects along the top
  // of the window have, and in the head rather than in the body so that it is
  // still on screen when you have scrolled down to that project's checks.
  const scoped = scopedHere(panel, ctx.settings)
  const chosen = scoped ? scopeHere(panel.scope, scoped.id, ctx.settings) : null
  if (scoped) formHead.push(...scopeRow(panel, ctx, form, scoped, chosen))
  // A heading and then the settings. What a group is about is still written
  // down — `about` is half of what the search box matches on, and `tade
  // config` reads it — but three lines of prose over every page, saying what
  // the heading and the controls under it already say, is the paragraph this
  // panel was asked to stop drawing.
  formHead.push(blank(form))

  // ── the form ──
  const rows = visibleSettings(panel, ctx.settings)
  // Which project a row is about, on the one page that crosses them: a search
  // finds three settings called Brief, and a page of three identical names is
  // a page nobody can use. The Projects page itself says it once, above.
  const labelOf = (setting: Setting) =>
    own || setting.scope === undefined ? setting.title : settingLabel(setting)
  const layout = formLayout(form, rows, labelOf)
  const body: { text: string; hits: Hit[] }[] = []
  /** Where the focused setting's lines begin and end, so it is kept in view. */
  let focusFrom = 0
  let focusTo = 0
  /**
   * Where a dropdown would open — the line under its control, and its column —
   * and the setting it is the list of. One answer, from the pass that drew the
   * row: the list was drawn for the row the *keyboard* was on, so clicking a
   * Harness radio and then the Model field under it dropped the harnesses.
   */
  let anchor: { line: number; col: number; setting: Setting } | null = null

  if (panel.category === ACCOUNTS && own) {
    const ownOff = ctx.ownOff === true
    const actions = accountActions(ctx.accounts, ownOff)
    const focused = panel.focus === 'form' ? (actions[panel.row]?.id ?? null) : null
    const named = Math.min(22, Math.max(6, form - 30))
    /** The last line that was a row of buttons, so two never end up touching. */
    let lastButtons = -2
    // Buttons for one account, or for its harness when `account` is undefined,
    // laid out on as many rows as they need — with a blank line between two
    // rows of them, wherever they come from. A button is a label on its own
    // painted ground, so two rows with nothing between are one block of
    // colour: the gap is the same column that separates them sideways, going
    // down instead.
    const buttons = (harness: string, account: string | null | undefined) => {
      const mine = actions.filter(
        (action) =>
          action.harness === harness &&
          (account === undefined ? action.account === undefined : action.account === account),
      )
      if (mine.length === 0) return
      let row = new Row(form, skin, withFocus(pointer, focused)).space(3)
      let holds: string[] = []
      const put = () => {
        if (lastButtons === body.length - 1) body.push(blank(form))
        // Where the focused button ended up, read after the gap rather than
        // before it: a line counted before one is inserted is the line above.
        if (focused !== null && holds.includes(focused)) {
          focusFrom = body.length
          focusTo = body.length
        }
        body.push(row.build())
        lastButtons = body.length - 1
        holds = []
      }
      for (const action of mine) {
        const label =
          panel.removing === action.id
            ? 'Removing…'
            : panel.confirm === action.id
              ? 'Press again to remove'
              : action.label
        const width = visibleWidth(label) + 3
        if (row.used + width > form - 1 && row.used > 3) {
          put()
          row = new Row(form, skin, withFocus(pointer, focused)).space(3)
        }
        holds.push(action.id)
        row.button(
          label,
          { kind: 'control', id: action.id },
          action.danger ? 'danger' : account === undefined ? 'add' : undefined,
        )
        row.space()
      }
      put()
    }
    // What an act said, whole, where the foot's one line would cut it: what
    // still runs as the own sign-in, and how to move each, is a list.
    const told = panel.error ?? panel.saved
    if (told && visibleWidth(told) > form - 4) {
      for (const line of wrapTo(told, form - 2, 40))
        body.push(
          new Row(form, skin)
            .space()
            .text(line, panel.error ? skin.waiting : skin.hint)
            .build(),
        )
      body.push(blank(form))
    }
    const harnesses = harnessesShown(ctx.accounts, ownOff)
    for (const harness of harnesses) {
      // Headed as your sign-ins, never by the harness: there is one, and which
      // it is is Tade's business, not the person's.
      const title = 'Your sign-ins'
      body.push(
        new Row(form, skin)
          .space()
          .text(cap(title, form - 2), skin.brand)
          .build(),
      )
      const mine = ctx.accounts.filter((one) => one.harness === harness)
      for (const one of mine) {
        const status = one.status.signedIn
          ? [
              one.kind === 'endpoint'
                ? `● custom endpoint · ${one.endpoint ?? ''}`
                : one.kind === 'api-key'
                  ? `● ${providerTitle(one.whose ?? 'anthropic')} · API key`
                  : `● ${one.status.who ?? 'signed in'}${one.status.plan ? ` · ${one.status.plan}` : ''}`,
              one.limits?.windows[0] ? windowUsed(one.limits.windows[0]) : null,
              one.agents > 0 ? `${one.agents} agent${one.agents === 1 ? '' : 's'}` : null,
            ]
              .filter(Boolean)
              .join(' · ')
          : `○ ${one.status.problem ?? 'not signed in'}`
        body.push(
          new Row(form, skin)
            .space()
            .text(one.forNewAgents ? '▸ ' : '  ', skin.you)
            .text(padTo(cap(one.name ?? one.ownName ?? 'its own sign-in', named), named))
            .text(cap(status, form - named - 5), one.status.signedIn ? skin.done : skin.hint)
            .build(),
        )
        // Which projects run as it whatever the machine says: remembered per
        // project (`projects.<name>.accounts`), and set on its Projects page.
        // And the orchestrator, where there is another sign-in it could be on.
        const whose = [
          one.folder ? `in ${one.folder}` : '',
          // Which projects it may carry, worked out from the rules (`carriesSaid`).
          one.carries ? `projects: ${one.carries}` : '',
          one.kind === 'api-key' ? KEY_CANNOT_CARRY : '',
          one.projects && one.projects.length > 0 ? `new agents in ${one.projects.join(', ')}` : '',
          one.forOrchestrator && mine.length > 1 ? 'the orchestrator' : '',
          one.models ? printable(modelListSaid(one.models, ctx.now)) : '',
        ].filter((part) => part !== '')
        if (whose.length > 0) {
          const said = whose.join(' · ')
          for (const line of wrapTo(said, form - named - 5, 2)) {
            body.push(
              new Row(form, skin)
                .space(named + 3)
                .text(line, skin.hint)
                .build(),
            )
          }
        }
        // Not installed comes with what would install it here — this
        // machine's line, the one setup offers — or why nothing here can.
        if (one.install) {
          const how = 'command' in one.install ? one.install.command : one.install.cannot
          for (const line of wrapTo(how, form - named - 5, 3)) {
            body.push(
              new Row(form, skin)
                .space(named + 3)
                .text(line, skin.hint)
                .build(),
            )
          }
        }
        buttons(harness, one.name)
      }
      buttons(harness, undefined)
      if (ctx.ownUsed) {
        body.push(blank(form))
        for (const line of wrapTo(ctx.ownUsed, form - 4, 6))
          body.push(new Row(form, skin).space(3).text(line, skin.hint).build())
      }
      const why = mine.find((one) => !one.canAdd)?.why
      if (why) {
        for (const line of wrapTo(`${why.charAt(0).toUpperCase()}${why.slice(1)}.`, form - 4, 2)) {
          body.push(new Row(form, skin).space(3).text(line, skin.hint).build())
        }
      }
      body.push(blank(form))
    }
    if (ctx.accounts.length === 0 && !ownOff)
      for (const line of wrapTo('Asking who is signed in…', form - 2, 4)) {
        body.push(new Row(form, skin).space().text(line, skin.hint).build())
      }
    // Where somebody decides which sign-in agents run as, and adds one with a
    // key: whichever it is, an agent runs as you and can read what Tade keeps.
    else
      for (const line of wrapTo(KEYS_AND_AGENTS, form - 4, 4)) {
        body.push(new Row(form, skin).space().text(line, skin.hint).build())
      }
  } else if (panel.category === UPDATES && own) {
    drawUpdates(panel, ctx, form, body, (from, to) => {
      focusFrom = from
      focusTo = to
    })
  } else if (rows.length === 0 && !scoped && panel.changed) {
    body.push(
      new Row(form, skin)
        .space()
        .text(cap('Everything is at its default.', form - 2), skin.hint)
        .build(),
    )
  } else if (rows.length === 0 && !scoped && !panel.search && panel.detail === null) {
    body.push(
      new Row(form, skin)
        .space()
        .text(cap('Nothing here.', form - 2), skin.hint)
        .build(),
    )
  }
  // One setting's detail: what it means, its default, who may change it, its
  // history and where it is in the file — under its control and every
  // project's own answer, which are the rows below.
  const detailed = panel.detail !== null ? detailLines(panel.detail, ctx, form) : null
  // Nothing is said on a page of many with none of them there: the selector
  // has already said it, in the words that are true of it rather than in the
  // ones about a search.

  /** Whether the bumps' own heading has been said: their fires are counted over a week. */
  let bumpsSaid = false
  items.forEach((item, at) => {
    const focusedItem = panel.focus === 'form' && at === panel.row
    if (item.kind !== 'setting') {
      const drawn = otherItem(item, focusedItem, ctx, form)
      if (focusedItem) {
        focusFrom = body.length
        focusTo = body.length + drawn.length - 1
      }
      body.push(...drawn)
      return
    }
    const setting = item.setting
    const previous = items[at - 1]
    const before = previous?.kind === 'setting' ? previous.setting : undefined
    // A heading where the kind of row changes — the groups a page holds, the
    // away view's capabilities under what they are of — and nothing where it
    // does not: a page is a heading and then controls.
    if (own && item.heading !== null) {
      if (body.length > 0) body.push(blank(form))
      body.push(
        new Row(form, skin)
          .space()
          .text(cap(item.heading.toUpperCase(), form - 2), skin.label)
          .build(),
      )
    }
    const detector = own ? bumpDetector(setting) : null
    if (detector && !bumpsSaid) {
      bumpsSaid = true
      body.push(
        new Row(form, skin)
          .space()
          .text(cap(BUMP_COUNT_WINDOW, form - 2), skin.label)
          .build(),
      )
    } else if (
      own &&
      !detector &&
      setting.section !== undefined &&
      setting.section !== before?.section
    ) {
      const section = cap(setting.section.toUpperCase(), form - 2)
      body.push(new Row(form, skin).space().text(section, skin.label).build())
    }
    // In a setting's detail, the machine's row is headed `Machine` and each
    // project's under `Projects`, named by the project rather than the title.
    if (panel.detail !== null && at === 0 && setting.scope !== undefined) {
      body.push(new Row(form, skin).space().text('PROJECTS', skin.label).build())
    } else if (
      panel.detail !== null &&
      setting.scope !== undefined &&
      before?.scope === undefined
    ) {
      body.push(new Row(form, skin).space().text('PROJECTS', skin.label).build())
    }
    const focused = focusedItem
    // The focused row's control is drawn as though pointed at, so the keyboard
    // and the pointer say the same thing — the row's own light comes from the
    // real pointer, never from this.
    const keys = focused ? withFocus(pointer, controlOf(setting)) : pointer
    const rowTarget = { kind: 'control' as const, id: `row:${setting.path}` }
    const pointed = onSetting(pointer.hover, setting.path)
    const band = focused ? skin.selected : pointed ? skin.hovered : null
    const lines: { text: string; hits: Hit[] }[] = []
    const restart = !setting.live && layout.restart ? layout.restart : null

    // Clicking anywhere on a setting — any line of it, not only the one its
    // name is on — puts the keyboard on it, laid under its controls so a click
    // still presses what it is on. Applied to every line the setting has once
    // they are all built, because the band marks all of them and a band that is
    // only clickable along its first row is a target that lies about its size.
    const wholeRow = (built: { text: string; hits: Hit[] }) => ({
      text: built.text,
      hits: [{ row: 0, from: 0, to: form - 1, target: rowTarget }, ...built.hits],
    })
    /**
     * A line of the setting you are on, begun the way the first one is: the
     * marker, then the indent it would have had.
     *
     * A setting is as many lines as it needs — its radios, the sentence under
     * it, the meter beside the microphone — and the band that marks it covers
     * all of them, so the bar down its left has to as well. Marking only the
     * first line left a band that stopped a third of the way down the row it
     * was marking, which reads as a drawing that went wrong rather than as one
     * row picked out. The column is taken whether or not the setting is the
     * one you are on, so nothing moves sideways as the keyboard walks down.
     */
    const beneath = (indent: number, pointerOf: Pointer = keys) =>
      new Row(form, skin, pointerOf).marker(focused).space(indent - 1)
    // A short list of options is radios, and where they would not fit beside
    // the name they go under it, one to a line, rather than off the edge.
    // Beside the control: the ● that says it is not at its default, and — for
    // a setting a project can answer for itself — which projects do, drawn
    // beside the machine's value rather than as a second copy of the row. The
    // control gives up the columns they take, so neither is ever cut off.
    const differ =
      own && setting.scope === undefined ? projectOverrides(setting.path, ctx.settings) : []
    const changed = changedHere(setting)
    const aside = form >= 72 ? (differAside(differ) ?? answeredAside(setting, panel)) : null
    const clears = aside !== null && setting.answered?.from === 'project'
    const marks = aside ? visibleWidth(aside) + 4 : changed ? 3 : 0
    const room = Math.max(
      4,
      (layout.stacked ? layout.control : roomFor(layout, setting)) - (layout.stacked ? 0 : marks),
    )
    const beside = !layout.stacked && fitsInline(setting, room)

    const line = new Row(form, skin, keys)
    line.marker(focused, rowTarget)
    const named =
      panel.detail !== null && setting.scope !== undefined ? setting.scope : labelOf(setting)
    line.text(padTo(named, layout.label), focused || pointed ? skin.you : plain, rowTarget)
    let controlCol = line.used + GAP
    if (beside) {
      line.space(GAP)
      controlCol = line.used
      control(line, setting, panel, ctx, room)
    }
    if (restart || changed || aside) {
      line.right((r) => {
        if (aside) {
          if (setting.answered === undefined || changed) r.text('● ', skin.done)
          r.text(aside, skin.hint, {
            kind: 'control',
            id: `${clears ? 'reset' : 'detail'}:${setting.path}`,
          })
          r.space()
        } else if (changed) r.text('●', skin.done).space()
        if (restart) r.text(restart, skin.hint).space()
      })
    }
    lines.push(line.build())
    if (!beside) {
      if (spellsOut(setting)) {
        for (const option of optionsOf(setting)) {
          lines.push(
            beneath(3)
              .option(option.on, cap(option.label, form - 10), {
                kind: 'control',
                id: `set:${setting.path}=${option.value}`,
              })
              .build(),
          )
        }
      } else {
        const stacked = beneath(3)
        controlCol = stacked.used
        control(stacked, setting, panel, ctx, Math.max(4, form - 4))
        lines.push(stacked.build())
      }
    }
    const suggestions = (setting as SuggestedSetting).suggestions
    if (suggestions && !panel.search) {
      const detail = (text: string) => {
        for (const piece of wrapTo(printable(text), Math.max(4, form - 5), 3))
          lines.push(beneath(3, pointer).text(piece, skin.hint).build())
      }
      if (suggestions.current !== setting.value) detail(`Current: ${suggestions.current}`)
      detail(suggestions.note)
      suggestions.choices.forEach((one, index) => {
        const target = { kind: 'control' as const, id: `suggest:${setting.path}=${one.value}` }
        const label = `${index + 1} Use ${printable(one.value.replace(/^openrouter\//, ''))}`
        lines.push(
          beneath(3, pointer)
            .button(cap(label, form - 8), target)
            .build(),
        )
        detail(`${one.figures} · ${one.reason}`)
      })
    }
    const listOpen = panel.dropdown?.path === setting.path
    if (listOpen) anchor = { line: body.length + lines.length - 1, col: controlCol, setting }
    // The sentence under a setting, for the one you are on.
    // A value wider than its field is written out here instead of what the
    // setting means: on a page of options and values, the one you cannot read
    // is worth more than the sentence you have already read.
    const wide = valueTooWide(setting, panel, beside ? room : Math.max(4, form - 4))
    const searched = panel.search !== '' || panel.changed
    if (panel.detail === null && !listOpen && (focused || searched || detector !== null)) {
      const history = ctx.bumpHistory
      const fires =
        history && history !== 'unavailable' && detector ? (history.counts[detector] ?? 0) : '—'
      // Found by a search or the filter, a row says where it lives, which is
      // where enter takes it; the one you are on says what it means as well.
      const where = searched ? settingWhere(setting, ctx.settings) : ''
      const means = setting.short ?? setting.means
      const description = !searched ? means : focused ? `${where} — ${means}` : where
      const note = wide
        ? { mark: '', text: wide, tone: skin.hint }
        : {
            mark: '',
            text: detector ? `${fires} · ${description}` : description,
            tone: skin.hint,
          }
      // Said under the control where that leaves it room to be read, and
      // under the name where it does not.
      const aligned = 1 + layout.label + GAP
      const indent = !detector && !layout.stacked && form - aligned >= 32 ? aligned : 3
      const room = form - indent - 1 - (note.mark ? 2 : 0)
      // A sentence is cut at two lines. A value takes the lines it takes,
      // because a value cut short is the thing this is here to stop — eight
      // of them at the outside, which is a seventy-character DSN written out
      // in a terminal too narrow to be using anyway, and past that `wrapTo`
      // marks what it left off rather than dropping it quietly.
      wrapTo(note.text, room, wide ? 8 : 2).forEach((piece, i) => {
        const r = beneath(indent, NO_POINTER)
        if (note.mark) r.text(i === 0 ? note.mark : ' ', note.tone).space()
        lines.push(r.text(piece, skin.hint).build())
      })
    }
    // Where a project's value comes from, for the row you are on, and what pressing an act
    // or moving a project between groups would change, before anybody presses it.
    if (focused && panel.detail === null && !listOpen) {
      const under = (text: string, most: number) => {
        for (const piece of wrapTo(printable(text), Math.max(4, form - 5), most))
          lines.push(beneath(3, NO_POINTER).text(piece, skin.hint).build())
      }
      if (setting.answered) under(answeredSays(setting.answered), 2)
      if (setting.says) {
        under(`${setting.says.name}:`, 1)
        for (const line of setting.says.lines) under(`  ${line}`, 4)
      }
    }
    // The row under every setting, which belongs to that setting: the band
    // covers it, clicking it lands on the setting, and the marker runs down it.
    //
    // There has always been a clear line between one setting and the next —
    // almost every control here is a knob on its own painted ground, so two
    // with nothing between them run into one block of colour. What changed is
    // whose line it is. As nobody's, every setting was one row tall: a
    // target the height of a line of text, which is what "the fields and
    // switches are hard to hit" was about after two reworks of what the page
    // *said*. As the setting's own it is two, and the page is drawn exactly as
    // it was.
    lines.push(beneath(1, NO_POINTER).build())
    if (focused) {
      focusFrom = body.length
      focusTo = body.length + lines.length - 1
    }
    for (const own of lines) {
      const built = wholeRow(own)
      body.push(band ? { text: band(built.text), hits: built.hits } : built)
    }
    // What the switch just turned on, under it: the code, its link, how to use
    // them and the devices — the away panel's own lines (`awayLines`), never a
    // second drawing of them. Outside the row's band, so the code is drawn on
    // the page's own ground, which is the ground it was made to scan against.
    const away = ctx.away
    if (setting.path === 'surfaces.web.enabled' && away && (away.listening || away.problem)) {
      body.push(...awayLines(away, ctx, form), blank(form))
    }
    // And under shares' switch, every live link with a Revoke each: what was
    // handed out is decided where the switch is (`sharesLines`).
    if (setting.path === 'shares.enabled' && ctx.shares) {
      body.push(...sharesLines(ctx.shares, ctx, form), blank(form))
    }
    // And under a project's name, its links: each account with its model and thinking, Change,
    // Remove and Add, as away's project page lists them (`links.ts`).
    const linksOf = isShownAs(setting.path)
    if (linksOf !== null && ctx.projectLinks?.project === linksOf) {
      body.push(...linksLines(ctx.projectLinks, ctx, form), blank(form))
    }
    // And under a group's name, whether it is kept apart and whose accounts carry it (`groupLines`).
    const groupOf = isGroupCalled(setting.path)
    if (groupOf !== null && ctx.groupShown?.group === groupOf) {
      body.push(...groupLines(ctx.groupShown, ctx, form), blank(form))
    }
    // And under a linked project's Other folders, what its agents reached for, with Allow and Block.
    const reachedBy = isOtherFolders(setting.path)
    if (reachedBy !== null && ctx.folderReports) {
      const blocking = (setting.value || setting.fallback) === 'block'
      body.push(...reachedLines(ctx.folderReports, reachedBy, blocking, ctx, form), blank(form))
    }
    // And under the public name, the records it needs — the look `tade host
    // domain` prints, on the same ground, for the same reason.
    if (setting.path === 'surfaces.web.public' && ctx.domain) {
      body.push(...domainLines(ctx.domain, ctx, form), blank(form))
    }
    // And under the switch every source is behind, on the page of a source
    // the guided pages connect, where they are — which nothing else on this
    // machine said (`connect.ts`).
    if (setting.path === 'surfaces.intake.enabled' && ctx.connect && connectsHere(chosen)) {
      body.push(...connectLines(ctx.connect, chosen, ctx, form), blank(form))
    }
  })

  if (own && panel.advanced && rows.some((one) => bumpDetector(one) !== null))
    body.push(blank(form), ...bumpLines(ctx, form, rows))
  if (detailed) body.push(blank(form), ...detailed)

  // ── the foot of the form ──
  const foot = new Row(form, skin, pointer).space()
  if (panel.error) foot.text(cap(`▲ ${panel.error}`, form - 2), skin.waiting)
  else if (panel.saved) foot.text('● ', skin.done).text(cap(panel.saved, form - 4), skin.hint)
  else foot.text('● ', skin.done).text(cap(`not default · ${keysSaid(panel)}`, form - 4), skin.hint)
  const buttons = new Row(form, skin, pointer).right((r) => {
    if (form >= 32) r.button('Open config.yaml', { kind: 'control', id: 'open-file' }).space()
    r.button('Done', { kind: 'control', id: 'done' }, 'primary').space()
  })

  // ── the two of them, each with its own bar ──
  // The form is the window's own scroll area, so the wheel, the bar and a page
  // key are the one move the rest of Tade makes. It follows the setting the
  // keyboard is on while you walk it and stops the moment you scroll it
  // yourself — which is the whole of what was wrong here: with nothing to
  // scroll, the wheel over the page was answered by pressing the down key, so
  // it moved the selection a setting at a time and jumped over the ones
  // between.
  const left = column(
    {
      head: [...aside.head, blank(names)],
      body: {
        lines: aside.lines,
        width: names,
        scroll: panel.listScroll,
        chosen: aside.chosen,
        area: 'panel-side',
      },
      rows: tall,
    },
    ctx,
  )
  const right = column(
    {
      head: formHead,
      body: {
        lines: body,
        width: form,
        scroll: panel.scroll,
        chosen: panel.following ? { from: focusFrom, to: focusTo } : null,
      },
      foot: [foot.build(), buttons.build()],
      rows: tall,
    },
    ctx,
  )
  const lines = beside(left.rows, right.rows, side, skin)

  const popups: PanelDrawing['popups'] = []
  if (anchor !== null) {
    const { line, col, setting } = anchor as { line: number; col: number; setting: Setting }
    const room = Math.max(1, tall - formHead.length - 2)
    const at = line - right.offset
    if (at >= 0 && at < room) {
      const listWidth = Math.min(46, Math.max(24, inner - 2))
      const list = settingsDropdown(panel, setting, ctx, listWidth)
      const under = 1 + formHead.length + at + 1
      popups.push({
        drawn: list,
        // Under its control where the list fits below it, and over it where
        // it does not: a list that opens off the bottom of the panel is a
        // list with its far end on the window behind.
        row:
          under + list.rows.length <= height - 1
            ? under
            : Math.max(1, under - 1 - list.rows.length),
        col: Math.max(1, Math.min(1 + side + 1 + col, width - listWidth - 1)),
      })
    }
  }

  if (panel.capture) {
    const asked = capture(panel, ctx)
    const askedWidth = Math.max(0, ...asked.rows.map((row) => visibleWidth(row)))
    popups.push({
      drawn: asked,
      row: 3,
      col: Math.max(0, Math.floor((width - askedWidth) / 2)),
    })
  }
  // The file it writes, in the border, while the border has room for it: a
  // corner longer than the box it is drawn in is a box that is not its width.
  const said = `${ctx.configPath} · esc`
  const corner = visibleWidth(said) + visibleWidth(' Settings ') + 6 <= width ? said : 'esc'
  return {
    panel: box('Settings', lines, width, skin, { corner }),
    popups,
  }
}

/** The keys the page answers to, said under it, for what is open now. */
function keysSaid(panel: SettingsPanel): string {
  if (panel.detail !== null) return '←→ choose · enter set · r reset to default · esc back'
  if (panel.search) return '↑↓ choose · enter go to it · esc clear'
  return `enter edit · ? meaning · / search · c ${panel.changed ? 'all' : 'changed'}`
}

/** Which projects answer a machine setting for themselves, as said beside its row: `2 projects: never ›`. */
function differAside(differ: readonly Setting[]): string | null {
  if (differ.length === 0) return null
  const values = new Set(differ.map((one) => one.value || one.fallback))
  const what = values.size === 1 ? `: ${[...values][0]}` : ' differ'
  const who = differ.length === 1 ? (differ[0]?.scope ?? '1 project') : `${differ.length} projects`
  return `${who}${what} ›`
}

/** Who answers a project's row, beside it: `Client A group`, or its own, which a press clears. */
function answeredAside(setting: Setting, panel: SettingsPanel): string | null {
  if (!setting.answered || panel.detail !== null || panel.changed || panel.search !== '')
    return null
  const { by, from } = setting.answered
  return from === 'project' ? `${by} · ↺ reset` : by.replace(/^the /, '')
}

/** The same in a sentence, for the row you are on, with how to give its own answer up. */
function answeredSays({ by, under, from }: NonNullable<Setting['answered']>): string {
  return from === 'project' ? `From ${by}. r resets it, and ${under} answers.` : `From ${by}.`
}

/** Where a row found by a search lives: `This machine › Journal`. */
function settingWhere(setting: Setting, groups: readonly SettingGroup[]): string {
  for (const page of pagesOf(groups))
    for (const section of page.sections)
      if (section.settings.some((row) => row.path === setting.path))
        return section.title === page.title ? page.title : `${page.title} › ${section.title}`
  return ''
}

/** The fold, a page reached from this one, or the offer to ask: one line each and the row under it. */
function otherItem(
  item: Exclude<ReturnType<typeof visibleItems>[number], { kind: 'setting' }>,
  focused: boolean,
  ctx: PanelContext,
  form: number,
): Line[] {
  const { skin, pointer } = ctx
  const target: Target =
    item.kind === 'fold'
      ? { kind: 'control', id: 'fold' }
      : item.kind === 'link'
        ? { kind: 'control', id: `category:${item.to}` }
        : { kind: 'control', id: ASK_TADE }
  const pointed = sameTarget(pointer.hover, target)
  const lit = focused || pointed
  const row = new Row(form, skin, pointer).marker(focused, target)
  const out: Line[] = []
  if (item.kind === 'fold') {
    out.push(blank(form))
    row.text(
      `${item.open ? '▾' : '▸'} Advanced · ${item.count}`,
      lit ? skin.you : skin.hint,
      target,
    )
    if (!item.open) row.space(3).text(cap(item.names, Math.max(0, form - 20)), skin.hint, target)
  } else if (item.kind === 'link') {
    row.text(`${item.title} ›`, lit ? skin.you : skin.link, target)
  } else {
    out.push(
      blank(form),
      new Row(form, skin)
        .space()
        .text('─'.repeat(Math.max(0, Math.min(72, form - 3))), skin.chrome)
        .build(),
    )
    row.text(item.none ? 'Nothing matches.' : 'Not it?', skin.hint).space(2)
    row.text('Ask Tade', lit ? skin.you : skin.brand, target)
    row.text(
      cap(' — it reads every setting and says which', Math.max(0, form - 22)),
      skin.hint,
      target,
    )
  }
  const whole = (line: Line): Line => ({
    text: focused ? skin.selected(line.text) : pointed ? skin.hovered(line.text) : line.text,
    hits: [{ row: 0, from: 0, to: form - 1, target }, ...line.hits],
  })
  out.push(whole(row.build()), whole(new Row(form, skin).marker(focused, target).build()))
  return out
}

/** Every live link, newest first: what it opens, how long it lasts, and a Revoke. */
function sharesLines(shares: readonly SharesShown[], ctx: PanelContext, width: number): Line[] {
  const { skin, pointer } = ctx
  if (shares.length === 0) {
    return [
      new Row(width, skin, pointer).space(3).text('Nothing is shared now.', skin.hint).build(),
    ]
  }
  return [...shares].reverse().map((one) => {
    const left = one.daysLeft < 1 ? 'under a day' : `${one.daysLeft}d`
    const said = `${left} · ${one.comments ? 'read and comment' : 'read only'}${one.waiting > 0 ? ` · ${one.waiting} waiting` : ''}`
    return new Row(width, skin, pointer)
      .space(3)
      .text(cap(one.title, Math.max(8, width - said.length - 16)))
      .text(`  ${said}`, skin.hint)
      .right((r) => {
        r.button('Revoke', { kind: 'control', id: `share-revoke:${one.id}` }).space()
      })
      .build()
  })
}
