import { queueStateOf, taskOrigin } from '@tade/core'
import { anotherActs, NEVER_TOLD } from '../away.ts'
import {
  byDestination,
  forAgent,
  forDocument,
  forTade,
  hunkFor,
  type LineComment,
  saidOf,
  withComment,
} from '../comments.ts'
import type { ParsedDiff } from '../diff.ts'
import type { Frame } from '../frame.ts'
import { shownName, withTranscript } from '../model.ts'
import type { CommentChoice, Composing } from '../panels/comment.ts'
import type { DiffPanel } from '../panels/diff/state.ts'
import type { FilePanel } from '../panels/file/state.ts'
import type { PanelInputs } from '../panels.ts'
import { youSaid } from '../transcript.ts'
import { flash, notify, type Subject, type Wiring, why } from './context.ts'
import { wireAbout } from './talk-wire.ts'

// Comments on lines of a diff: kept here, by the review they are on, until
// they are sent — together, however many files they are spread over. And
// comments on the passages of a document a task produced (`Shown.document`),
// kept by that document and sent to the task that wrote it, as one message
// quoting each passage (`forDocument`).
//
// Where each goes was chosen on the comment itself: Tade by default, as a turn
// of the person's own, or straight to an agent over `steer` — and to one that
// has stopped, finished work included, as the message it is opened again with
// where it left off, if it was told something before (`Agents.tellReopening`,
// the same door as Send all on a page). What each is told
// is `comments.ts`'s, and the one rule that matters is kept there: only the
// words are the person's, so only the words go under their heading and into
// `said`.
//
// Kept in memory and nowhere else, like what is half-written on the line:
// Tade owns no state, and a comment nobody sent is a draft.

/**
 * The change a diff panel is showing, for a comment on it: whose it is — a
 * task, or `''` for the checkout's own — the file as git names it there, and
 * git's answer (`Files.shown`).
 */
export interface Shown {
  task: string
  path: string
  diff: ParsedDiff | null
  /**
   * The document a task produced, where the file is one (`Files.documentAt`):
   * then a comment is on a passage of it, and goes to that task's agent.
   */
  document?: { task: string; name: string }
}

/**
 * The review a change's comments are kept under, its task; a document's are
 * kept apart from the change of the task that wrote it, under its name.
 */
export function reviewOf(shown: Pick<Shown, 'task' | 'document'>): string {
  return shown.document ? `${shown.document.task}\u001f${shown.document.name}` : shown.task
}

/** The task a review is of, out of its key (`reviewOf`). */
const taskOf = (review: string): string => review.split('\u001f')[0] ?? review

/** What this subject needs of the rest of the window. */
export interface CommentsDeps {
  /** The change the open diff panel shows: whose, which file, and what git said about it. */
  shown(): Shown | null
  /** The orchestrator asked as a turn of the person's: their words, and Tade's paragraph above them. */
  ask(words: string, about: string, task: string): Promise<string>
  /** Whether there is an orchestrator to ask yet: comments for it wait, kept, until there is. */
  listening(task: string): boolean
  /** Their words, written down as they said them (`said`). */
  remember(words: string, task: string): void
  /**
   * Say a message to a task's agent, opening a stopped one again where it left
   * off first, if it was told something before (`Agents.tellReopening`).
   */
  tell(task: string, message: string): Promise<'told' | 'reopened' | 'untold' | 'nowhere' | 'busy'>
  /** Why Send may not open this task's stopped agent though it was told before (`sendRefused`), or null. */
  refused(task: string): string | null
  /**
   * Whether sending to this task's agent opens it again: the page's own answer
   * (`ableOn`'s `reopen`), so the window and the Desk say the same. Absent, never.
   */
  reopens?(task: string, verb: 'review' | 'annotate'): boolean
}

/** A review's comments as a panel is handed them, kept by identity between frames. */
interface Handed {
  kept: readonly LineComment[]
  path: string
  here: readonly LineComment[]
}

export class Comments implements Subject {
  private readonly wire: Wiring
  private readonly deps: CommentsDeps
  /** What has been written and not sent, by the review it is on (its task). */
  private readonly kept = new Map<string, readonly LineComment[]>()
  /** The last answer each fact was, so a frame that changed nothing hands over the same objects. */
  private handed: Handed | null = null
  private chosen: { panes: unknown; review: string; choices: CommentChoice[] } | null = null

  constructor(wire: Wiring, deps: CommentsDeps) {
    this.wire = wire
    this.deps = deps
  }

