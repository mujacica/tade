import { type InboxRow, intakeFrom, type TadeEvent, watchedFrom } from '@tade/core'
import { surfaceOf } from '@tade/web'
import type { TemplateDeps } from '@tade/workbench'
import { inboxFrom, intakeMachine } from '@tade/workbench'
import type { Frame } from '../frame.ts'
import { withTranscript } from '../model.ts'
import type { PanelInputs } from '../panels.ts'
import { problem } from '../transcript.ts'
import { type Actions, type Subject, type Submits, type Wiring, why } from './context.ts'
import { sayDue } from './intake-reply.ts'
import { type FactoryHeld, nothingHandedOver } from './web-beat.ts'
import { Bodies, doorsOf, factoryHeld, titlesOf, wouldOf } from './web-factory.ts'
import { Workflows } from './workflows.ts'

// What has been handed to this Tade from outside, folded for what still reads
// it: the away view's factory floor (`factory`) and what each source is told
// back (`sayDue`). A Tade Server's held Tade (`Heart.alone`) is where requests
// arrive; this machine's window draws none of them — no section down the side
// and no page to approve one on — and its stored workflows are this subject's.
//
// **It derives, it does not remember.** The rows are a fold of the journal and
// the task files (`inboxFrom`) — the whole journal's lines about intake
// (`Live.inboxLines`), never the window's last 500, which a request handed
// over before a busy afternoon is not in — refolded when the journal grows
// rather than on every frame: reading a task file per request per frame is
// exactly the sort of poll this window does not do.
// Nothing is cached that the journal could answer — what is held is the last
// answer, not a second copy of the truth.

/**
 * The journal lines a row is folded out of.
 *
 * Four are intake's own; the other four are what became of the work it made —
 * a park lifted or put back, a task made or removed, an agent started, a task
 * finished. A line of any other type cannot change a row, so it never costs a
 * read.
 */
const INBOX_LINES = new Set<string>([
  'intake_received',
  'intake_accepted',
  'intake_refused',
  'intake_held',
  'intake_replied',
  'state_change',
  'task_created',
  'task_removed',
  'queue_held',
  'queue_changed',
  'run_started',
  'box_started',
  'task_done',
])

/** The lines after `seq`, walked back from the newest end, which is where they are. */
function linesAfter<T extends { seq: number }>(events: readonly T[], seq: number): readonly T[] {
  let from = events.length
  while (from > 0 && (events[from - 1]?.seq ?? seq) > seq) from--
  return events.slice(from)
}

export class Intake implements Subject {
  private readonly wire: Wiring
  /**
   * The `seq` of the newest line the last look took in, or -1 for "all of it".
   *
   * **A sequence number, never a count.** `Live.events` is the last 500 lines,
   * kept by splicing, so once it is full its length stays 500 whatever it
   * hears — and a mark kept as a length never moved again, so the inbox
   * stopped refolding for the rest of the session. A `seq` is only to be
   * trusted inside one window's lifetime, because a compaction at open can
   * hand the next window lower numbers (`compactJournal`); this object dies
   * with its window, and a newest line older than the mark is still read as
   * everything being new rather than nothing.
   */
  private folded = -1
  /** A fold under way, so a slow one is never started twice. */
  private folding: Promise<void> | null = null
  /**
   * The status look the reviews were last compared from, and what they were.
   *
   * **A review opening writes no line.** Status sees a pull request on the
   * forge and appends nothing, so no `INBOX_LINES` type moves for it, and the
   * answer that names it (`Up for review: …`) waited for whatever line came
   * next — often the task finishing, which says `Finished` instead. Status
   * hands back a new world per look, so comparing it is free, and only a new
   * one costs a walk of its tasks.
   *
   * **Nor does a task's derived state moving to `review`** — `deriveState` is
   * a query, and the plain `Up for review.` to every other source is read off
   * the panes — so the panes in review are compared the same way, from the
   * same look's new array.
   */
  private reviewsOf: unknown = null
  private panesOf: unknown = null
  private reviewsWere = ''
  /**
   * The factory floor as the away view takes it, and when it was last built.
   *
   * **Held here because this is what already folds the inbox.** The away view
   * may start no work to answer a request, so everything it reads has to be a
   * value the window keeps — and the inbox and the bodies are two reads this
   * subject is already the right place for. `web.ts` asks for it through one
   * method (`AwayDeps.factory`) and knows nothing about either.
   */
  private floor: FactoryHeld = nothingHandedOver()
  private readonly bodies = new Bodies()

