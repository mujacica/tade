import { NEW_AGENT, TADE } from '@tade/core/pure'
import { isAction } from '../commands.ts'
import type { Frame, ThreadsFacts } from '../frame.ts'
import { type Hit, rowHit, shift, type Target } from '../hits.ts'
import { type AppState, boxDraft, somethingTyped } from '../model.ts'
import type { Skin } from '../skin.ts'
import { blank, type Drawn, fit, type Pointer, Row } from '../ui.ts'
import { widthOf } from '../width.ts'
import { calledName, goesTo } from './channel-stream.ts'
import { ownerShown } from './owner-marks.ts'
import { lineMenu } from './slash-menu.ts'
import { shortened, wrapWords } from './text.ts'
import { DRAFT_MODEL, THREADS_ACTIONS } from './threads.ts'

// The box at the foot of a channel and of an open thread: where you write there.
//
// It is always drawn while its channel or thread is, saying what writing in it does, and the
// window's own line below stays the orchestrator's (`view/line.ts`): no two boxes claim the same
// words. What is half written is each box's own (`AppState.boxes`). One of them has the cursor:
// its border is lit, its foot says what enter does, and the rest say the key that gets there.
//
// Pure, like every region.

/** A pane shorter than this has a rule over the words rather than a border round them. */
const SHORT = 9

/** The columns a box's words have, in a pane this wide: its border either side. */
export const boxInner = (width: number): number => Math.max(4, width - 2)

interface Goes {
  /** `To Tade`, `To ci-cache`: whom the words in it ask, as they are. */
  who: string
  /** Somebody is asked: anything else is not sent. */
  asks: boolean
  /** Why it would not go as written: a name nobody has, or somebody who may not answer there. */
  trouble: string | null
  /** What a new agent it asks would run on. */
  model: { label: string; target: Target } | null
}

/** Said where the orchestrator a channel was given to is no longer there. */
const NOBODY_ANSWERS = 'Nobody answers here: /owner says whose the channel is'

/** Whose the channel or the thread `key` is; undefined for Tade's own. */
const ownerOf = (key: string, facts: ThreadsFacts | null): string | undefined =>
  key.startsWith('channel:')
    ? facts?.area.channels.find((one) => one.key === key)?.owner
    : facts?.owners?.of.get(key)

/** Whom what is typed in the box with the cursor asks: worked out from the words as they are. */
function goesIn(key: string, state: AppState, frame: Frame, facts: ThreadsFacts | null): Goes {
  const typed = state.dictation ?? ''
  const owner = ownerOf(key, facts)
  const going = goesTo(typed, frame.input?.quoted, frame.askable, facts, owner)
  const { ids, to } = going
  const gone = facts && ids.includes(owner ?? TADE) ? ownerShown(facts, owner)?.gone : false
  const trouble = going.trouble ?? (gone ? NOBODY_ANSWERS : null)
  // The window's own act asks nobody, and a skill the same: only its name says which.
  if (isAction(typed) && ids.length === 1 && ids[0] === (owner ?? TADE) && !typed.includes('@'))
    return { who: 'A command or a skill', asks: false, trouble: null, model: null }
  const asks = ids.length > 0
  const drafted = state.threads.draft?.place === key ? facts?.models?.get(DRAFT_MODEL) : undefined
  const model =
    key.startsWith('channel:') && ids.includes(NEW_AGENT)
      ? (drafted ?? facts?.models?.get(key))
      : undefined
  return {
    who: asks ? `To ${to}` : to === '' ? 'Not sent' : `${to[0]?.toUpperCase()}${to.slice(1)}`,
    asks,
    trouble,
    model:
      model === undefined
        ? null
        : {
            label: `${model.label}${model.account ? ` · ${model.account}` : ''} ▾`,
            target: { kind: 'action', name: `${THREADS_ACTIONS.model}${DRAFT_MODEL}` },
          },
  }
}

/** What an empty box invites, as long as there is room for. */
function invite(key: string, facts: ThreadsFacts | null, room: number): string {
  const owner = ownerOf(key, facts)
  const name = calledName(owner ?? TADE, facts)
  const says =
    facts && ownerShown(facts, owner)?.gone
      ? [NOBODY_ANSWERS, 'Nobody answers here: /owner']
      : [
          `Ask ${name} (@tade) · @name asks an agent instead · / commands`,
          `Ask ${name} (@tade) · @name asks an agent`,
          `Ask ${name} (@tade)`,
        ]
  return says.find((one) => widthOf(one) <= room) ?? `Ask ${name}`
}