  panel(): Frame['panel'] {
    const shown = this.open() ? this.deps.shown() : null
    if (!shown) return {}
    const all = this.kept.get(reviewOf(shown)) ?? NONE
    return {
      comments: {
        here: this.here(all, shown.path),
        total: all.length,
        ...(shown.document ? { passages: true } : {}),
        ...(this.reopening(all, shown) ? { reopens: true } : {}),
      },
      commentTo: this.choices(shown),
    }
  }

  inputs(): PanelInputs {
    const shown = this.open() ? this.deps.shown() : null
    if (!shown) return {}
    const all = this.kept.get(reviewOf(shown)) ?? NONE
    return {
      comments: this.here(all, shown.path),
      drafted: all.length,
      commentTo: this.choices(shown),
      ...(shown.document ? { passages: true } : {}),
    }
  }

  /** Whether Send opens an agent again: one the kept comments go to has stopped and was told before. */
  private reopening(all: readonly LineComment[], shown: Shown): boolean {
    const reopens = this.deps.reopens
    if (all.length === 0 || reopens === undefined) return false
    const verb = shown.document ? 'annotate' : 'review'
    return byDestination(all).some((one) => one.to !== 'tade' && reopens(one.to.agent, verb))
  }

  /** How many are kept on a review (its task): what its Send would send. */
  count(review: string): number {
    return this.kept.get(review)?.length ?? 0
  }

  /** What a press in a diff panel asked of the comments: keep the one written, or send them all. */
  async submit(panel: FilePanel | DiffPanel, choice: string): Promise<void> {
    const shown = this.deps.shown()
    if (!shown) return
    const review = reviewOf(shown)
    if (choice === 'send') return this.send(review)
    const box = panel.kind === 'file' ? boxOf(panel) : panel.composing
    if (choice !== 'comment' || !box) return
    const written = {
      task: shown.task,
      path: shown.path,
      line: box.line,
      side: box.side,
      // Exactly as typed: nothing here trims, tidies or rewords it.
      words: box.words,
      to: box.to,
    }
    // On a document, the passage is what was selected — or the line — and
    // there is no hunk: it goes to the task that wrote it, whoever the box said.
    const comment: LineComment = shown.document
      ? {
          ...written,
          to: { agent: shown.document.task },
          hunk: [],
          passage: box.text,
          document: shown.document.name,
        }
      : { ...written, hunk: hunkFor(shown.diff, box, box.text) }
    this.kept.set(review, withComment(this.kept.get(review) ?? NONE, comment))
    const open = this.wire.state.panel
    if (open?.kind === 'file')
      this.wire.put({ ...this.wire.state, panel: { ...open, asking: null } })
    if (open?.kind === 'diff')
      this.wire.put({ ...this.wire.state, panel: { ...open, composing: null } })
    const count = this.count(review)
    flash(
      this.wire,
      box.words.trim() === ''
        ? `comment on line ${box.line} taken back`
        : `comment kept · ${count} to send`,
    )
  }

  /**
   * Every comment on a review, sent: those to Tade as one turn of the person's,
   * and those to each agent as one message to it. What could not be delivered
   * is kept and said, so nothing typed is lost to an agent that had stopped.
   */
  async send(task: string): Promise<void> {
    const all = this.kept.get(task) ?? NONE
    if (all.length === 0) return
    const left: LineComment[] = []
    const told: string[] = []
    for (const group of byDestination(all)) {
      const count = `${group.comments.length} comment${group.comments.length === 1 ? '' : 's'}`
      if (group.to === 'tade') {
        if (!this.deps.listening(taskOf(task))) {
          left.push(...group.comments)
          notify(this.wire, `the orchestrator is not listening yet — ${count} for Tade kept`)
          continue
        }
        // Their words alone are what they said: never the hunk, which an agent wrote.
        for (const comment of group.comments) this.deps.remember(comment.words, comment.task)
        const wire = wireAbout(this.wire, taskOf(task))
        wire.put(
          withTranscript(
            wire.state,
            youSaid(wire.state.transcript, saidOf(group.comments), wire.now()),
          ),
        )
        const { about, words } = forTade(group.comments)
        // The turn is the orchestrator's to answer, in the conversation, like
        // anything typed on the line: nothing here waits for it.
        void this.deps.ask(words, about, taskOf(task))
        told.push(`${count} to Tade`)
        continue
      }
      const agent = group.to.agent
      // A document's, quoted passage by passage; a change's, hunk by hunk.
      const name = group.comments[0]?.document
      const message =
        name === undefined
          ? forAgent(group.comments, agent)
          : forDocument(
              group.comments.map((one) => ({
                passage: one.passage ?? '',
                line: one.line,
                words: one.words,
              })),
              name,
            )
      // `reopens`, as Send all is drawn by: never open what another act starts.
      const refused = this.deps.refused(agent)
      if (refused !== null) {
        left.push(...group.comments)
        notify(this.wire, `${this.nameOf(agent)} was not told ${count}: ${refused}`)
        continue
      }
      try {
        const came = await this.deps.tell(agent, message)
        if (came === 'told' || came === 'reopened') {
          const again = came === 'reopened' ? ', opened again where it left off' : ''
          told.push(`${count} to ${this.nameOf(agent)}${again}`)
          continue
        }
        left.push(...group.comments)
        notify(this.wire, `${this.nameOf(agent)} was not told ${count}: ${notToldSays(came)}`)
      } catch (err) {
        left.push(...group.comments)
        notify(this.wire, `${this.nameOf(agent)} was not told ${count}: ${why(err)}`)
      }
    }
    if (left.length > 0) this.kept.set(task, left)
    else this.kept.delete(task)
    if (told.length > 0) flash(this.wire, `sent ${told.join(', ')}`)
    this.wire.draw()
  }

