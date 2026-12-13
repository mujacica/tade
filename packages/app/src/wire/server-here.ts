import type { Frame, HereThere, NoteShown } from '../frame.ts'
import { elsewhereOf, type Machines, placeIn } from '../machines.ts'
import { sectionOpen } from '../model.ts'
import type { NoteThere, PeekAskThere, PeekThere } from '../servers.ts'
import { THERE_ONLY } from '../side.ts'
import { type Actions, notify, type Subject, type Wiring, why } from './context.ts'

// What the side draws of a project's checkout and notes while you stand in it
// on a linked server — CHANGES, FILES, GIT and NOTES — as that server's Tade
// says them (`peek` over `tade/1`, `@tade/protocol`'s `peek.ts`): for the
// agent in front there, or the project's own checkout with none, with the
// folders you opened in FILES. The server reads them by the rule this
// window's own side reads its checkout (`hereOf`), an agent in a box in its
// box, so the side there is the side here.
//
// **Asked only while you stand there**, at most every `PEEK_EVERY_MS` and at
// once when what you look at moves — another agent, a folder opened — one ask
// at a time. Until an answer about what is in front of you comes, the side
// says `…`, as it does here before git has answered; an answer about
// something else is never drawn under it. **What it could not read is said**
// in the strip, once until it says something else: a box no node holds, a
// server too old to be asked.
//
// **What is drawn there is opened and changed there.** A file, a change, the
// branch, the path and a note in the side are that machine's, and a press on
// one (`THERE_ONLY`, carried by `side.ts`) says so in words rather than
// opening or changing this machine's own file, branch or note of that name.

/** How often what is in front of you there is asked again while nothing about it moved. */
export const PEEK_EVERY_MS = 3_000

/** What looking at a server's checkout needs of the window. */
export interface ServerHereDeps {
  /** The machines as folded now: the linked servers. */
  machines(): Machines
  /** One peek asked of the linked server named: its answer, or thrown with why. Null where it is no server. */
  peek(machine: string, ask: PeekAskThere): Promise<PeekThere> | null
}

export class ServerHere implements Subject {
  private readonly wire: Wiring
  private readonly deps: ServerHereDeps
  /** What the newest answer was about, and the answer. */
  private held: { key: string; here: HereThere } | null = null
  /** What was last asked, and when. */
  private asked: { key: string; at: number } | null = null
  private asking = false
  /** What was last said of what could not be read, so it is said once. */
  private said: string | null = null

  constructor(wire: Wiring, deps: ServerHereDeps) {
    this.wire = wire
    this.deps = deps
  }

  facts(): Partial<Frame> {
    const state = this.wire.state
    const place = elsewhereOf(state)
    if (place === null) return {}
    const found = placeIn(this.deps.machines(), place)
    if (!found?.project || found.machine.link !== 'live') return this.heldFor(null)
    const agent = place.agent
    const task =
      agent !== undefined && found.project.agents.some((one) => one.id === agent) ? agent : null
    const ask: PeekAskThere = {
      project: place.project,
      task,
      open: sectionOpen(state, 'files', false) ? [...state.expanded] : null,
    }
    const key = `${place.machine}\0${JSON.stringify(ask)}`
    const now = this.wire.now()
    if (!this.asking && (this.asked?.key !== key || now - this.asked.at >= PEEK_EVERY_MS)) {
      this.ask(place.machine, ask, key, now)
    }
    return this.heldFor(key)
  }

  /** A press on what only that machine opens — a file, a change, the branch, the path, a note — said, never done here. */
  elsewhere(): Actions {
    const place = elsewhereOf(this.wire.state)
    if (place === null) return {}
    const there = () => {
      notify(this.wire, onlyThere(place.machine))
      this.wire.draw()
    }
    return { [THERE_ONLY]: there, 'open-path': there, 'forget-note:': there }
  }

  private heldFor(key: string | null): Partial<Frame> {
    return this.held !== null && this.held.key === key ? { remoteHere: this.held.here } : {}
  }

  private ask(machine: string, ask: PeekAskThere, key: string, now: number): void {
    const asking = this.deps.peek(machine, ask)
    this.asked = { key, at: now }
    if (asking === null) return
    this.asking = true
    asking
      .then(
        (peek) => {
          this.held = { key, here: hereOf(machine, peek) }
          this.say(peek.unread === null ? null : `${machine}: ${peek.unread}`)
        },
        (err: unknown) => this.say(`${machine}: ${why(err)}`),
      )
      .finally(() => {
        this.asking = false
        this.wire.draw()
      })
  }

  /** Said in the strip once, until it says something else: and nothing where all was read. */
  private say(said: string | null): void {
    if (said === this.said) return
    this.said = said
    if (said !== null) notify(this.wire, said)
  }
}

/** Why a file, a branch or a note drawn from a server is not opened or changed from here. */
export function onlyThere(machine: string): string {
  return `that is ${machine}’s, and is opened or changed on ${machine}: open its agent’s terminal with enter, or ask its orchestrator on its tab`
}

/** A peek as the side draws it: the same shapes as this window's own checkout. */
export function hereOf(machine: string, peek: PeekThere): HereThere {
  const where = peek.where
  return {
    machine,
    project: peek.project,
    task: peek.task,
    changes: peek.changes,
    base: peek.base,
    files: peek.files,
    marks: peek.marks,
    where: where && {
      repo: where.repo,
      branch: where.branch,
      base: where.base,
      worktree: where.worktree,
      path: where.path,
      shownPath: where.path,
      links: where.links,
    },
    notes: peek.notes.map(noteOf),
    retired: peek.retired.map(noteOf),
  }
}

/** A note as it was sent: word for word, and `…` where the rest of it was not. */
function noteOf(note: NoteThere): NoteShown {
  const { cut, text, ...rest } = note
  return { ...rest, text: cut > 0 ? `${text}…` : text }
}