  /**
   * The stored workflows, which this subject owns rather than being a subject
   * of their own — `wire/rows.ts`' shape, and its argument: the inbox and the
   * workflows its grants stamp from are one surface area, and a second entry
   * in `app.ts` for something that only ever answered about templates would be
   * wiring with nothing of its own to wire.
   */
  private readonly workflows: Workflows

  constructor(wire: Wiring) {
    this.wire = wire
    this.workflows = new Workflows(wire)
  }

  /** What the open page needs: the workflow being written, when that is the page. */
  panel(): Frame['panel'] {
    return this.wire.state.panel?.kind === 'workflow' ? this.workflows.panel() : {}
  }

  actions(): Actions {
    return {
      // A command rather than a control on a heading, for `/away`'s reason:
      // this is a page whose whole subject is off until somebody writes a
      // template, and a chip in every window for a feature nobody has used
      // costs the heading a column to say nothing. `/` lists it and `ctrl+k`
      // finds it.
      '/workflows': (name: string) => this.workflows.open(name.trim()),
    }
  }

  submits(): Submits {
    return {
      workflow: (panel, choice) =>
        choice === 'choose'
          ? this.workflows.choose(panel)
          : this.workflows.from(panel, choice ?? ''),
    }
  }

  /** What a panel's keys need that it does not hold: the workflow form's fields. */
  inputs(): PanelInputs {
    return this.workflows.inputs()
  }

  /**
   * Refold when a line the inbox actually depends on has been written, and no
   * more often than that.
   *
   * The journal grows constantly while agents work — a `usage` line every few
   * seconds — and refolding reads a task file per request, so "the journal
   * grew" is far too cheap a signal: forty requests would be forty file reads
   * every time somebody's agent spent a penny. So only the new lines are
   * looked at, and only the types that can change a row (`INBOX_LINES`)
   * cause a read. Everything else only moves the mark.
   *
   * **The tail only says what moved; the fold reads the whole journal.** So
   * the first look, and one with the mark set back, folds whatever the tail
   * holds: a tail of nothing but `usage` is a busy machine, not an empty
   * inbox.
   */
  look(): void {
    if (this.folding) return
    const events = this.wire.live?.events ?? []
    const newest = events.at(-1)?.seq ?? -1
    const reviewed = this.reviewsMoved()
    if (newest === this.folded && !reviewed) return
    const all = this.folded === -1
    const fresh = newest < this.folded ? events : linesAfter(events, this.folded)
    this.folded = newest
    if (!all && !reviewed && !fresh.some((event) => INBOX_LINES.has(event.type))) return
    this.folding = this.fold(this.wire.live?.inboxLines ?? [])
      .catch((err: unknown) => this.couldNotRead(err))
      .finally(() => {
        this.folding = null
      })
  }

  private async fold(events: readonly TadeEvent[]): Promise<void> {
    const rows = await inboxFrom({
      home: this.wire.opts.client.home,
      events,
      states: new Map(this.wire.state.panes.map((pane) => [pane.task, pane.state])),
    })
    await this.rebuild(rows, events)
    await this.sayDue(rows, events)
  }

  /**
   * The away view's own fold, rebuilt whenever the inbox was.
   *
   * Awaited inside the fold rather than scheduled beside it, so there is one
   * thing in flight and the collections a phone reads are never half a
   * refold's worth of two different worlds. Nothing here throws into the
   * fold: a read that failed leaves the sentence it failed with on the row it
   * is about (`Bodies`), and the rest of the floor is still answered.
   */
  private async rebuild(rows: readonly InboxRow[], events: readonly TadeEvent[]): Promise<void> {
    const home = this.wire.opts.client.home
    await this.bodies.fill(home, rows)
    const efforts = this.efforts()
    this.floor = factoryHeld({
      rows,
      bodies: this.bodies.byItem(rows),
      titles: titlesOf(events),
      efforts,
      would: await wouldOf(this.reads(), rows),
      doors: doorsOf({
        config: this.wire.opts.config,
        watched: (schedule) => this.wire.live?.watchedOf(schedule) ?? watchedFrom([], schedule),
        schedules: this.wire.opts.client.schedules(),
        watches: this.wire.opts.extensions?.watches() ?? null,
      }),
    })
    this.wire.draw()
  }