  /** Whether a diff panel is what is open: nothing is said about comments anywhere else. */
  private open(): boolean {
    const kind = this.wire.state.panel?.kind
    return kind === 'file' || kind === 'diff'
  }

  /** The comments on the file in front of you, the same array while nothing about them moved. */
  private here(kept: readonly LineComment[], path: string): readonly LineComment[] {
    const last = this.handed
    if (last && last.kept === kept && last.path === path) return last.here
    const here = kept.filter((one) => one.path === path)
    this.handed = { kept, path, here }
    return here
  }

  /**
   * Who a comment can go to: Tade, then the agent whose change it is — which is
   * where tab goes first, running or not — then every other agent running in
   * the project.
   */
  private choices(shown: Shown): CommentChoice[] {
    const task = shown.task
    const panes = this.wire.state.panes
    const review = reviewOf(shown)
    const last = this.chosen
    if (last && last.panes === panes && last.review === review) return last.choices
    // A document's comments go to the task that wrote it, and nobody else.
    if (shown.document) {
      const pane = panes.find((one) => one.task === task)
      const label = pane ? shownName(pane) : task
      const choices: CommentChoice[] = [{ to: { agent: task }, label }]
      this.chosen = { panes, review, choices }
      return choices
    }
    const project = task ? task.split('/')[0] : this.wire.state.project
    // The change's own agent whether or not it is running: it is the one the
    // person means, and one that has stopped is opened again by Send where it
    // was told something before, and says why not where it was not.
    const own = panes.filter((pane) => pane.task === task)
    const rest = panes.filter(
      (pane) => pane.task !== task && pane.lane !== null && pane.project === project,
    )
    const choices: CommentChoice[] = [
      { to: 'tade', label: 'Tade' },
      ...[...own, ...rest].map((pane) => ({ to: { agent: pane.task }, label: shownName(pane) })),
    ]
    this.chosen = { panes, review, choices }
    return choices
  }

  private nameOf(task: string): string {
    const pane = this.wire.state.panes.find((one) => one.task === task)
    return pane ? shownName(pane) : task
  }
}

const NONE: readonly LineComment[] = []

/**
 * Why Send — the window's, or a share's Send to agent — may not open this
 * task's stopped agent, though it was told before: what is another act's to
 * start (`anotherActs`, the half of `reopens` the door's `toldAnything` does
 * not ask), over the facts Send all's row is built from, out of Live's last
 * look. Null where it may go, and for one running, which is told and not
 * opened; a task Tade has not looked at is refused, since nothing can say.
 */
export function sendRefused(wire: Pick<Wiring, 'opts' | 'live'>, task: string): string | null {
  if (wire.opts.client.runs().some((run) => run.task === task)) return null
  const live = wire.live
  const one = live?.world?.projects.flatMap((project) => project.tasks).find((t) => t.id === task)
  if (!live || !one) return `Tade has not looked at ${task} yet`
  const facts = live.queueFacts()
  const queued = live.queued.find((item) => item.task === task)
  return anotherActs({
    queue: queued ? queueStateOf(queued, facts).kind : '',
    origin: taskOrigin(one.by).kind,
    parked: one.parked === true,
    finished: facts.finished.has(task),
  })
}

/** Why an agent that has stopped was not opened again to be told: Send's, and a share's Send to agent. */
export function notToldSays(came: 'untold' | 'nowhere' | 'busy'): string {
  if (came === 'untold') return NEVER_TOLD
  if (came === 'nowhere') return 'where it works is not known'
  return 'it is being opened already'
}

function boxOf(panel: FilePanel): Composing | null {
  return panel.asking?.kind === 'comment' ? panel.asking.box : null
}
