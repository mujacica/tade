import { visibleWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui/dist/utils.js'
import { printable, SERVER_HELD_BY_NOTHING, SERVER_RUNS_AS_YOU } from '@tade/core/pure'
import type { Hit } from '../../hits.ts'
import { blank, type Pointer, Row } from '../../ui.ts'
import { cap, padTo } from '../cells.ts'
import type { PanelContext } from '../context.ts'
import { type ExtensionEntry, watchOn } from './state.ts'

// Everything the right-hand side of the Extensions page says, as lines.
//
// Apart from the drawing that frames it because it is the longer half: a page
// that says only what something *is* is how an extension with eight tools gets
// taken for the one watch it happens to show.
//
// Most of what it says is somebody else's: a tool server's description of
// itself and of every tool, what it calls them, what went wrong starting it,
// a harness's own files. So everything that is not a sentence of this file is
// drawn as text (`printable`) — a server's words are material, never a way
// into the terminal.

/**
 * What a command like `npx -y …` does, said once beside it.
 *
 * A reading of what somebody wrote, not a refusal: their command is theirs.
 * The catalogue ships none of these, which is why this only ever appears
 * beside one a person wrote themselves.
 */
export const FETCHES = 'fetches code from the network at every start'

/** What the Extensions panel draws from, and nothing more: the app counts lines with it too. */
export type ExtensionFacts = Pick<
  PanelContext,
  'skin' | 'extensions' | 'written' | 'harnessExtensions' | 'servers' | 'project' | 'date'
>

/** A line of the right-hand side, and whether the control the keyboard is on is on it. */
export interface Told {
  text: string
  hits: Hit[]
  on?: boolean
}

/**
 * Everything the right-hand side says about what you are on: what it is for in
 * the work you do, what it needs, what you can press, what it can be given,
 * every tool with what each is for, and what it offers to watch.
 */
export function extensionBody(
  facts: ExtensionFacts,
  here: ExtensionEntry | null,
  form: number,
  pointer: Pointer,
  focused: string | null,
): Told[] {
  const { skin } = facts
  const lines: Told[] = []
  const row = () => new Row(form, skin, pointer)
  const control = (id: string) => ({ kind: 'control' as const, id })
  const plain = (text: string) => text
  const wrap = (text: string, indent: number, tone: (text: string) => string = skin.hint) => {
    for (const piece of wrapTextWithAnsi(printable(text), Math.max(10, form - indent - 1))) {
      lines.push(row().space(indent).text(piece, tone).build())
    }
  }
  const heading = (title: string, note = '') => {
    const room = Math.max(0, form - visibleWidth(title) - 4)
    lines.push(
      row()
        .space()
        .text(title, skin.label)
        .text(note ? `  ${cap(printable(note), room)}` : '', skin.hint)
        .build(),
    )
  }
  /** Buttons over as many rows as they need, with a blank row between two of them. */
  const buttons = (
    items: readonly { id: string; label: string; look?: 'attention' | 'danger' | 'primary' }[],
  ) => {
    let current = row().space()
    let holds: string[] = []
    let first = true
    const put = () => {
      if (!first) lines.push(blank(form))
      lines.push({ ...current.build(), on: focused !== null && holds.includes(focused) })
      first = false
      holds = []
    }
    for (const item of items) {
      if (current.used + visibleWidth(item.label) + 5 > form && current.used > 1) {
        put()
        current = row().space()
      }
      current.button(item.label, control(item.id), item.look).space()
      holds.push(item.id)
    }
    if (items.length > 0) put()
  }

  if (!here) {
    // Nothing loaded is worth saying; nothing matched is already said at the
    // head, in the words that were typed, and saying it twice on one page is
    // how a page comes to read as padded.
    if (facts.extensions.length === 0) {
      lines.push(row().space().text('No extensions are loaded.', skin.hint).build())
    }
    return lines
  }

  if (here.kind === 'written') {
    wrap('Tools Tade wrote for itself. One you turn on loads at the next start.', 1)
    lines.push(blank(form))
    for (const tool of facts.written) {
      const title = row()
        .space()
        .text(tool.on ? skin.done('●') : skin.hint('○'))
        .space()
        .text(printable(tool.name), tool.on ? skin.you : skin.hint)
        .text(tool.on ? '  on' : '  off', skin.hint)
      title.right((r) =>
        r
          .button('Read', control(`read:${tool.name}`))
          .space()
          .button(
            tool.on ? 'Turn off' : 'Turn on',
            control(`toggle:${tool.name}`),
            tool.on ? undefined : 'primary',
          )
          .space(),
      )
      lines.push({
        ...title.build(),
        on: focused === `read:${tool.name}` || focused === `toggle:${tool.name}`,
      })
      if (tool.why) wrap(tool.why, 3)
      lines.push(blank(form))
    }
    return lines
  }

  if (here.kind === 'harness') {
    wrap('What agents load by themselves. Listed only — not Tade’s to change.', 1)
    lines.push(blank(form))
    for (const piece of facts.harnessExtensions) {
      lines.push(
        row()
          .space()
          .text(printable(piece.name))
          .text(`  ${printable(piece.where)}`, skin.hint)
          .build(),
      )
    }
    return lines
  }

  if (here.kind === 'servers') {
    // The clause and not the sentence: this is a list with a `Turn on` beside
    // every row, and three lines true of all of them under each is the
    // footnote nobody reads. The whole of it is on the row you open.
    wrap(`Off MCP servers, decided or not · Turn on is yours · ${SERVER_HELD_BY_NOTHING}.`, 1)
    for (const server of facts.servers) {
      lines.push(blank(form))
      const buttons = (server.install ? 14 : 0) + (server.removable ? 9 : 0) + 9
      const title = row()
        .space()
        .text('○', skin.hint)
        .space()
        // The room the buttons pinned at the right need, measured before the
        // name is cut: a row that does not fit drops its right-hand group,
        // and the button that turns a server on is not one to lose.
        .text(cap(printable(server.title), Math.max(8, form - buttons)), skin.you)
        .text(`  ${printable(server.name)}`, skin.hint)
      title.right((r) => {
        // The line that installs it is run in a lane you are looking at, and
        // never behind a spinner.
        if (server.install) r.button('Install…', control(`install:${server.name}`)).space()
        r.button('Turn on', control(`server:${server.name}`), 'primary').space()
        if (server.removable) {
          r.button('Remove', control(`remove-server:${server.name}`), 'danger').space()
        }
      })
      lines.push({
        ...title.build(),
        on:
          focused === `server:${server.name}` ||
          focused === `install:${server.name}` ||
          focused === `remove-server:${server.name}`,
      })
      wrap(server.description, 3)
      wrap(server.how, 3, skin.hint)
      if (server.needs) wrap(server.needs, 3, skin.waiting)
      if (server.fetches) wrap(FETCHES, 3, skin.waiting)
      if (server.install) wrap(`install: ${server.install}`, 3, skin.hint)
      if (server.note) wrap(server.note, 3, skin.hint)
    }
    return lines
  }

  const view = facts.extensions.find((one) => one.name === here.id)
  if (!view) return lines

  wrap(view.description, 1, plain)
  const trouble = view.state === 'needs setup' || view.state === 'broken'
  if (trouble && view.problem) {
    lines.push(blank(form))
    const problem = wrapTextWithAnsi(printable(view.problem), Math.max(10, form - 4))
    for (const [index, piece] of problem.entries()) {
      lines.push(
        row()
          .space()
          .text(index === 0 ? '▲' : ' ', view.state === 'broken' ? skin.bad : skin.waiting)
          .space()
          .text(piece, view.state === 'broken' ? skin.bad : skin.waiting)
          .build(),
      )
    }
  }
  if (view.state === 'off') {
    lines.push(blank(form))
    wrap(
      view.source === 'yours'
        ? 'Off, so it was never imported — there is nothing more to say until it is on.'
        : 'Off. Turning it on takes effect at the next start.',
      1,
    )
  }
  if (view.unknownSettings.length > 0) {
    lines.push(blank(form))
    wrap(
      `Not read: extensions.${view.name}.${view.unknownSettings.join(`, extensions.${view.name}.`)}`,
      1,
      skin.bad,
    )
  }

  // What can be done from here, in the order `extensionControls` walks them:
  // what it is for first, and turning it off at the end.
  const items: { id: string; label: string; look?: 'attention' | 'danger' | 'primary' }[] = []
  if (view.state === 'needs setup' && view.install) {
    items.push({ id: `fix:${view.name}`, label: printable(view.install.title), look: 'primary' })
  }
  if (view.configurable && view.state !== 'broken' && view.state !== 'off') {
    items.push({
      id: `setup:${view.name}`,
      label: view.state === 'needs setup' ? 'Set up…' : 'Settings…',
      ...(view.state === 'needs setup' ? { look: 'attention' as const } : {}),
    })
  }
  if (view.state === 'ready') {
    items.push(
      ...view.actions.map((action) => ({
        id: `action:${view.name}:${action.id}`,
        label: printable(action.title),
      })),
    )
  }
  if (view.server?.install && view.state !== 'ready') {
    items.push({ id: `install:${view.server.name}`, label: 'Install…' })
  }
  if (view.folder) items.push({ id: `folder:${view.name}`, label: 'Open folder' })
  // The one press a browser sign-in needs, in the same place `extensionControls`
  // walks it: a server whose only sign-in is a browser flow, on, and with no
  // sign-in kept.
  if (view.server?.auth === 'oauth' && view.server.on && !view.server.signedIn) {
    items.push({ id: `connect:${view.server.name}`, label: 'Connect', look: 'primary' })
  }
  if (view.state !== 'broken')
    items.push({ id: `toggle:${view.name}`, label: view.state === 'off' ? 'Turn on' : 'Turn off' })
  if (items.length > 0) {
    lines.push(blank(form))
    buttons(items)
  }

  // What it is for, in the work somebody actually does.
  if (view.workflow.length > 0) {
    lines.push(blank(form))
    heading('HOW IT IS USED')
    for (const line of view.workflow) {
      const pieces = wrapTextWithAnsi(printable(line), Math.max(10, form - 5))
      pieces.forEach((piece, index) => {
        lines.push(
          row()
            .space()
            .text(index === 0 ? '·' : ' ', skin.hint)
            .space()
            .text(piece, plain)
            .build(),
        )
      })
    }
  }

  // Every tool, with what each is for. The header used to say "8 tools" and
  // never which, which is how a page can be read as saying an extension does
  // one thing.
  if (view.tools.length > 0) {
    lines.push(blank(form))
    heading('TOOLS')
    // The longest name there is, and never more than half the room: the same
    // rule the Settings form's name column follows, for the same reason — a
    // column that starts at a third of the width cuts `jev_read_request` to
    // make room for a summary that had columns to spare.
    const longest = Math.max(0, ...view.tools.map((tool) => visibleWidth(printable(tool.name))))
    const named = Math.max(10, Math.min(longest + 1, Math.floor(form / 2)))
    for (const tool of view.tools) {
      // Who may call it, said only where it is not both: anything that changes
      // something outside a project is the orchestrator's alone.
      const only = tool.for.length === 1 ? `${tool.for[0]} only` : ''
      // Whether the catalogue says this tool only reads: a mark, and only a
      // mark — no approval is skipped on it.
      const reads = view.server?.reads.includes(tool.name) === true ? 'reads' : ''
      const kept = [only, reads].filter((one) => one !== '').join(' · ')
      // The gap the pinned note needs, and the column it ends on: a row that
      // does not fit drops its right-hand group, and a tool whose audience
      // quietly disappeared is worse than one line less of what it does.
      const room = Math.max(4, form - 1 - named - (kept ? visibleWidth(kept) + 2 : 0))
      const name = printable(tool.name)
      const summary = cap(printable(tool.summary), room)
      const line = row()
        .space()
        .text(padTo(cap(name, named), named), skin.you)
      line.text(summary, skin.hint)
      // What the server itself calls it, so a person reading its own
      // documentation can tell which tool this is — where it fits beside the
      // mark, which is never the one that gives way.
      const said = view.server?.theirs[tool.name]
      const theirs = said === undefined || only ? '' : printable(said)
      const beside = theirs && theirs !== name ? [reads, theirs].filter(Boolean).join(' · ') : ''
      const fits = 1 + named + visibleWidth(summary) + 2 + visibleWidth(beside) <= form
      const pinned = beside && fits ? beside : kept
      if (pinned) line.right((r) => r.text(pinned, skin.hint).space())
      lines.push(line.build())
    }
  }

  // What it offers to watch: a schedule like any other, once it is on.
  const watches = view.state === 'broken' ? [] : view.watches
  if (watches.length > 0) {
    lines.push(blank(form))
    // What the heading says has to be true of these watches: some turn
    // themselves on once their extension can look, and the rows say where.
    const on = watches.filter((watch) => watchOn(watch)).length
    heading('WATCHES', on === 0 ? 'none on until you turn one on' : `${on} of ${watches.length} on`)
    for (const watch of watches) {
      const running = watchOn(watch)
      const every = `  every ${watch.every}`
      // What pressing it does and what the state is, in the words the rest of
      // this page uses for the same act. `Watch tade` said neither: it read as
      // a noun phrase about a project.
      const press = watch.project ? (running ? 'Turn off' : 'Turn on') : ''
      const show = watch.on ? 'Show' : ''
      const instead = 'open a project to watch it'
      // What is pinned at the right, measured before the name is cut: a row
      // that does not fit drops its right-hand group, and the button that
      // turns a watch on is not something to lose to a long title.
      const pinned =
        (show ? visibleWidth(show) + 5 : 0) +
        (press ? visibleWidth(press) + 4 : visibleWidth(instead)) +
        2
      const title = row()
        .space()
        .text('◎', running ? skin.done : skin.hint)
        .space()
        .text(
          cap(printable(watch.title), Math.max(8, form - 3 - visibleWidth(every) - pinned)),
          skin.you,
        )
        .text(every, skin.hint)
      title.right((r) => {
        if (show) r.button(show, control(`watching:${watch.on ?? ''}`)).space()
        if (press) {
          r.button(
            press,
            control(`watch:${view.name}:${watch.id}`),
            running ? undefined : 'primary',
          )
        } else {
          r.text(instead, skin.hint)
        }
        r.space()
      })
      const mine = [`watching:${watch.on ?? ''}`, `watch:${view.name}:${watch.id}`]
      lines.push({ ...title.build(), on: focused !== null && mine.includes(focused) })
      wrap(watch.means, 3)
    }
  }

  // What it can be given, and where each one stands. A credential is one of
  // them, drawn as itself — except where the shell beats it, which is the one
  // thing about a key that cannot be read off the page.
  if (view.options.length > 0) {
    lines.push(blank(form))
    heading(
      'OPTIONS',
      view.configurable ? (view.state === 'needs setup' ? 'Set up…' : 'Settings…') : '',
    )
    const named = Math.min(20, Math.max(8, Math.floor(form / 3)))
    for (const option of view.options) {
      // A variable in the shell wins over what is written, so where there is
      // one that is what is said: the value beside it would not be the one in
      // use. Anything else is what it is, and nothing is a place any more.
      const value =
        option.secret && option.have.startsWith('$')
          ? `from ${option.have}`
          : option.value || (option.secret && view.configurable ? 'not set — Set up…' : 'not set')
      const set = option.value !== '' || (option.secret && option.have !== '')
      lines.push(
        row()
          .space()
          .text(padTo(cap(printable(option.label), named - 1), named))
          .text(cap(printable(value), Math.max(4, form - named - 3)), set ? skin.you : skin.hint)
          .build(),
      )
    }
  }

  // What is true of a server and of nothing else: where it is, when anybody
  // last asked it what it offers, and what of that Tade will not hand on. A
  // server that is off was never connected, so there is none of it to say —
  // unless it was on as this window opened, and was turned off since.
  if (view.server) {
    lines.push(blank(form))
    heading('THE SERVER')
    wrap(view.server.how, 1, skin.hint)
    // When it was asked, as a person reads a time — and as it was written
    // down where that cannot be read, rather than a guess at what it meant.
    const at = Date.parse(view.server.asked ?? '')
    const asked = Number.isNaN(at) ? view.server.asked : facts.date(at)
    wrap(
      view.server.on
        ? asked
          ? `last asked ${asked}`
          : 'never asked what it offers'
        : view.server.startedOn
          ? 'off — turned off since Tade started, and disconnected'
          : 'off — never connected',
      1,
      skin.hint,
    )
    if (view.server.fetches) wrap(FETCHES, 1, skin.waiting)
    // What turning it on means, said on the rows where turning it on is the
    // decision in front of you — the same rule the credential note goes by,
    // and for the same reason: three lines true of every server, on every
    // server's page forever, is the footnote nobody reads. Nothing in Tade
    // holds the program to anything, which is why it is said at all.
    if (!view.server.on) wrap(SERVER_RUNS_AS_YOU, 1, skin.hint)
    if (view.server.install) wrap(`install: ${view.server.install}`, 1, skin.hint)
    if (view.server.note) wrap(view.server.note, 1, skin.hint)
    for (const dropped of view.server.dropped) {
      wrap(`${dropped.name} is not offered: ${dropped.why}`, 1, skin.waiting)
    }
  }

  if (view.folder) {
    lines.push(blank(form))
    wrap(`Yours, from ${view.folder}`, 1)
  }
  return lines
}
