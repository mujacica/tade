import { visibleWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui/dist/utils.js'
import { KEYS_AND_AGENTS, printable, RELOADING_CLOSES, terminalsOpen } from '@tade/core/pure'
import { type Hit, sameTarget } from '../../hits.ts'
import { keyCaps } from '../../keys.ts'
import { blank, box, type Drawn, Row } from '../../ui.ts'
import { cap, fitTo, pad, wrapTo } from '../cells.ts'
import type { PanelContext, PanelDrawing } from '../context.ts'
import { BAR, column, type Line, panelSize, rowLook } from '../frame.ts'
import { captureBox } from '../settings/control.ts'
import {
  type BranchPanel,
  boundTo,
  branchChoices,
  type CloseDonePanel,
  type ConfirmPanel,
  type ConfirmRemovePanel,
  type FindPanel,
  type ForgetServerPanel,
  type KeysPanel,
  noteFacts,
  type PromptPanel,
  type QuitPanel,
  REMOVE_CLEAN,
  REMOVE_DOCUMENT,
  REMOVE_SHARED,
  REMOVE_UNFINISHED,
  REMOVE_UNMERGED,
  type ReloadPanel,
  removeAnswers,
  removingKeeps,
  SHEET_KEYS,
} from './state.ts'

// How each of the one-question panels looks. What a key does to one is beside
// this in `state.ts`.

/**
 * The keys Tade keeps, as they are set, and the one place they are changed:
 * each is a row the keyboard walks, and pressing enter on one — or clicking
 * its caps — waits for the key you want, in the box Settings asks with.
 */
export function keysSheet(panel: KeysPanel, ctx: PanelContext): PanelDrawing {
  const { skin } = ctx
  const { width, rows: tall } = panelSize(ctx, { max: 92 })
  // The sheet keeps a column for its bar: it is thirty lines on a terminal
  // that may have fourteen, and the last of them used to be off the bottom
  // with nothing to say so.
  const inner = width - 2 - BAR
  const label = (text: string, on = false) =>
    new Row(inner, skin, ctx.pointer).marker(on).text(pad(text, 26), on ? skin.you : skin.label)
  // What a key does, in whatever room its caps leave: capped a column short
  // of the edge, so a long one ends in an ellipsis instead of running into
  // the border of the box it is in.
  const means = (row: Row, text: string) =>
    row.text(cap(text, Math.max(0, inner - row.used - 1)), skin.hint).build()
  const rows: Line[] = [blank(inner)]
  // Every key the window keeps, as it is set now, each a row to change.
  SHEET_KEYS.forEach((key, at) => {
    const on = at === panel.row
    const target = { kind: 'control' as const, id: `capture:${key.path}` }
    const pointed = sameTarget(ctx.pointer.hover, target)
    const bound = boundTo(key, ctx.bindings, ctx.talkKey)
    const said =
      key.path === 'surfaces.voice.talk.key'
        ? ctx.releases && ctx.talkMode === 'hold'
          ? 'hold'
          : 'press, press again'
        : key.modifier
          ? bound === 'off'
            ? 'off · enter turns it on'
            : key.means
          : key.means
    const caps = key.modifier && bound !== 'off' ? [...keyCaps(bound), '1–9'] : keyCaps(bound)
    const row = label(key.title, on)
    if (bound !== 'off') row.keys(caps, target)
    const built = means(row.space(2), said)
    rows.push({
      text: rowLook(built.text, skin, { on, pointed }),
      hits: [...built.hits, { row: 0, from: 0, to: inner - 1, target }],
    })
  })
  rows.push(
    blank(inner),
    means(
      label('On the orchestrator line')
        .keys(['↑'])
        .keys(['↓'])
        .space()
        .keys(['ctrl', 'r'])
        .space(2),
      'what you said before',
    ),
    // Two keys people reach for at the same moment and mean opposite things
    // by, so each says what it leaves alone.
    means(
      label('Stop the orchestrator').keys(['esc']).space(2),
      'stops the turn it is on · what you typed stays',
    ),
    means(
      label('Discard what you typed').keys(['ctrl', 'c']).space(2),
      'the line and the pictures with it',
    ),
    means(label('Quit').keys(['ctrl', 'c']).space(2), 'once there is nothing left to discard'),
    means(
      label('In a panel')
        .keys(['enter'])
        .space()
        .keys(['esc'])
        .space()
        .keys(['↑'])
        .keys(['↓'])
        .space(2),
      'the wheel scrolls it',
    ),
    means(
      label('In a file you are reading')
        .keys(['ctrl', 'f'])
        .keys(['ctrl', 'g'])
        .keys(['ctrl', 's'])
        .space(2),
      'find · line · save',
    ),
    blank(inner),
    new Row(inner, skin)
      .space()
      .text("Everything else goes to the agent or terminal you're typing at.", skin.hint)
      .build(),
  )
  // The first row is the blank above the keys.
  const chosen = panel.following ? { from: panel.row + 1, to: panel.row + 1 } : null
  const said = panel.error ?? panel.saved
  const drawn = column(
    {
      body: { lines: rows, width: inner, scroll: panel.scroll, chosen },
      foot: [
        said === null
          ? blank(inner)
          : new Row(inner, skin)
              .space()
              .text(
                cap(`${panel.error ? '▲ ' : '✓ '}${printable(said)}`, inner - 2),
                panel.error ? skin.bad : skin.done,
              )
              .build(),
        new Row(inner, skin)
          .space()
          .text(cap('↑↓ choose · enter changes it · esc closes', inner - 2), skin.hint)
          .build(),
      ],
      rows: tall,
    },
    ctx,
  )
  const popups: PanelDrawing['popups'] = []
  const asking = SHEET_KEYS.find((one) => one.path === panel.capture?.path)
  if (panel.capture && asking) {
    const asked = captureBox(
      {
        path: asking.path,
        pressed: panel.capture.key,
        title: asking.title,
        printable: asking.printable === true,
      },
      ctx,
    )
    const askedWidth = Math.max(0, ...asked.rows.map((row) => visibleWidth(row)))
    popups.push({ drawn: asked, row: 3, col: Math.max(0, Math.floor((width - askedWidth) / 2)) })
  }
  return { panel: box('Shortcuts', drawn.rows, width, skin, { corner: 'esc' }), popups }
}

export function quit(panel: QuitPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const { width } = panelSize(ctx, { max: 62 })
  const inner = width - 2
  const pointer = ctx.pointer.hover
    ? ctx.pointer
    : { ...ctx.pointer, hover: { kind: 'control' as const, id: panel.field } }
  const row = () => new Row(inner, skin, pointer)
  const running = ctx.running
  const rows: { text: string; hits: Hit[] }[] = [
    blank(inner),
    row().space().text(terminalsOpen(running), skin.you).build(),
    blank(inner),
    row().space().text('Closing Tade closes them. Agents keep working.').build(),
    blank(inner),
    row()
      .right((r) =>
        r
          .button('Cancel', { kind: 'control', id: 'cancel' })
          .space()
          .button('Close anyway', { kind: 'control', id: 'quit' }, 'attention')
          .space(),
      )
      .build(),
  ]
  return box('Close Tade?', rows, width, skin, { corner: 'esc' })
}

export function reload(panel: ReloadPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const { width } = panelSize(ctx, { max: 62 })
  const inner = width - 2
  const pointer = ctx.pointer.hover
    ? ctx.pointer
    : { ...ctx.pointer, hover: { kind: 'control' as const, id: panel.field } }
  const row = () => new Row(inner, skin, pointer)
  const running = ctx.running
  const updated = panel.updated
  // Only terminals end on a reload: an agent lives in its host and its lane
  // opens again where it was. Asked because one would close, or offered
  // because Tade moved, which says what it costs only where it costs something.
  const stops = running > 0 && updated?.survives !== true
  const rows: { text: string; hits: Hit[] }[] = [blank(inner)]
  if (updated) {
    for (const line of wrapTo(
      `Tade was updated to ${updated.to}. This window runs the one it opened on until it reloads.`,
      inner - 2,
      3,
    )) {
      rows.push(row().space().text(line, skin.you).build())
    }
    rows.push(blank(inner))
  }
  if (stops) {
    rows.push(
      row()
        .space()
        .text(terminalsOpen(running), updated ? skin.hint : skin.you)
        .build(),
      ...(updated ? [] : [blank(inner)]),
      row()
        .space()
        .text(RELOADING_CLOSES, updated ? skin.hint : undefined)
        .build(),
    )
  } else {
    rows.push(
      row()
        .space()
        .text('Agents keep working, and the conversation carries on.', skin.hint)
        .build(),
    )
  }
  rows.push(
    blank(inner),
    row()
      .right((r) =>
        r
          .button(updated ? 'Later' : 'Cancel', { kind: 'control', id: 'cancel' })
          .space()
          .button(
            updated && !stops ? 'Reload' : 'Reload anyway',
            { kind: 'control', id: 'reload' },
            updated && !stops ? 'primary' : 'attention',
          )
          .space(),
      )
      .build(),
  )
  return box(updated ? 'Reload into the new Tade?' : 'Reload Tade?', rows, width, skin, {
    corner: 'esc',
  })
}

/** One line asked for: a note, with whether it is about everything, or a branch name. */
export function prompt(panel: PromptPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const { width } = panelSize(ctx, { max: 72 })
  const inner = width - 2
  const row = () => new Row(inner, skin, ctx.pointer)
  const rows: { text: string; hits: Hit[] }[] = [blank(inner)]
  // A note opens on what it is before it opens on the field: the headline it
  // was given, what it is about, and who said it when. The words under the
  // field are the note itself, whole — this page is where it is read. All of
  // it is drawn as text (`printable`): a note is kept word for word, and the
  // orchestrator takes them too, from whatever it read.
  if (panel.note) {
    const at = Date.parse(panel.note.at)
    const facts = noteFacts(panel.note, Number.isNaN(at) ? panel.note.at : ctx.date(at))
    if (panel.note.summary) {
      for (const line of wrapTextWithAnsi(printable(panel.note.summary), inner - 2).slice(0, 2)) {
        rows.push(row().space().text(line, skin.you).build())
      }
    }
    rows.push(row().space().text(printable(facts.about), skin.hint).build())
    rows.push(row().space().text(printable(facts.said), skin.hint).build())
    rows.push(blank(inner))
  }
  // Which note a headline is being written for: its own words, quietly, since
  // the page it was asked from is gone while this is answered.
  if (panel.purpose === 'note-headline') {
    const said = (panel.target ?? '').split('\u0000').slice(1).join('\u0000')
    if (said) {
      rows.push(
        row()
          .space()
          .text(fitTo(printable(said), inner - 2), skin.hint)
          .build(),
      )
      rows.push(blank(inner))
    }
  }
  const about = FOLDER_SAID[panel.purpose]
  if (about) {
    for (const line of wrapTo(about, inner - 2, 6))
      rows.push(row().space().text(line, skin.hint).build())
    rows.push(blank(inner))
  }
  // An account's key goes into the same file every other key goes into, and
  // this is the moment somebody is deciding to put one there. `wrapTo` and
  // not a slice: what would be cut on a narrow terminal is the way out, and
  // a sentence that stops mid-word with no mark reads as a bug.
  if (panel.purpose === 'account-key') {
    for (const line of wrapTo(KEYS_AND_AGENTS, inner - 2, 12)) {
      rows.push(row().space().text(line, skin.hint).build())
    }
    rows.push(blank(inner))
  }
  rows.push(
    row().space().text(panel.label, skin.label).build(),
    row()
      .space()
      .field(printable(panel.text), inner - 2, { caret: true })
      .build(),
  )
  // A field shows the end of what is typed; a note is read whole, under it.
  const aNote = panel.purpose === 'note' || panel.purpose === 'edit-note'
  if (aNote && visibleWidth(panel.text) > inner - 5) {
    for (const line of wrapTextWithAnsi(printable(panel.text), inner - 3).slice(0, 8)) {
      rows.push(row().space(2).text(line, skin.hint).build())
    }
  }
  if (panel.purpose === 'note') {
    rows.push(blank(inner))
    rows.push(
      row()
        .space()
        .option(!panel.everywhere, `About ${ctx.project ?? 'this project'}`, {
          kind: 'control',
          id: 'everywhere',
        })
        .space()
        .option(panel.everywhere, 'About everything', { kind: 'control', id: 'everywhere' })
        .build(),
    )
    rows.push(row().space().text('Kept word for word.', skin.hint).build())
  }
  rows.push(...saidRows(panel.error, inner, row, skin))
  const buttons = row()
  // Taking it back sits apart from saving it, at the other end of the row:
  // nothing can recover a note, so its press is never the one beside ⏎.
  if (panel.note) {
    buttons
      .space()
      .button('Forget', { kind: 'control', id: 'forget' }, 'danger')
      .space()
      .button('Copy', { kind: 'control', id: 'copy' })
      .space()
      // The one place a headline is written for a note that was taken before
      // anybody wrote one, or given a worse one than it deserved.
      .button(panel.note.summary ? 'Headline…' : 'Add a headline…', {
        kind: 'control',
        id: 'headline',
      })
  }
  rows.push(
    buttons
      .right((r) =>
        r
          .button('Cancel', { kind: 'control', id: 'cancel' })
          .space()
          .button(
            panel.busy ? 'Saving…' : aNote ? 'Save note ⏎' : 'Save ⏎',
            { kind: 'control', id: 'save' },
            panel.busy ? 'off' : 'primary',
          )
          .space(),
      )
      .build(),
  )
  return box(printable(panel.title), rows, width, skin, { corner: 'esc' })
}

/** The project's branches, narrowed by typing, with a new one offered for a name nobody has. */
export function branches(panel: BranchPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  // As tall as the window allows, and the same height while typing narrows it.
  const { width, rows: tall } = panelSize(ctx, { max: 72 })
  const inner = width - 2 - BAR
  const choices = branchChoices(ctx.branches, panel.query)
  const head: Line[] = [
    new Row(inner, skin)
      .space()
      .field(panel.query, inner - 2, { caret: true })
      .build(),
    new Row(inner, skin)
      .space()
      .text(`on ${printable(ctx.checkout ?? 'no branch')} now`, skin.hint)
      .build(),
    blank(inner),
  ]
  const rows: Line[] = []
  choices.forEach((choice, at) => {
    const on = at === panel.index
    const target = { kind: 'control' as const, id: `row:${at}` }
    const pointed = sameTarget(ctx.pointer.hover, target)
    const lit = on || pointed
    const r = new Row(inner, skin).marker(on).space()
    if (choice.create) {
      r.text('+ ', skin.signal)
        .text('Create ', lit ? skin.you : (t: string) => t)
        .text(printable(choice.name), skin.busy)
    } else {
      r.text(choice.row?.current ? '● ' : '  ', skin.done).text(
        printable(choice.name),
        lit ? skin.you : skin.busy,
      )
      const when = choice.row?.when ?? ''
      r.right((g) => g.text(choice.row?.current ? 'current' : when, skin.hint).space())
    }
    const built = r.build()
    rows.push({
      text: rowLook(built.text, skin, { on, pointed }),
      hits: [{ row: 0, from: 0, to: inner - 1, target }],
    })
  })
  if (choices.length === 0)
    rows.push(new Row(inner, skin).space().text('No branch like that.', skin.hint).build())
  const drawn = column(
    {
      head,
      body: {
        lines: rows,
        width: inner,
        scroll: panel.scroll,
        chosen: panel.following ? { from: panel.index, to: panel.index } : null,
      },
      foot: [
        ...saidRows(panel.error, inner, () => new Row(inner, skin), skin),
        new Row(inner, skin, ctx.pointer)
          .space()
          .text(
            panel.busy ? 'Switching…' : '↑↓ choose · enter switches · a new name creates it',
            skin.hint,
          )
          .right((r) => r.button('Cancel', { kind: 'control', id: 'cancel' }).space())
          .build(),
      ],
      rows: tall,
    },
    ctx,
  )
  return box('Switch branch', drawn.rows, width, skin, { corner: 'esc' })
}

/** What each prompt about an account's folder says above its field. */
const FOLDER_SAID: Partial<Record<PromptPanel['purpose'], string>> = {
  'account-folder':
    'A Claude Code folder you already have, like ~/.claude-work; empty for the one Tade makes. Tade changes nothing of yours in it, and the folder it had stays, signed in.',
  'account-in-folder':
    'Its name, then a Claude Code folder you already have: work ~/.claude-work. Tade changes nothing of yours in it.',
  'account-move-own':
    'A signed-in Claude Code folder. Everything that runs as your own sign-in runs as this account instead; ~/.claude is left as it is. With no name yet, say one first: work ~/.claude-work.',
}

/** Finding in a terminal: the box, how many, and older and newer. */
export function find(panel: FindPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const { width } = panelSize(ctx, { max: 58 })
  const inner = width - 2
  const count = ctx.found
  const said =
    panel.query === ''
      ? ''
      : count === 0
        ? 'none'
        : `${Math.min(panel.index + 1, count)} of ${count}`
  const row = new Row(inner, skin, ctx.pointer)
    .space()
    .field(panel.query, inner - 22, { caret: true })
    .space()
    .text(said.padEnd(9), count === 0 && panel.query ? skin.waiting : skin.hint)
    .button('↑', { kind: 'control', id: 'older' }, count > 1 ? 'rest' : 'off')
    .button('↓', { kind: 'control', id: 'newer' }, count > 1 ? 'rest' : 'off')
  return box(`Find in ${printable(ctx.terminalName)}`, [row.build()], width, skin, {
    corner: 'esc',
  })
}

/** Throwing a file's uncommitted changes away, asked first. */
export function confirm(panel: ConfirmPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const { width } = panelSize(ctx, { max: 66 })
  const inner = width - 2
  const pointer = ctx.pointer.hover
    ? ctx.pointer
    : { ...ctx.pointer, hover: { kind: 'control' as const, id: panel.field } }
  const row = () => new Row(inner, skin, pointer)
  const rows: { text: string; hits: Hit[] }[] = [
    blank(inner),
    row().space().text(printable(panel.path), skin.you).build(),
    blank(inner),
    row().space().text('Back to the last commit — a new file is deleted.').build(),
    ...saidRows(panel.error, inner, row, skin),
    row()
      .right((r) =>
        r
          .button('Keep them', { kind: 'control', id: 'keep' })
          .space()
          .button(
            panel.busy ? 'Discarding…' : 'Discard',
            { kind: 'control', id: 'remove' },
            panel.busy ? 'off' : 'danger',
          )
          .space(),
      )
      .build(),
  ]
  return box('Discard changes?', rows, width, skin, { corner: 'esc' })
}

/** Forgetting a linked server here, asked first: what goes, and what stays on the server. */
export function forgetServer(panel: ForgetServerPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const { width } = panelSize(ctx, { max: 66 })
  const inner = width - 2
  const pointer = ctx.pointer.hover
    ? ctx.pointer
    : { ...ctx.pointer, hover: { kind: 'control' as const, id: panel.field } }
  const row = () => new Row(inner, skin, pointer)
  const name = printable(panel.server)
  const said = (words: string, tone?: (text: string) => string) =>
    wrapTo(words, inner - 2, 3).map((line) => row().space().text(line, tone).build())
  const rows: { text: string; hits: Hit[] }[] = [
    blank(inner),
    ...said(`This machine stops reading ${name} and asks it to let this machine go.`),
    ...said(
      `Nothing on ${name} is deleted. Linking again takes its desk and your passkey.`,
      skin.hint,
    ),
    ...saidRows(panel.error, inner, row, skin),
    row()
      .right((r) =>
        r
          .button('Keep it', { kind: 'control', id: 'keep' })
          .space()
          .button(
            panel.busy ? 'Forgetting…' : 'Forget',
            { kind: 'control', id: 'remove' },
            panel.busy ? 'off' : 'danger',
          )
          .space(),
      )
      .build(),
  ]
  return box(`Forget ${name}?`, rows, width, skin, { corner: 'esc' })
}

export function confirmRemove(panel: ConfirmRemovePanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const { width } = panelSize(ctx, { max: 66 })
  const inner = width - 2
  const pointer = ctx.pointer.hover
    ? ctx.pointer
    : { ...ctx.pointer, hover: { kind: 'control' as const, id: panel.field } }
  const row = () => new Row(inner, skin, pointer)
  const name = panel.task.split('/').at(-1) ?? panel.task
  const rows: { text: string; hits: Hit[] }[] = [blank(inner)]

  // Said first, and never as finished: a press of `×` on an agent that stopped
  // before it was done once removed it as if it were, and nobody had meant to.
  if (panel.unfinished) {
    rows.push(row().space().text(REMOVE_UNFINISHED, skin.waiting).build())
    for (const line of wrapTo(printable(panel.unfinished.said), inner - 4, 2))
      rows.push(row().space(3).text(line, skin.hint).build())
    rows.push(blank(inner))
  }
  // A shared checkout's changes are everyone's, and removing the task leaves
  // the checkout as it is: they are not this agent's to lose.
  const unmerged = !panel.shared && (ctx.changes.length > 0 || (ctx.ahead ?? 0) > 0)
  if (unmerged) {
    rows.push(row().space().text(REMOVE_UNMERGED).build())
    for (const change of ctx.changes.slice(0, 6)) {
      const tone =
        change.mark === 'A' || change.mark === '?'
          ? skin.done
          : change.mark === 'D'
            ? skin.bad
            : skin.waiting
      rows.push(row().space(3).text(change.mark, tone).space().text(printable(change.path)).build())
    }
    if (ctx.changes.length > 6)
      rows.push(
        row()
          .space(5)
          .text(`and ${ctx.changes.length - 6} more`, skin.hint)
          .build(),
      )
    if ((ctx.ahead ?? 0) > 0 && ctx.branch) {
      const commits = `${ctx.ahead} commit${ctx.ahead === 1 ? '' : 's'}`
      rows.push(
        row()
          .space(3)
          .text(
            printable(`${commits} on ${ctx.branch} that ${ctx.base ?? 'its base'} doesn't have`),
            skin.hint,
          )
          .build(),
      )
    }
  } else if (panel.shared) {
    rows.push(row().space().text(REMOVE_SHARED).build())
  } else {
    rows.push(row().space().text(REMOVE_CLEAN).build())
  }
  // The document is said *after* the unmerged work and before the consequence,
  // and said to be kept: it lives in the project's documents folder, not the
  // task's, so closing the agent is not what deletes it any more — and a
  // person who closed six agents to lose six analyses is why that is spelled
  // out rather than left to be believed.
  if (panel.unread) {
    rows.push(blank(inner))
    rows.push(row().space().text(REMOVE_DOCUMENT).build())
    rows.push(row().space(3).text(printable(panel.unread)).build())
  }
  rows.push(blank(inner))
  rows.push(
    row()
      .space()
      .text(removingKeeps(panel.shared === true))
      .build(),
  )
  rows.push(...saidRows(panel.error, inner, row, skin, panel.checking ?? null))
  const answers = removeAnswers(panel)
  const doing = (choice: string) => panel.busy && panel.field === choice
  rows.push(
    row()
      .right((r) => {
        r.button('Keep it', { kind: 'control', id: 'keep' }).space()
        if (answers.includes('resume'))
          r.button(
            doing('resume') ? 'Starting…' : 'Resume',
            { kind: 'control', id: 'resume' },
            panel.busy ? 'off' : 'rest',
          ).space()
        if (answers.includes('finish'))
          r.button(
            doing('finish') ? 'Marking…' : 'Mark finished',
            { kind: 'control', id: 'finish' },
            panel.busy ? 'off' : 'rest',
          ).space()
        r.button(
          panel.checking
            ? 'Checking…'
            : doing('remove')
              ? 'Removing…'
              : unmerged || panel.unfinished
                ? 'Remove anyway'
                : 'Remove',
          { kind: 'control', id: 'remove' },
          panel.busy ? 'off' : 'danger',
        ).space()
      })
      .build(),
  )
  return box(`Remove ${name}?`, rows, width, skin, { corner: 'esc' })
}

/**
 * Closing every agent that has finished, asked first: what it would close, by
 * name, so a list that is longer than you thought is still your decision.
 */
export function closeDone(panel: CloseDonePanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const { width } = panelSize(ctx, { max: 66 })
  const inner = width - 2
  const pointer = ctx.pointer.hover
    ? ctx.pointer
    : { ...ctx.pointer, hover: { kind: 'control' as const, id: panel.field } }
  const row = () => new Row(inner, skin, pointer)
  const count = panel.tasks.length
  const rows: { text: string; hits: Hit[] }[] = [blank(inner)]
  const unread = new Set(panel.unread)
  for (const task of panel.tasks.slice(0, 6)) {
    rows.push(
      row()
        .space(3)
        .text('✓', skin.done)
        .space()
        .text(task.split('/').at(-1) ?? task)
        .space()
        .text(unread.has(task) ? '· document unread' : '', skin.waiting)
        .build(),
    )
  }
  if (count > 6)
    rows.push(
      row()
        .space(5)
        .text(`and ${count - 6} more`, skin.hint)
        .build(),
    )
  rows.push(blank(inner))
  // Counted and said before the press, and said to be kept. This button
  // closed twenty agents at once on the machine this was found on, and six of
  // them had written an analysis in the minutes before — all six deleted,
  // nothing asked. Documents outlive their tasks now; that is what this says.
  if (unread.size > 0) {
    rows.push(
      row()
        .space()
        .text(
          `${unread.size} produced a document nobody has read yet. Closing keeps ${unread.size === 1 ? 'it' : 'them'}.`,
        )
        .build(),
    )
    rows.push(blank(inner))
  }
  rows.push(
    row().space().text('Each stops, with its worktree and branch; conversations stay.').build(),
  )
  rows.push(...saidRows(panel.error, inner, row, skin))
  rows.push(
    row()
      .right((r) =>
        r
          .button('Keep them', { kind: 'control', id: 'keep' })
          .space()
          .button(
            panel.busy ? 'Closing…' : `Close ${count}`,
            { kind: 'control', id: 'remove' },
            panel.busy ? 'off' : 'danger',
          )
          .space(),
      )
      .build(),
  )
  return box(`Close ${count} finished agent${count === 1 ? '' : 's'}?`, rows, width, skin, {
    corner: 'esc',
  })
}

/**
 * Why it did not happen, or what is being checked, over as many rows as it
 * takes: a sentence cut at the edge of a box lost the half that said what to
 * do. One empty row where there is nothing to say.
 */
function saidRows(
  error: string | null,
  inner: number,
  row: () => Row,
  skin: PanelContext['skin'],
  checking: string | null = null,
): ReturnType<Row['build']>[] {
  const said = error ?? checking
  if (said === null) return [blank(inner)]
  const mark = error === null ? '· ' : '▲ '
  return wrapTo(printable(said), inner - 4, 8).map((line, at) =>
    row()
      .space()
      .text(`${at === 0 ? mark : '  '}${line}`, skin.waiting)
      .build(),
  )
}