  /** What `intakeWouldRun` reads: a home, a config and the journal's own reader. */
  private reads(): TemplateDeps {
    return {
      home: this.wire.opts.client.home,
      config: this.wire.opts.config,
      scope: this.wire.opts.client.scope,
      // The journal through its own reader, as the open page does: a filter
      // answered by hand over the window's held fold is a second
      // implementation of `EventFilter` that silently ignores whatever it was
      // not written for.
      events: (filter) => this.wire.opts.client.log.read(filter),
    }
  }

  /** Which effort each task names, so a request can point at its run. */
  private efforts(): Map<string, string> {
    const out = new Map<string, string>()
    for (const project of this.wire.live?.world?.projects ?? []) {
      for (const task of project.tasks) if (task.effort) out.set(task.id, task.effort)
    }
    return out
  }

  /**
   * The review status reports for each task, open or merged: what an answer on
   * GitHub links to as up for review. Status's own look at the forge, never
   * anything an agent said about its work.
   */
  private reviews(): Map<string, string> {
    const out = new Map<string, string>()
    for (const project of this.wire.live?.world?.projects ?? []) {
      for (const task of project.tasks) {
        const pr = task.git?.pr
        if (pr && pr.state !== 'closed' && pr.url) out.set(task.id, pr.url)
      }
    }
    return out
  }

  /**
   * Whether the reviews status reports changed since the last look compared
   * them: a review opened is a status that just became true, and is said now
   * rather than on the next line the journal happens to get. A closed one moves
   * it too, which is one fold that finds nothing due. A task whose state became
   * `review` is the same news for a source that is not GitHub; only `review`,
   * because no other state changes a saying and working ↔ blocked flips often.
   */
  private reviewsMoved(): boolean {
    const world = this.wire.live?.world ?? null
    const panes = this.wire.state.panes
    if (world === this.reviewsOf && panes === this.panesOf) return false
    this.reviewsOf = world
    this.panesOf = panes
    const were = [
      ...[...this.reviews()].map(([task, url]) => `${task} ${url}`),
      ...panes.filter((pane) => pane.state === 'review').map((pane) => `${pane.task} review`),
    ]
      .sort()
      .join('\n')
    if (were === this.reviewsWere) return false
    this.reviewsWere = were
    return true
  }

  /** The floor, for whoever hands it to the away view. */
  factory(): FactoryHeld {
    return this.floor
  }

  /**
   * Tell each source where its request got to, if the owner granted that.
   *
   * **Here, in the fold, because this is the moment a status becomes true.**
   * The rows were just refolded out of the lines that moved — accepted,
   * started, finished, parked again — so what is due is exactly what has
   * changed, and there is no clock of its own and nothing kept between refolds.
   * `outboxFor` reads what has already gone out of the same journal, which is
   * why a window reopening says nothing twice.
   *
   * It cannot loop: posting writes `intake_replied`, which refolds, and the
   * second fold finds that saying already said. One status per saying, ever.
   */
  private async sayDue(rows: readonly InboxRow[], events: readonly TadeEvent[]): Promise<void> {
    const quiet = await sayDue({
      client: this.wire.opts.client,
      config: this.wire.opts.config,
      host: this.wire.opts.extensions ?? null,
      now: this.wire.now(),
      rows,
      items: intakeFrom(events),
      schedules: this.wire.opts.client.schedules(),
      machine: intakeMachine(),
      publicName: surfaceOf(this.wire.opts.config.surfaces.web).publicName,
      reviews: this.reviews(),
    }).catch((err: unknown) => [`nothing could be said back to a source: ${why(err)}`])
    // Only what nobody at a source ever saw. Everything else about a reply —
    // a grant that is off, a cap, a status already said — is the rule working
    // and is said nowhere, because a line per refold is a line nobody reads.
    for (const said of quiet) {
      this.wire.put(
        withTranscript(this.wire.state, problem(this.wire.state.transcript, said, this.wire.now())),
      )
    }
    if (quiet.length > 0) this.wire.draw()
  }

  /**
   * The fold could not be done, said once.
   *
   * **Not swallowed**, which is what it was: the rows it was going to replace
   * are still there, so a caught-and-dropped failure leaves the away view
   * reading the last answer that worked for as long as the window is open, and a
   * request that arrived afterwards is invisible rather than late. A look that
   * could not look is not a look that found nothing, and this is the sentence
   * that says which — once, because the fold runs again on the next line
   * written and a reason repeated every second is a reason nobody reads.
   */
  private couldNotRead(err: unknown): void {
    const said = `what has been handed to this machine could not be read: ${why(err)}`
    this.wire.put(
      withTranscript(this.wire.state, problem(this.wire.state.transcript, said, this.wire.now())),
    )
    this.wire.draw()
  }
}