/** Whether this box has the cursor. */
export const hasCursor = (state: Pick<AppState, 'typingIn' | 'dictation'>, key: string): boolean =>
  state.typingIn === key && state.dictation !== null

/** The rows of `all` in view: as many as fit, round the one the caret is on. */
function around(all: number, most: number, caret: number): number {
  return Math.max(0, Math.min(all - most, Math.max(0, caret - most + 1)))
}

/**
 * The box of the channel or the thread `key`, in a pane `width` by `height`: its border with what
 * it does, its pictures, its words, and what the keys do at its foot.
 */
export function threadBox(
  key: string,
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
): Drawn {
  const read = frame.threads
  const facts = read === undefined || 'loading' in read ? null : read
  const channel = key.startsWith('channel:')
  const open = hasCursor(state, key)
  const draft = boxDraft(state, key)
  const edge = open ? skin.signal : skin.chrome
  const short = height < SHORT
  const inner = boxInner(width)
  const goes = open && !state.historySearch ? goesIn(key, state, frame, facts) : null

  // What is in it, a row each.
  const body: { text: string; hits: Hit[] }[] = []
  const most = short ? (height < 6 ? 1 : 2) : Math.max(1, Math.floor(height / 3))
  if (!short || height >= 6) body.push(...pictures(key, draft.attached, inner, skin, pointer))
  const line = (text: string, hits: Hit[] = []) => body.push({ text: fit(text, inner), hits })
  const into: Target = { kind: 'box', key }
  if (open && state.historySearch) {
    const { query, missing } = state.historySearch
    line(
      new Row(inner, skin)
        .space()
        .text(`search: ${query}▏`, missing ? skin.waiting : skin.signal)
        .space(2)
        .text(missing ? 'nothing said like that' : (state.dictation ?? ''), skin.hint)
        .build().text,
    )
  } else if (open && frame.input) {
    const typed = frame.input.lines.slice(1, -1)
    const from = around(typed.length, most, frame.input.caret ?? typed.length - 1)
    typed.slice(from, from + most).forEach((text, i) => {
      line(text, [{ row: 0, from: 0, to: inner - 1, target: { kind: 'input', line: from + i } }])
    })
  } else if (draft.text !== '') {
    // Left half written: its end, where whoever comes back goes on.
    const words = `${draft.text}${open ? '▏' : ''}`
    for (const text of wrapLines(words, inner - 2).slice(-most)) line(` ${text}`)
  } else line(` ${open ? '▏' : ''}${skin.hint(invite(key, facts, inner - 3))}`)

  const top = new Row(width, skin, pointer).text(short ? '──' : '╭─', edge)
  top.text(
    ` ${shortened(channel ? 'New thread' : 'Reply in this thread', width - 6)} `,
    open ? skin.signal : skin.where,
  )
  const ends = short ? 0 : 2
  if (goes !== null) {
    const said = short && goes.trouble !== null ? goes.trouble : goes.who
    const room = width - top.used - 3 - ends
    if (room >= 6) {
      const tone = said === goes.trouble ? skin.waiting : goes.asks ? skin.you : skin.hint
      top.text('─ ', edge).text(shortened(said, room), tone)
      if (goes.model !== null && width - top.used - ends > widthOf(goes.model.label) + 5)
        top.text(' on ', skin.hint).text(goes.model.label, skin.where, goes.model.target)
      top.text(' ', edge)
    }
  } else if (short) {
    const how = ` ${channel ? 'n' : 'enter'} writes `
    if (width - top.used > widthOf(how) + 1) top.text('─', edge).text(how, skin.hint)
  }
  top.text('─'.repeat(Math.max(0, width - top.used - ends)), edge)
  if (!short) top.text('─╮', edge)

  const rows: { text: string; hits: Hit[] }[] = [top.build()]
  const side = short ? ' ' : edge('│')
  for (const one of body)
    rows.push({ text: `${side}${one.text}${side}`, hits: shift(one.hits, 0, 1) })
  if (!short) rows.push(footOf(key, state, frame, goes, open, width, edge, skin, pointer))
  const shown = rows.slice(0, Math.max(1, height))
  const drawn: Drawn = { rows: [], hits: [] }
  shown.forEach((row, i) => {
    drawn.rows.push(row.text)
    // Under its own controls, a press anywhere on it puts the cursor there.
    drawn.hits.push(rowHit(i, width, into), ...shift(row.hits, i))
  })
  return drawn
}

