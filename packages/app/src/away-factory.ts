import type { InboxRow, SourceStanding, TaskState } from '@tade/core'
import type { IntakeIn, RunIn, RunStepIn, SourceIn, WouldIn } from '@tade/web'

// What the away view is handed about the factory floor, built out of what the
// window already holds.
//
// **Pure, like `away.ts`, and for the same reason**: the one place that
// decides what leaves the machine should be a function of its arguments. The
// bodies, the folds and the moment are all passed in; nothing here reads a
// file, a clock or the journal.
//
// **Nothing is spread.** `InboxRow` is already a path-free projection in the
// domain — the comment at the head of `intake-inbox.ts` says the body is in no
// type there — and it is *still* mapped field by field, because the next field
// somebody adds to it would otherwise arrive on a phone with nobody having
// decided it. That is the rule `away.ts` keeps for `Task` and the reason is
// not weaker here: an intake row carries a stranger's words, which the
// projection frames as material wherever it carries them.

/** What the window knows about one request beyond its row. */
export interface IntakeBody {
  /** The body as Tade wrote it into the context file, heading and all. */
  body: string | null
  /** Why there is nothing to read, in words. May name a file, so it is elided on the wire. */
  problem: string | null
}

/**
 * The requests, as the projection takes them.
 *
 * **Every row carries its body**, the words the window read when it folded the
 * inbox: a request somebody opens on a phone is read there, whether or not it
 * is waiting on anybody. What a device is shown of them is still its grant's
 * (`material`), and they cross framed as material, never instruction.
 */
export function intakeIn(rows: readonly InboxRow[], facts: IntakeFacts): IntakeIn[] {
  return rows.map((row) => one(row, facts, facts.bodies.get(row.item) ?? null))
}

/**
 * What the window knows about the requests beyond their rows.
 *
 * Four maps, and each of them is a fold the window already
 * has: the bodies it read when it folded the inbox, the titles out of the
 * `watch_found` lines, and which effort each task named.
 *
 * **The titles are in the journal and not on `InboxRow`**, which is correct
 * and is why they arrive separately: `intake-inbox.ts` keeps a stranger's
 * words out of its own type on purpose, and what a *watch* wrote down about
 * what it found is a different record. So the title is looked up by the
 * request's own item key rather than invented from its id — a row whose title
 * is `SHOP-1402` twice reads as a title nobody wrote, which it would be.
 */
export interface IntakeFacts {
  bodies: ReadonlyMap<string, IntakeBody>
  /**
   * What approving each request would start, by its item key.
   *
   * Only ever for the ones somebody is being asked to decide about: working
   * one out reads a task file per task, so a machine with forty answered
   * requests must not pay for forty of them on every fold.
   */
  would: ReadonlyMap<string, WouldIn>
  /** `<source>:<externalId>` → the title the watch found. Outside text. */
  titles: ReadonlyMap<string, string>
  /** Task id → the effort it names, so a request can point at its run. */
  efforts: ReadonlyMap<string, string>
}

function one(row: InboxRow, facts: IntakeFacts, body: IntakeBody | null): IntakeIn {
  return {
    item: row.item,
    source: row.source,
    externalId: row.externalId,
    project: row.project,
    state: row.state,
    because: row.because,
    grant: row.grant,
    stamp:
      row.template === null ? null : { name: row.template.name, version: row.template.version },
    revision: row.revision,
    taken: row.taken,
    hash: row.hash,
    ref: row.ref,
    watch: row.watch,
    schedule: row.schedule,
    mode: row.mode,
    attempts: row.attempts,
    tries: row.tries,
    said: [...row.said],
    unsent: row.unsent.map((reply) => ({
      saying: reply.saying,
      attempts: reply.attempts,
      problem: reply.problem,
    })),
    tasks: [...row.tasks],
    work: row.work.map((task) => ({
      task: task.task,
      parked: task.parked,
      started: task.started,
      finished: task.finished,
      held: task.held,
      state: task.state,
    })),
    run: row.tasks.map((task) => facts.efforts.get(task) ?? '').find((name) => name !== '') ?? '',
    at: row.at,
    // Nothing here offers approving: only a person at the machine approves a
    // request (the window's Intake panel, `tade intake approve`). Where one
    // stands is said out of `because` by another machine's window, whose Intake
    // panel draws this row (`machine-there.ts`); a page only counts the
    // waiting ones.
    title: facts.titles.get(row.item) ?? '',
    who: row.requester,
    url: row.url,
    material: body?.body ?? '',
    materialProblem: body?.problem ?? (body === null ? 'nothing here has read it yet' : ''),
    would: facts.would.get(row.item) ?? null,
  }
}

/**
 * The titles a watch found, by the request they are about.
 *
 * `watch_found` carries the finding's own key — `<source>:<externalId>:<revision>`
 * — and the title the source gave it. What a surface wants is the title of
 * *the request*, across every revision of it, so the key loses its revision
 * and the newest line wins: a ticket somebody renamed shows the name it has
 * now, which is the one a person would recognise.
 */
export function intakeTitles(
  found: readonly { key: string; title: string }[],
): Map<string, string> {
  const titles = new Map<string, string>()
  for (const one of found) {
    const parts = one.key.split(':')
    if (parts.length < 3) continue
    titles.set(parts.slice(0, 2).join(':'), one.title)
  }
  return titles
}

/** The doors, field by field. */
export function sourcesIn(rows: readonly SourceStanding[]): SourceIn[] {
  return rows.map((row) => ({
    source: row.source,
    state: row.state,
    because: row.because,
    grant: row.grant,
    accept: row.accept,
    reply: row.reply,
    names: row.names,
    mode: row.mode,
    template: row.template,
    projects: [...row.projects],
    allowed: row.allowed,
    watch: row.watch,
    schedule: row.schedule,
    every: row.every,
    lookedAt: row.lookedAt,
    workedAt: row.workedAt,
    found: row.found,
    fresh: row.fresh,
    left: row.left,
    trouble: row.trouble,
    until: row.until,
    handed: row.handed,
  }))
}

/** What one task of a run is, at its narrowest. The window already holds all of it. */
export interface RunTask {
  id: string
  project: string
  effort: string
  state: TaskState
  /** What its task file says it waits on, which is where the edges come from. */
  after: readonly { task: string; why: string }[]
  parked: boolean
  finished: boolean
  /** How many agents have been started on it. Two is a retry, and that is the history. */
  runs: number
  active: boolean
  checks: 'pass' | 'fail' | 'unknown'
  review: 'draft' | 'open' | 'merged' | 'closed' | null
  usd: number | null
}

/**
 * The runs, folded out of the task files that name each effort.
 *
 * **A run is an effort and nothing new** (`effortsIn`): the unit is one
 * ordinary task per repository, the grouping is the fold of the task files
 * naming it, and the edges are the `start.after` the queue's own rule already
 * reads. So nothing is kept, a removed task leaves the run correctly smaller,
 * and there is no second place for a run's shape to be wrong.
 *
 * The one thing computed here is the **layer**, which is what makes the graph
 * drawable on a phone: nought for a step that waits on nothing in this run,
 * and one more than the deepest thing it waits on otherwise. A wait on a task
 * outside the run is kept as an edge and does not deepen anything — it is a
 * dependency on work that is not part of this run, and counting it would push
 * a whole run down a column for a reason nothing on the screen explains.
 */
export function runsIn(
  tasks: readonly RunTask[],
  /** Which request each effort came from, and what it was stamped from. */
  from: ReadonlyMap<
    string,
    { item: string; source: string; stamp: RunIn['stamp']; retries: number }
  >,
): RunIn[] {
  const by = new Map<string, RunTask[]>()
  for (const task of tasks) {
    if (task.effort === '') continue
    by.set(task.effort, [...(by.get(task.effort) ?? []), task])
  }
  return [...by].map(([run, found]) => {
    const inOrder = [...found].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    const layers = layersOf(inOrder)
    const projects: string[] = []
    for (const task of inOrder) if (!projects.includes(task.project)) projects.push(task.project)
    const came = from.get(run) ?? null
    return {
      run,
      projects,
      steps: inOrder.map((task) => step(task, layers.get(task.id) ?? 0)),
      from: came === null ? null : { item: came.item, source: came.source },
      stamp: came?.stamp ?? null,
      retries: came?.retries ?? 0,
    }
  })
}

function step(task: RunTask, layer: number): RunStepIn {
  return {
    task: task.id,
    project: task.project,
    name: task.id.slice(task.project.length + 1) || task.id,
    state: task.state,
    layer,
    waits: task.after.map((wait) => ({ task: wait.task, why: wait.why })),
    finished: task.finished,
    parked: task.parked,
    runs: task.runs,
    active: task.active,
    checks: task.checks,
    review: task.review,
    usd: task.usd,
  }
}

/**
 * How deep each step is, by the longest path of waits inside the run.
 *
 * Walked rather than sorted, with a visited set, because **a cycle must not
 * hang the window**: `checkPlan` refuses a plan with one, but these are task
 * files on disk that anybody can edit and a projection may not assume
 * otherwise. A step inside a cycle gets the depth of the path that reached it
 * and the drawing is odd, which is the right failure: the page shows something
 * wrong-looking rather than the window stopping.
 */
export function layersOf(tasks: readonly RunTask[]): Map<string, number> {
  const inRun = new Map(tasks.map((task) => [task.id, task]))
  const depth = new Map<string, number>()
  const walk = (id: string, seen: ReadonlySet<string>): number => {
    const already = depth.get(id)
    if (already !== undefined) return already
    const task = inRun.get(id)
    if (task === undefined || seen.has(id)) return 0
    const mine = new Set([...seen, id])
    let deepest = -1
    for (const wait of task.after) {
      if (!inRun.has(wait.task)) continue
      deepest = Math.max(deepest, walk(wait.task, mine))
    }
    const layer = deepest + 1
    depth.set(id, layer)
    return layer
  }
  for (const task of tasks) walk(task.id, new Set())
  return depth
}