/** The box's lower border: what would not go, a picture offered, or what the keys do. */
function footOf(
  key: string,
  state: AppState,
  frame: Frame,
  goes: Goes | null,
  open: boolean,
  width: number,
  edge: (text: string) => string,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] } {
  const row = new Row(width, skin, pointer).text('╰─', edge)
  const room = width - 6
  const says = (all: readonly string[], tone: (text: string) => string) =>
    row.text(
      ` ${all.find((one) => widthOf(one) <= room) ?? shortened(all.at(-1) ?? '', room)} `,
      tone,
    )
  if (goes?.trouble) says([goes.trouble], skin.waiting)
  else if (open && frame.clipboardImage && boxDraft(state, key).attached.length === 0) {
    const whole = 'Attach the screenshot on the clipboard'
    row
      .button(`▣ ${widthOf(whole) + 20 <= width ? whole : 'Screenshot'}`, {
        kind: 'action',
        name: 'attach-clipboard',
      })
      .button('×', { kind: 'action', name: 'dismiss-clipboard' })
  } else if (open && state.historySearch)
    says(['ctrl+r older · enter sends · → keeps · esc', 'enter sends · esc'], skin.hint)
  else if (open) {
    const last = somethingTyped(state) ? 'ctrl+c clears' : '↑ ctrl+r history'
    const next = `${frame.bindings?.next_agent ?? 'tab'} next box`
    says(
      [
        `enter sends · shift+enter new line · ${last} · ${next} · esc leaves`,
        `enter sends · shift+enter new line · ${next}`,
        `enter sends · ${next}`,
        'enter sends',
      ],
      skin.hint,
    )
  } else if (key.startsWith('channel:')) says(['click or n to write', 'n to write'], skin.hint)
  else says(['click or enter to reply', 'enter to reply'], skin.hint)
  row.text('─'.repeat(Math.max(0, width - row.used - 2)), edge).text('─╯', edge)
  return row.build()
}

/** The pictures going with what is written, on as many rows as they need. */
function pictures(
  key: string,
  paths: readonly string[],
  width: number,
  skin: Skin,
  pointer: Pointer,
): { text: string; hits: Hit[] }[] {
  const rows: { text: string; hits: Hit[] }[] = []
  let row = new Row(width, skin, pointer).space()
  for (const path of paths) {
    const name = shortened(`▣ ${path.split('/').at(-1) ?? path}`, Math.max(4, width - 8))
    if (row.used > 1 && row.used + widthOf(name) + 6 > width) {
      rows.push(row.build())
      row = new Row(width, skin, pointer).space()
    }
    row
      .text(name, skin.busy)
      .button('×', { kind: 'action', name: `detach-from:${key} ${path}` })
      .space()
  }
  if (row.used > 1) rows.push(row.build())
  return rows
}

/** Words as rows, the breaks somebody typed kept. */
const wrapLines = (text: string, width: number): string[] =>
  text.split('\n').flatMap((one) => (one === '' ? [''] : wrapWords(one, Math.max(4, width))))

/**
 * A pane with its box at the foot: what is drawn above has the rest of the height. The `/` and `@`
 * menus open between the two, over the pane's own rows and under its head.
 */
export function overBox(
  key: string | null,
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
  above: (width: number, height: number) => Drawn,
): Drawn {
  if (key === null || height <= 0) return above(width, height)
  const box = threadBox(key, state, frame, width, height, skin, pointer)
  const room = height - box.rows.length
  if (room <= 0) return box
  const drawn = above(width, room)
  while (drawn.rows.length < room) drawn.rows.push(blank(width).text)
  const listing =
    hasCursor(state, key) && (isAction(state.dictation) || frame.mention !== undefined)
  const kept = listing ? Math.min(2, room - 1) : room
  const rows = drawn.rows.slice(0, kept)
  const hits = drawn.hits.filter((hit) => hit.row < kept)
  if (listing)
    for (const row of lineMenu(state, frame, width, room - kept, skin, pointer)) {
      hits.push(rowHit(rows.length, width, { kind: 'scroll', area: 'menu' }))
      hits.push(...shift(row.hits, rows.length))
      rows.push(row.text)
    }
  hits.push(...shift(box.hits, room))
  return { ...drawn, rows: [...rows, ...box.rows], hits }
}
