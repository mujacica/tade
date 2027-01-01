import {
  bellDue,
  capArrived,
  cappedSays,
  capRoom,
  DEFAULT_MOST,
  type Decides,
  type DoneRule,
  decidesOf,
  defaultsMoved,
  describeWhen,
  expandHome,
  goneWatch,
  joined,
  madeByWords,
  newFindings,
  nothingStarted,
  orchestratorAbout,
  orchestratorName,
  ownerGone,
  ownerGoneSays,
  PAUSED_BY_CAP,
  PAUSED_BY_CLOSING,
  postsElsewhere,
  quietLook,
  quietSaid,
  runLanding,
  type Schedule,
  type ScheduleDoes,
  SchedulePosts,
  scheduleAbout,
  scheduleIdOf,
  sinceSaid,
  standingSchedules,
  TADE,
  TaskSize,
  type When,
  watchCapOf,
  watchedFrom,
} from '@tade/core'
import { BETTER_MODEL } from '@tade/extension-models/advice'
import { type ExtensionHost, troubleOf, troubleUntil, type WatchOffer } from '@tade/extensions-core'
import { GIT_MS, git, problemWith } from '@tade/status'
import type { Workbench } from '@tade/workbench'
import { readEverMade } from '@tade/workbench/schedules'
import { acknowledge } from '../flash.ts'
import type { Frame } from '../frame.ts'
import { openSchedule, type ScheduleView, withTranscript } from '../model.ts'
import { scheduleMenuItems } from '../panels/menu/state.ts'
import { promptPanel } from '../panels/small/state.ts'
import { foundMessage, scheduleView, scheduleViews } from '../queue.ts'
import { NEVER_RAN } from '../schedule-fold.ts'
import { hush, unhush } from '../schedules-view.ts'
import { isThere, refOf } from '../there.ts'
import { problem, tadeDid } from '../transcript.ts'
import {
  type Actions,
  type Menus,
  notify,
  type Prompts,
  type Subject,
  type Wiring,
  whenShort,
  why,
} from './context.ts'
import { type Tellable, tellOrKeep } from './handed.ts'
import { Kept } from './kept.ts'
import { offerModelAdvice } from './model-inbox.ts'
import { mayRun, type Network, networkOf, wasOffline } from './network.ts'
import { actOnFound, offerRun } from './proposals.ts'
import { scheduleModel, setScheduleSize, sizesForSchedule } from './schedule-size.ts'
import type { ThereDoor } from './server-agent.ts'
import { askStartSize, sizeItems } from './start-size.ts'
import { byOrchestrator, wireAbout } from './talk-wire.ts'
import { Wakes } from './wakes.ts'
import { mayWatch, type WatchTools, watchTools } from './watch-tools.ts'
import { notLooking } from './watch-where.ts'

export type { WatchTools } from './watch-tools.ts'

/** What a schedule's row and its menu offer to do to it. */
const CHANGES = [
  'open',
  'run',
  'pause',
  'resume',
  'remove',
  'rename',
  'size',
  'loud',
  'quiet',
] as const

/** How long a remote answer holds before a standing watch asks git again. */
const REMOTE_RECHECK_MS = 60_000

// Schedules are told, like notes, and run only while a window is open.
//
// There is no daemon: what is due is the rule, the journal and the clock, and
// runs that came due while no window was open are caught up once or skipped,
// as the schedule says, never once per run missed. A watch is a schedule that
// looks before it acts — Tade keeps where each look left off and every key
// found, so one finding never starts work twice, a start that failed included.
//
// A watch that reaches the network also reads one thing it does not own: the
// machine's reach for a network (`network.ts`). With none, its look does not
// happen at all — not a failed look, and not a red line per watch per timer.

/** What a schedule is asked for, in the words the orchestrator's tool takes. */
export interface ScheduleRequest {
  name: string
  project: string
  said: string
  /** When it runs; for a watch, how often it looks, which is the watch's own unless said. */
  when?: When
  /** Start an agent each time, told this. */
  agent?: string
  /** Ask the orchestrator this each time. */
  ask?: string
  /** Look with an extension's watch each time: `<extension>.<id>`. */
  watch?: string
  /** What the watch is turned on with. */
  input?: Readonly<Record<string, unknown>>
  /** What each new thing a watch finds becomes: an agent on it, or a question for the orchestrator. */
  found?: 'agent' | 'ask'
  /** At most this many agents one look starts; refused where the watch only tells. */
  most?: number
  /** Who decides whether the work it makes starts: the orchestrator unless said (`DECIDES`). */
  decides?: Decides
  /** The size work it starts takes; none leaves routing to the project and role. */
  size?: TaskSize
  done?: DoneRule
  missed?: 'once' | 'skip'
  by?: string
  /** Where its runs and findings land in the threads (`Schedule.posts`); omitted, where they always did. */
  posts?: SchedulePosts
  /** A watch's findings pushed and rung, not only counted in its thread (`findingLoud`); kept as it was unless said. */
  loud?: boolean
}

/**
 * Where a schedule posts, as asked, checked: `null` where it says nothing,
 * which is where its runs always landed. A place is read as somebody names it
 * (`#releases`, a project) through `placeOf`, so a run never lands in a place
 * nobody can open.
 */
async function postsOf(
  posts: SchedulePosts | undefined,
  placeOf: ((named: string) => Promise<string>) | undefined,
  topicOf?: (named: string) => Promise<string>,
): Promise<{ posts: SchedulePosts } | null> {
  if (posts === undefined || (posts.place === undefined && posts.thread === undefined)) return null
  const place =
    posts.place === undefined ? undefined : placeOf ? await placeOf(posts.place) : posts.place
  if (posts.thread?.startsWith('topic:')) await topicOf?.(posts.thread)
  const checked = SchedulePosts.safeParse({ ...posts, ...(place ? { place } : {}) })
  if (!checked.success)
    throw new Error(`posts: ${checked.error.issues.map((issue) => issue.message).join('; ')}`)
  return { posts: checked.data }
}

/**
 * Where a run that asks the orchestrator says to answer: the thread it landed
 * in (`runLanding`), Tade's sentence after the schedule's own words. Nothing
 * where the schedule says nothing, which is the message it always was.
 */
export function postInto(landing: { thread: string } | null): string {
  return landing === null
    ? ''
    : ` It posts in Threads: put your answer in its thread with tade_thread post, thread ${landing.thread}.`
}

/** Where a schedule's runs land, in words, for what setting one answers with. */
export function postsSaid(posts: SchedulePosts | undefined): string {
  if (posts === undefined || (posts.place === undefined && posts.thread === undefined)) return ''
  const place = posts.place?.startsWith('channel:')
    ? `#${posts.place.slice('channel:'.length)}`
    : posts.place?.slice('project:'.length)
  if (posts.thread === 'new')
    return ` Each run posts a thread of its own${place ? ` in ${place}` : ''}.`
  if (posts.thread) return ` Each run posts in ${posts.thread}.`
  return ` Each run posts in ${place}.`
}

/** What this subject needs from the rest of the window. */
export interface SchedulesDeps {
  /**
   * A place as somebody named it — `#releases`, `channel:releases`, a project —
   * as its key, or thrown in words where there is none (`ThreadTalk.place`).
   * Absent, a place is taken as written and checked only for its shape.
   */
  placeOf?(named: string): Promise<string>
  /** A topic a schedule is to post in, or thrown in words where whoever asks may not hear of it. */
  topicOf?(named: string): Promise<string>
  /** Where a schedule on another machine goes (`there.ts`); null where the window links nothing. */
  there?(): ThereDoor | null
  /** Something happened the orchestrator has not heard yet: it goes with the next thing said. */
  news(said: string, about?: string | null): void
  /**
   * The orchestrator, to tell now rather than with the next thing you say —
   * or, where it is not running or a tell fails, to keep as news and say so
   * (`tellOrKeep`), so what a schedule asks is never lost on the way. Asked
   * for at the moment of telling: the window makes it after this subject.
   */
  orchestrator(about?: string | null): Tellable
  /** Start whatever the queue can now start. */
  advanceQueue(): void
}

/** A look let go of because Tade is closing: not a failed look, so nothing is written or said. */
class LookLetGo extends Error {}

export class Schedules implements Subject {
  private readonly wire: Wiring
  private readonly deps: SchedulesDeps
  /** The schedules pass under way, if one is. */
  private pass: Promise<void> | null = null
  /** When each schedule was last run from this window, before the journal says so. */
  private readonly fired = new Map<string, number>()
  /** Watches looking now, so a slow look is never started twice. */
  private readonly lookingWith = new Map<string, Promise<string>>()
  /** Watches a doorbell rang for while they were looking: one more look each, after (`wake`). */
  private readonly owed = new Set<string>()
  /**
   * What a delivery named for a look, per schedule, until a look has been
   * handed it: its line is appended when the wake comes and read back into the
   * fold a moment later, so the look the wake starts would otherwise miss it.
   */
  private readonly rung = new Map<string, Set<string>>()
  /** Aborted once Tade is closing (`stop`): no look begins, and one still reading is let go of. */
  private readonly stopping = new AbortController()
  /** Whether this machine can reach a network: one answer, for every watch. */
  private readonly network: Network
  /** What `views` last made, kept: the fold asks for it every frame. */
  private readonly shown = new Kept<readonly ScheduleView[]>()
  /** The gone watches (`goneWatch`) this window has said its schedules no longer look for. */
  private readonly goneSaid = new Set<string>()
  /** What a gate is missing, as this window has asked the journal about (`sayMissing`). */
  private readonly missingSaid = new Set<string>()
  /** The schedules this window has said post in a channel that is not theirs any more. */
  private readonly elsewhereSaid = new Set<string>()
  /** The last origin answer per checkout; null is a look that failed, not one that found none. */
  private readonly remoteLooks = new Map<string, { at: number; present: boolean | null }>()
  /** What on this machine wakes a watch now (`wakes.ts`), heard from the first pass on. */
  readonly wakes: Wakes

  constructor(wire: Wiring, deps: SchedulesDeps) {
    this.wire = wire
    this.deps = deps
    this.network = networkOf(wire, (said) => deps.news(said))
    this.wakes = new Wakes(wire, (id) => this.wake(id))
  }

  /** Every schedule, as the SMART QUEUE shows it. */
  facts(): Partial<Frame> {
    return { schedules: this.views() }
  }

  /**
   * One key per change rather than one pattern over them all: a table says
   * what there is, and a regular expression says only what it happens to match.
   */
  actions(): Actions {
    return {
      ...Object.fromEntries(
        CHANGES.map((change) => [
          `schedule-${change}:`,
          (id: string) => this.onSchedule(id, change),
        ]),
      ),
      // Reading a watch's trouble and saying so. Nothing about the watch
      // changes: what is hushed is the sentence on its row, for as long as the
      // reason stays that reason — so the reason is read here rather than
      // passed in, and the row can never hush one failure by naming another.
      'schedule-hush:': (id: string) => {
        const reason = this.viewOf(id)?.watch?.looks[0]?.problem
        if (reason) this.wire.put(hush(this.wire.state, id, reason))
        this.wire.draw()
      },
    }
  }

  menus(): Menus {
    return {
      'schedule-size': {
        title: () => 'Size for future runs',
        items: sizeItems,
        choose: async ({ id }, item) => {
          await setScheduleSize(this.wire.opts.client, id, TaskSize.parse(item), 'you')
          notify(this.wire, `${id} will make ${item} tasks`)
          this.wire.draw()
        },
      },
      schedule: {
        title: (subject) => this.viewOf(subject.id)?.name ?? 'Automation',
        items: (subject) => {
          const door = isThere(subject.id) ? this.deps.there?.() : null
          if (door) return door.scheduleItems(subject.id)
          const one = this.viewOf(subject.id)
          if (!one) return []
          const items = scheduleMenuItems(one)
          if (one.size !== undefined)
            items.splice(2, 0, {
              id: 'schedule-size',
              label: 'Size…',
              note: one.size ?? 'route default',
            })
          // What it finds reaches a phone and this desktop, or only its thread's count.
          if (one.watch)
            items.splice(2, 0, {
              id: one.watch.loud ? 'schedule-quiet' : 'schedule-loud',
              label: one.watch.loud ? 'Make quiet' : 'Make loud',
              note: one.watch.loud ? 'pushes what it finds' : 'thread only',
            })
          return items
        },
        choose: (subject, item) => this.onSchedule(subject.id, item.slice('schedule-'.length)),
      },
    }
  }

  prompts(): Prompts {
    return {
      'rename-schedule': async (panel, text) => {
        if (!panel.target) return
        const door = isThere(panel.target) ? this.deps.there?.() : null
        if (door) {
          const said = await door.renameSchedule(panel.target, text)
          this.wire.put(acknowledge({ ...this.wire.state, panel: null }, said, this.wire.now()))
          return
        }
        const kept = await this.wire.opts.client.changeSchedule({
          id: panel.target,
          change: 'rename',
          name: text,
          by: 'you',
        })
        this.wire.put(
          acknowledge(
            { ...this.wire.state, panel: null },
            `now called ${kept?.name ?? text}`,
            this.wire.now(),
          ),
        )
      },
    }
  }

  /** Every schedule, as the SMART QUEUE shows it: kept until the journal moves or one comes due. */
  views(): readonly ScheduleView[] {
    const now = this.wire.now()
    const live = this.wire.live
    const due = (all: readonly ScheduleView[]) => all.some((one) => now >= (one.next[0] ?? now + 1))
    const client = this.wire.opts.client
    const made = () =>
      scheduleViews(client.schedules(), live, now, (one) => scheduleModel(client, one))
    return this.shown.of([live, live?.revision, this.wire.opts.config], made, due)
  }

  /** A schedule here, or one on another machine as this machine's are shown (`there.ts`). */
  private viewOf(id: string): ScheduleView | null {
    if (isThere(id)) return this.deps.there?.()?.schedule(id) ?? null
    return this.views().find((one) => one.id === id) ?? null
  }

  /** What is done to a schedule from the window: yours, and at once. */
  async onSchedule(id: string, change: string): Promise<void> {
    // One on another machine: the same press, carried there.
    if (isThere(id)) {
      const door = this.deps.there?.()
      if (door) return door.onSchedule(id, change)
      notify(this.wire, `this window does not link to ${refOf(id).machine}`)
      this.wire.draw()
      return
    }
    try {
      if (change === 'open') {
        this.wire.put(openSchedule(this.wire.state, id))
      } else if (change === 'size') {
        const one = this.viewOf(id)
        if (one?.size === undefined) throw new Error(`${id} does not make agents`)
        askStartSize(
          this.wire,
          { for: 'schedule', id },
          sizesForSchedule(this.wire.opts.client, one.id),
          one.size ?? 'medium',
        )
      } else if (change === 'rename') {
        const name = this.views().find((one) => one.id === id)?.name ?? ''
        this.wire.put({
          ...this.wire.state,
          panel: {
            ...promptPanel('rename-schedule', 'Rename automation', 'NAME', name),
            target: id,
          },
        })
      } else if (change === 'run') {
        await this.runNow(id, true)
      } else if (change === 'loud' || change === 'quiet') {
        notify(this.wire, await setLoud(this.wire.opts.client, id, change === 'loud', 'you'))
      } else if (change === 'pause' || change === 'resume' || change === 'remove') {
        await this.wire.opts.client.changeSchedule({ id, change, by: 'you' })
        if (change === 'remove' && this.wire.state.schedule === id) {
          this.wire.put({ ...this.wire.state, schedule: null })
        }
        const said =
          change === 'remove' ? 'is removed' : change === 'pause' ? 'is paused' : 'is back on'
        notify(this.wire, `${id} ${said}`)
      }
    } catch (err) {
      this.wire.note(err)
    }
    this.wire.draw()
  }

  /** Run one schedule now, because somebody asked for it. */
  async runNow(id: string, asked: boolean): Promise<string> {
    const one = this.wire.opts.client.schedules().find((each) => each.id === id)
    if (!one) throw new Error(`there is no schedule called ${id}`)
    return this.fire(one, { run: true, due: this.wire.now(), missed: 0 }, { asked })
  }

  /** The schedule watching one watch in one project, or null when none is. */
  watching(watch: string, project: string): (Schedule & { paused: boolean }) | null {
    return (
      this.wire.opts.client
        .schedules()
        .find(
          (one) => one.project === project && one.does.kind === 'watch' && one.does.watch === watch,
        ) ?? null
    )
  }

  /**
   * Turn a watch the other way in a project, as you: what the button on the
   * Extensions page presses.
   *
   * Which way it goes is read here rather than by whoever drew the button, so
   * that the label and the act can never disagree about what is running.
   */
  async toggleWatch(watch: string, project: string): Promise<string> {
    const already = this.watching(watch, project)
    return this.turnWatch(watch, project, already === null || already.paused, 'you')
  }

  /**
   * Turn a watch on or off in a project: the one act behind the button on the
   * Extensions page and the orchestrator's own tool.
   *
   * On, with nothing watching it yet, writes a schedule named for the watch —
   * or for the watch and the project, where that name is taken by another
   * project — looking as often as the watch says. On again, having been turned
   * off, resumes the one that is there.
   *
   * **Off pauses it; it never takes it away.** A watch remembers what it has
   * found through its schedule's id, so a removed-and-remade watch would come
   * back with no memory and start work on everything it had already dealt
   * with. Paused, it is still in the queue, still says what it is, and comes
   * back exactly where it was. Removing one is a person's, in the queue.
   */
  async turnWatch(
    watch: string,
    project: string,
    on: boolean,
    by: string,
    said = '',
  ): Promise<string> {
    // Whether it can look is asked again, so what is said about it is true now.
    await this.wire.opts.extensions?.askReady(watch.split('.')[0])
    const offer = this.wire.opts.extensions?.watches().find((one) => one.id === watch)
    if (!offer) throw new Error(`there is no watch called ${watch}`)
    const already = this.watching(watch, project)
    if (already) {
      if (already.paused !== on) {
        return `${already.name} is already ${on ? 'on' : 'off'} in ${project}`
      }
      const kept = await this.wire.opts.client.changeSchedule({
        id: already.id,
        change: on ? 'resume' : 'pause',
        by,
      })
      this.wire.draw()
      const name = kept?.name ?? already.name
      return on
        ? `${name} is back on in ${project}: it looks ${describeWhen(already.when)}`
        : `${name} is off in ${project} — it is paused in the queue, and keeps what it has already found`
    }
    if (!on) return `nothing is watching ${offer.title.toLowerCase()} in ${project}`
    const taken = this.wire.opts.client
      .schedules()
      .some((one) => one.id === scheduleIdOf(offer.title) && one.project !== project)
    const name = taken ? `${offer.title} in ${project}` : offer.title
    await this.set({ name, project, said, watch, by })
    const view = this.views().find((one) => one.id === scheduleIdOf(name))
    const first = view?.next[0]
    const when = first === undefined ? '' : `, first at ${whenShort(first, this.wire.now())}`
    const yet = offer.problem ? `; it cannot look yet: ${offer.problem}` : ''
    return `${name} is on in ${project}: it looks ${view?.when ?? `every ${offer.every}`}${when}${yet}`
  }

  /**
   * Run the schedules that are due, by rule, on every look at the tasks: only
   * while this window is open, catching up once, or skipping, for what came due
   * while none was. One pass at a time, so nothing runs twice.
   */
  runDue(): Promise<void> {
    this.wakes.listen()
    this.pass ??= this.doRunDue().finally(() => {
      this.pass = null
    })
    return this.pass
  }

  /**
   * Stop looking, before the journal closes. A look still reading is let go
   * of: nothing of it is written, so where the next one starts has not moved
   * and it finds the same things. One already acting on what it found is
   * waited for, because it has said where the next look starts. One that failed
   * is thrown, for whoever is closing to say.
   */
  async stop(): Promise<void> {
    this.stopping.abort(new LookLetGo())
    this.wakes.stop()
    const looks = await Promise.allSettled(this.lookingWith.values())
    for (const look of looks) if (look.status === 'rejected') throw look.reason
  }

  /** What a look reads, or its letting go where Tade closes first. */
  private untilStopping<T>(reading: Promise<T>): Promise<T> {
    const { signal } = this.stopping
    return new Promise<T>((resolve, reject) => {
      const letGo = () => reject(signal.reason)
      signal.addEventListener('abort', letGo, { once: true })
      void reading.then(resolve, reject).finally(() => signal.removeEventListener('abort', letGo))
    })
  }

  /** Ends a look that closing gave up waiting for, before it writes or starts anything more. */
  private stillOpen(): void {
    if (this.wire.opts.client.isClosing) throw new LookLetGo()
  }

  /** The open projects whose git remote exists, asked at most once a minute per checkout. */
  private async remoteProjects(
    watches: readonly WatchOffer[],
    projects: readonly string[],
  ): Promise<ReadonlySet<string>> {
    if (!watches.some((one) => one.needsRemote)) return new Set(projects)
    const now = this.wire.now()
    const present = new Set<string>()
    await Promise.all(
      projects.map(async (project) => {
        const configured = this.wire.opts.config.projects[project]?.root
        if (!configured) return
        const root = expandHome(configured)
        const cached = this.remoteLooks.get(root)
        if (cached && now < cached.at + REMOTE_RECHECK_MS) {
          if (cached.present) present.add(project)
          return
        }
        // Exit 1 with no error is git saying the key is absent. Anything else
        // that did not answer is said and kept as unknown, and holds this kind
        // of watch back rather than writing one that will fail.
        const looked = await git(root, ['config', '--get', 'remote.origin.url']).catch((err) => {
          this.wire.note(err)
          return null
        })
        if (looked === null) {
          this.remoteLooks.set(root, { at: now, present: null })
          return
        }
        const absent =
          looked.exitCode === 1 &&
          looked.stderr === '' &&
          !looked.timedOut &&
          looked.code === undefined
        const problem = looked.ok || absent ? null : problemWith('git', looked, GIT_MS)
        if (problem !== null) {
          this.wire.note(problem)
          this.remoteLooks.set(root, { at: now, present: null })
          return
        }
        const found = looked.ok && looked.stdout.trim().length > 0
        this.remoteLooks.set(root, { at: now, present: found })
        if (found) present.add(project)
      }),
    )
    return present
  }

  /**
   * Write the watches that are on without anybody turning one on, once each.
   *
   * The rule is `standingSchedules` and it is all of it: a watch that says it
   * stands, an extension that can look right now, an id nothing has ever been
   * written under in this project, and a remote where the watch declares it
   * needs one. With no key the extension is not ready, so there is no schedule,
   * no look and nothing in the journal — which is the whole of "with no key
   * nothing runs and nothing else changes". Written, it is an ordinary schedule:
   * it is in the queue, it can be paused, changed or removed, and removed it
   * stays removed.
   */
  private async writeStanding(): Promise<void> {
    const host = this.wire.opts.extensions
    if (!host) return
    const watches = host.watches()
    const projects = Object.keys(this.wire.opts.config.projects)
    // Twice, cheaply then exactly. Against the schedules there are, which are
    // already in hand, this is a set lookup and after the first look it comes
    // back empty — so the file behind the second question is read only on the
    // looks where something might actually be written.
    const there = new Set(this.wire.opts.client.schedules().map((one) => one.id))
    const now = this.wire.now()
    const possible = standingSchedules(watches, projects, (id) => there.has(id), now)
    if (possible.length === 0) return
    const remotes = await this.remoteProjects(watches, projects)
    const needsRemote = new Map(watches.map((one) => [one.id, one.needsRemote]))
    const eligible = (made: Schedule[]) =>
      made.filter(
        (one) =>
          one.does.kind !== 'watch' || !needsRemote.get(one.does.watch) || remotes.has(one.project),
      )
    if (eligible(possible).length === 0) return
    const ever = readEverMade(this.wire.opts.home)
    const standing = eligible(standingSchedules(watches, projects, (id) => ever.has(id), now))
    for (const schedule of standing) {
      try {
        const kept = await this.wire.opts.client.setSchedule(schedule, schedule.by)
        // Said where you would look: a schedule nobody asked for is exactly
        // the kind of thing somebody has to be able to find and undo.
        const said = `${kept.name} is on in ${kept.project}, ${describeWhen(kept.when)} — turn it off in the queue if you would rather it did not.`
        this.deps.news(said, kept.project)
        this.drawn(said, kept.project)
      } catch (err) {
        this.wire.note(err)
      }
    }
  }

  /**
   * A gate that is on and cannot run here, said once for each thing it is
   * missing (`gate_missing`), and never again in a later window: it is on
   * without anybody turning it on, so somebody has to be told why it checks
   * nothing. It holds nothing meanwhile (`gatedOf`).
   */
  private async sayMissing(): Promise<void> {
    const { client, extensions, config } = this.wire.opts
    // A box's code never runs outside it, so nothing would be checked either way.
    if (!extensions || client.boxes || Object.keys(config.projects).length === 0) return
    const gates = new Set(
      extensions.watches().flatMap((one) => (one.gates === true ? [one.extension] : [])),
    )
    for (const one of extensions.list()) {
      if (!gates.has(one.name) || one.state !== 'needs setup' || !one.problem) continue
      const mark = `${one.name} ${one.problem}`
      if (this.missingSaid.has(mark)) continue
      this.missingSaid.add(mark)
      try {
        const before = await client.log.read({ types: ['gate_missing'] })
        if (before.some((line) => `${line.detail.gate} ${line.detail.problem}` === mark)) continue
        await client.log.append({
          type: 'gate_missing',
          task: null,
          detail: { gate: one.name, problem: one.problem },
        })
        const said = `${one.title} checks nothing yet, and holds no work: ${one.problem}.`
        this.deps.news(said)
        this.drawn(said, undefined)
      } catch (err) {
        this.wire.note(err)
      }
    }
  }

  /**
   * A watch schedule its extension wrote and nobody changed follows the
   * watch's interval when that moves (`defaultsMoved`): written again as the
   * extension, so it stays the default. One whose project is closed is left
   * untouched until it is open again. Said in one line for all of them,
   * since a standing watch has one in every project.
   */
  private async followDefaults(): Promise<void> {
    const watches = this.wire.opts.extensions?.watches() ?? []
    if (watches.length === 0) return
    const names = new Set<string>()
    for (const schedule of defaultsMoved(this.wire.opts.client.schedules(), watches)) {
      if (notLooking(this.wire, schedule) !== null) continue
      try {
        const kept = await this.wire.opts.client.setSchedule(schedule, schedule.by)
        names.add(kept.name)
      } catch (err) {
        this.wire.note(err)
      }
    }
    if (names.size > 0) {
      this.deps.news(
        `${joined([...names])} now ${names.size === 1 ? 'looks' : 'look'} when something happens, with a sweep as often as each says.`,
      )
    }
  }

  private async doRunDue(): Promise<void> {
    const live = this.wire.live
    if (!live) return
    await this.writeStanding()
    await this.sayMissing()
    await this.followDefaults()
    const now = this.wire.now()
    const watches = this.wire.opts.extensions?.watches() ?? []
    for (const one of this.wire.opts.client.schedules()) {
      if (one.paused) continue
      // A watch Tade no longer has is skipped, not failed every look for ever:
      // said once a window, and the schedule left for the person (`goneWatch`).
      if (one.does.kind === 'watch' && goneWatch(one.does.watch) !== null) {
        this.sayGone(one.does.watch)
        continue
      }
      // A watch whose project is closed is skipped, not run: nothing fired,
      // written or said, and opening it again is its next look (`watch-where.ts`).
      if (one.does.kind === 'watch' && notLooking(this.wire, one) !== null) continue
      const { ran, runs } = live.runsOf(one.id)
      const last = Math.max(
        runs.at(-1)?.due ?? Number.NEGATIVE_INFINITY,
        this.fired.get(one.id) ?? Number.NEGATIVE_INFINITY,
      )
      // A watch a doorbell rings polls hourly while it does (`bellDue`, `hooks.ts`).
      const watched = one.does.kind === 'watch' ? live.watchedOf(one.id) : undefined
      const due = bellDue(one, Number.isFinite(last) ? last : null, ran, now, watched)
      if (!due) continue
      if (due.run && !(await mayRun(this.network, one.does, watches, now))) continue
      if (this.stopping.signal.aborted) return
      // One in a project closed before closing paused schedules: said once in
      // plain words by `fire`, then paused as closing would have, so opening
      // the project brings it back and nothing says it again meanwhile.
      const closed = this.closedFor(one) !== null
      await this.fire(one, due).catch((err) => {
        this.drawn(`${one.name} could not run: ${why(err)}`, this.aboutOf(one), true)
      })
      if (closed) {
        await this.wire.opts.client
          .changeSchedule({ id: one.id, change: 'pause', by: PAUSED_BY_CLOSING })
          .catch((err) => this.wire.note(err))
      }
    }
  }

  /** What a schedule is about, as whose it is is asked: nobody's is whoever's the channel it posts in is. */
  private aboutOf(one: Pick<Schedule, 'project' | 'posts'>): string {
    return scheduleAbout(this.wire.opts.config, one)
  }

  /**
   * Once a window: a schedule told to post in a channel that is another orchestrator's now, or
   * nobody's, posts nothing there. On screen alone, since either name may be news to the other.
   */
  private sayElsewhere(one: Schedule): void {
    const { config, client } = this.wire.opts
    const away = postsElsewhere(config, one, client.owners)
    const into = orchestratorAbout(config, this.aboutOf(one), client.owners)
    const gone = !away && ownerGone(config, into === TADE ? null : into)
    if ((!away && !gone) || this.elsewhereSaid.has(one.id)) return
    this.elsewhereSaid.add(one.id)
    const why = away
      ? 'the channel it posts in belongs to somebody else now, so its runs are in no channel. Say where it posts'
      : ownerGoneSays(config, into)
    this.drawn(`${one.name}: ${why}`, undefined, true)
  }

  /** A line about a project, in the conversation of whoever's it is. */
  private drawn(said: string, project: string | undefined, bad = false): void {
    const wire = wireAbout(this.wire, project ?? null)
    const { transcript } = wire.state
    wire.put(withTranscript(wire.state, (bad ? problem : tadeDid)(transcript, said, wire.now())))
  }

  /** Why a schedule that starts an agent or asks would start nothing here: its project is not open. */
  private closedFor(one: Pick<Schedule, 'project' | 'does'>): string | null {
    if (one.does.kind === 'watch') return null
    return nothingStarted(one.project, Object.keys(this.wire.opts.config.projects))
  }

  /**
   * Once a window, that the schedules of a watch Tade no longer has do not
   * look, in which projects, and why — one line for all of them, since a
   * standing watch wrote one in every project — and where to remove them.
   */
  private sayGone(watch: string): void {
    const gone = goneWatch(watch)
    if (gone === null || this.goneSaid.has(watch)) return
    this.goneSaid.add(watch)
    const them = this.wire.opts.client
      .schedules()
      .filter((one) => !one.paused && one.does.kind === 'watch' && one.does.watch === watch)
    for (const some of byOrchestrator(this.wire.opts.config, them)) this.sayGoneIn(gone, some)
  }

  /** `sayGone` of the projects of one orchestrator's, so none is told of another's. */
  private sayGoneIn(gone: string, them: readonly Schedule[]): void {
    const names = [...new Set(them.map((one) => one.name))]
    const projects = [...new Set(them.map((one) => one.project))]
    const said = `${joined(names)} no longer ${them.length === 1 ? 'looks' : 'look'} in ${joined(projects)}: ${gone} — remove ${them.length === 1 ? 'it' : 'them'} in the queue.`
    this.deps.news(said, projects[0])
    this.drawn(said, projects[0])
  }

  /**
   * One run of a schedule: written down first, then done — its agent's work
   * queued, or the orchestrator asked — and said where you would look.
   */
  async fire(
    one: Schedule & { paused: boolean },
    due: { run: boolean; due: number; missed: number },
    how: { asked?: boolean } = {},
  ): Promise<string> {
    const client = this.wire.opts.client
    // A project that is not open is a decision somebody made, not a failure:
    // said as the fact it is rather than a red line about config.yaml
    // (`nothingStarted`). Not written down as a run, so a one-off still runs
    // when the project is opened again.
    const closed = this.closedFor(one)
    if (closed !== null) {
      const said = `${one.name}: ${closed}`
      this.deps.news(said, one.project)
      this.drawn(said, one.project)
      this.wire.draw()
      return said
    }
    this.sayElsewhere(one)
    const about = this.aboutOf(one)
    this.fired.set(one.id, due.due)
    const proposing = decidesOf(one.does) === 'orchestrator'
    const { task, agent, thread } = await client.fireSchedule(
      one.id,
      due,
      this.wire.now(),
      proposing,
    )
    const missed =
      due.missed > 0
        ? `, ${due.missed} run${due.missed === 1 ? '' : 's'} missed while Tade was closed`
        : ''
    let said: string
    if (!due.run) {
      said = `${one.name} skipped what came due while Tade was closed${missed}`
    } else if (one.does.kind === 'watch') {
      // Looking is not news; what it finds is, and the look says it. One asked
      // for is waited on, so whoever asked hears what it found, nothing included.
      const looking = this.lookWith(one, how.asked === true)
      return how.asked ? await looking : ''
    } else if (one.does.kind === 'agent' && agent && thread) {
      // Nobody's (`project: 'here'`): a thread agent in the run's own thread,
      // started already where it decides itself, else the orchestrator's to start.
      said = `${one.name} ran: ${task ? `${agent} started in ${thread}` : `the orchestrator is asked to start ${agent} in ${thread}`}${missed}`
      if (!task)
        tellOrKeep(
          wireAbout(this.wire, about),
          this.deps.orchestrator(about),
          `It is time for "${one.name}", a schedule ${madeByWords(one.by)} made to run ${describeWhen(one.when)} with no project. Its run is the thread ${thread}: start its agent there with tade_thread agent, thread ${thread}, prompt as follows — or post in the thread why not. ${one.does.prompt}`,
          `"${one.name}" came due`,
        )
    } else if (one.does.kind === 'agent' && proposing && task) {
      said = `${one.name} ran: ${offerRun(this.wire, this.deps.orchestrator(one.project), one, task)}${missed}`
    } else if (one.does.kind === 'agent') {
      said = `${one.name} ran: ${task ?? 'its agent'} is queued${missed}`
      this.deps.advanceQueue()
    } else {
      said = `${one.name} ran: the orchestrator is asked${missed}`
      tellOrKeep(
        wireAbout(this.wire, about),
        this.deps.orchestrator(about),
        `It is time for "${one.name}", a schedule ${madeByWords(one.by)} made to run ${describeWhen(one.when)}. ${one.does.kind === 'ask' ? one.does.prompt : ''}${postInto(runLanding(client.postsWhereItMay(one), due.due))}`,
        `"${one.name}" came due`,
      )
    }
    this.deps.news(said, about)
    this.drawn(said, about)
    this.wire.draw()
    return said
  }

  /**
   * One look with a watch. What it found is written down first; then what is
   * new, as far as the most one look acts on, becomes queued work — or is told
   * to the orchestrator — and the rest waits for the next look, which starts
   * where this one did so it finds them again. Said where you would look, except
   * a look nobody asked for that found nothing new; one that could not look is
   * said when it starts going wrong, not at every look while it stays wrong.
   * One look at a time per watch: a slow one is never started twice.
   */
  lookWith(one: Schedule & { paused: boolean }, asked = false): Promise<string> {
    const running = this.lookingWith.get(one.id)
    if (running) return running
    const looking = this.doLookWith(one, asked)
      .catch((err: unknown) => {
        if (err instanceof LookLetGo) return `${one.name} stopped looking: Tade is closing`
        throw err
      })
      .finally(() => {
        this.lookingWith.delete(one.id)
        if (this.owed.delete(one.id)) this.wake(one.id)
      })
    this.lookingWith.set(one.id, looking)
    return looking
  }

  /**
   * A delivery rang this watch's doorbell (`wire/doorbell.ts`): it looks now,
   * through the look its clock uses — or, where a look is under way, once more
   * after it, because the one under way may have read the source before the
   * thing the delivery was about. At most one owed, however many ring, which
   * is what bounds a burst of deliveries to a look and the next. Read again at
   * the wake, so a schedule paused or removed since is left alone.
   *
   * What a delivery named that a poll cannot see (`item`) is held for the
   * next look to be handed, beside the fold's own reading of the line.
   */
  wake(id: string, item?: string): void {
    if (this.stopping.signal.aborted) return
    const one = this.wire.opts.client.schedules().find((each) => each.id === id)
    if (!one || one.paused || one.does.kind !== 'watch') return
    if (goneWatch(one.does.watch) !== null || notLooking(this.wire, one) !== null) return
    if (item !== undefined) {
      const held = this.rung.get(id) ?? new Set<string>()
      this.rung.set(id, held)
      held.add(item)
    }
    if (this.lookingWith.has(id)) {
      this.owed.add(id)
      return
    }
    void this.lookWith(one).catch((err) => this.wire.note(err))
  }

  private async doLookWith(one: Schedule & { paused: boolean }, asked: boolean): Promise<string> {
    const does = one.does
    if (does.kind !== 'watch') return ''
    const { signal } = this.stopping
    signal.throwIfAborted()
    const client = this.wire.opts.client
    const watched = this.wire.live?.watchedOf(one.id) ?? watchedFrom([], one.id)
    const say = (said: string, bad = false) => {
      this.deps.news(said, one.project)
      this.drawn(said, one.project, bad)
      this.wire.draw()
      return said
    }
    // A watch Tade no longer has: no look, nothing written (`goneWatch`).
    const gone = goneWatch(does.watch)
    if (gone !== null) {
      const said = `${one.name} no longer looks: ${gone}`
      return asked ? say(said) : said
    }
    // Its project is not open: no look, nothing written, and said only to
    // somebody who asked for this one (`watch-where.ts`).
    const quiet = notLooking(this.wire, one)
    if (quiet) return asked ? say(quiet) : quiet
    this.sayElsewhere(one)
    let looked: Awaited<ReturnType<ExtensionHost['look']>>
    // What deliveries named that no look has read: the fold's, out of the
    // journal, and what came with a wake whose line it may not have read yet.
    // The ones handed over now are let go of when this look ends, by which
    // time their lines are in the fold whatever came of it.
    const handed = this.rung.get(one.id) ?? new Set<string>()
    const rang = [...new Set([...(watched.rang ?? []), ...handed])]
    const given = [...handed]
    try {
      const host = this.wire.opts.extensions
      if (!host) throw new Error('this window runs no extensions')
      const reading = host.look(does.watch, {
        project: one.project,
        input: does.input,
        since: watched.since,
        // Back from another machine, what came before it was that one's.
        turnedOn: watched.elsewhereAt ?? one.created,
        // A watch that looks at what Tade is running needs the window it is
        // running in; one that does not never asks for it.
        tade: this.wire.opts.extensionWorkbench ?? null,
        ...(rang.length > 0 ? { rang } : {}),
      })
      looked = await this.untilStopping(reading)
      signal.throwIfAborted()
    } catch (err) {
      if (err instanceof LookLetGo) throw err
      for (const item of given) handed.delete(item)
      // No network is not a failed look: nothing written, nothing said beyond
      // the one line the reach has already said about being offline.
      if (await wasOffline(this.network, err, this.wire.now())) {
        return `${one.name} did not look: this machine cannot reach a network`
      }
      signal.throwIfAborted()
      const reason = why(err)
      // **The kind is written down here because here is where the error is.**
      // `troubleOf` reads the three ways a connector can say which and never
      // the sentence, so a look at a repository whose README mentions rate
      // limits is not classified by its own content.
      const trouble = { trouble: troubleOf(err), until: troubleUntil(err) }
      const quiet = quietSaid(this.wire.live?.quietOf(one.id))
      await client.watchChecked(one.id, { problem: reason, ...trouble, ...quiet }).catch(() => {})
      const said = `${one.name} could not look: ${reason}`
      if (asked || watched.looks[0]?.problem !== reason) return say(said, true)
      return said
    }
    // It looked. Whatever was hushed about it was hushed about trouble that is
    // over, so the same words coming back later are news again.
    this.wire.put(unhush(this.wire.state, one.id))
    for (const item of given) handed.delete(item)
    // Something it waits for is on its way: it looks again then, not at the hour.
    if (looked.again !== undefined) this.wakes.after(one.id, looked.again)
    // `most` bounds the agents a look starts. A look that tells tells all of
    // what is new, in one message: a ceiling on questions only meters a
    // backlog, and fifty Jev findings waited hours that way on 2026-12-16.
    // And no watch posts more than its cap in a rolling hour (`watch-cap.ts`):
    // what is past it waits for the look after the person resumes it.
    // Only what arrived since the last look is new (`newFindings`'s `arrived`):
    // what an earlier look left waiting is backlog, acted on `most` at a time
    // within the room the cap leaves, and never said as new or counted towards
    // the pause. The pause is for a flood of new things (`capArrived`).
    const cap = watchCapOf(does)
    const now = this.wire.now()
    const room = capRoom(watched.findings, cap, now, one)
    const { fresh, arrived, acting, left } = newFindings(
      looked.found,
      watched.seen,
      Math.min(room, does.found === 'ask' ? Number.POSITIVE_INFINITY : does.most),
      watched.waiting,
    )
    const inHour = capArrived(watched.looks, arrived.length, now, one)
    const capped = inHour > cap && acting.length < fresh.length
    let modelOffers: number | null = null
    if (does.watch === BETTER_MODEL && acting.length > 0) {
      // Put the comparisons in the journal before advancing the cursor. On a
      // failed append the next look may try the same snapshot again.
      try {
        modelOffers = await offerModelAdvice(this.wire, acting)
        for (const finding of acting) await client.watchFound(one.id, finding, { told: 'Inbox' })
      } catch (err) {
        this.stillOpen()
        const reason = why(err)
        await client.watchChecked(one.id, {
          problem: reason,
          trouble: 'other',
          until: 0,
          ...quietSaid(this.wire.live?.quietOf(one.id)),
        })
        return say(`${one.name} could not put its comparison in the Inbox: ${reason}`, true)
      }
    }
    const look = {
      found: looked.found.length,
      fresh: arrived.map((finding) => finding.key),
      left,
      // Where it stays, once rather than again at every look (`sinceSaid`).
      ...sinceSaid(left > 0 ? watched.since : looked.since, watched.since),
      ...(looked.said ? { said: looked.said } : {}),
      // What it read of what deliveries named, let go of as `since` moves:
      // only by a look that left nothing for the next, which must find it again.
      ...(left === 0 && looked.read.length > 0 ? { read: looked.read } : {}),
    }
    this.stillOpen()
    // A look that says what the last one said is counted, not written: the
    // next line carries how many there were (`quietLook`, `quietSaid`).
    const live = this.wire.live
    if (live && quietLook(look, watched)) live.quietLook(one.id, this.wire.now(), look)
    else await client.watchChecked(one.id, { ...look, ...quietSaid(live?.quietOf(one.id)) })
    this.stillOpen()
    // Past its cap: paused, said in its thread and on screen, and a `stuck`
    // Inbox item until the person resumes it — never silently.
    if (capped) {
      await client
        .changeSchedule({ id: one.id, change: 'pause', by: PAUSED_BY_CAP, arrived: inHour })
        .then(() => say(cappedSays(one.name, cap, inHour)))
        .catch((err) => this.wire.note(err))
    }
    // A look with nothing to look at may say so, and it is not a failure: a
    // branch nobody has pushed is a quiet fact about that branch, so it is said
    // in Tade's own voice rather than drawn as trouble. Held to the same rule as
    // a look that could not look — said when it starts being true and not at
    // every look for as long as it stays true — because the whole reason this is
    // not a `problem` is that it was being shouted every ten minutes.
    if (looked.said && (asked || watched.looks[0]?.said !== looked.said)) {
      say(`${one.name} in ${one.project}: ${looked.said}`)
    }
    if (acting.length === 0) {
      const said = `${one.name} looked: ${looked.found.length === 0 ? 'found nothing' : 'nothing new'}`
      if (asked) {
        notify(this.wire, said)
        this.wire.draw()
      }
      return said
    }
    if (modelOffers !== null) {
      if (!signal.aborted) await this.wire.live?.refresh()
      return say(
        modelOffers === 0
          ? `${one.name}: no new model comparisons`
          : `${one.name}: ${modelOffers} model ${modelOffers === 1 ? 'comparison' : 'comparisons'} in your Inbox`,
      )
    }
    // What it found may be what makes another watch's findings true: a Jev
    // reading raising one about a change nobody in particular wrote.
    this.wakes.cause({ watch: does.watch })
    const waits =
      left > 0 ? `; ${left} more ${left === 1 ? 'waits' : 'wait'} for its next look` : ''
    // What it found that is new, never what an earlier look left waiting.
    const news =
      arrived.length > 0
        ? `found ${arrived.length} new`
        : `took ${acting.length} of what it found before`
    // A quiet watch's findings are posted in their home thread and told to
    // nobody (`ExtensionWatch.quiet`, THREADS.md §3.8): no message to the
    // orchestrator, no line on the strip. The thread's count is the whole of
    // it, unless its automation is loud (`findingLoud`). Said only to somebody
    // who ran this look themselves.
    const offer = this.wire.opts.extensions?.watches().find((each) => each.id === does.watch)
    if (does.found === 'ask' && offer?.quiet === true) {
      for (const finding of acting) {
        await client
          .watchFound(one.id, finding, { told: 'its thread' })
          .catch((err) => this.wire.note(err))
      }
      this.stillOpen()
      if (!signal.aborted) await this.wire.live?.refresh()
      const said = `${one.name} ${news}: posted in its thread${waits}`
      return asked ? say(said) : said
    }
    if (does.found === 'ask') {
      for (const finding of acting) {
        await client.watchFound(one.id, finding, { told: 'orchestrator' }).catch(() => {})
      }
      this.stillOpen()
      tellOrKeep(
        wireAbout(this.wire, one.project),
        this.deps.orchestrator(one.project),
        foundMessage({
          name: one.name,
          watch: does.watch,
          project: one.project,
          who: madeByWords(one.by),
          found: acting,
          left,
        }),
        `${one.name} found something`,
        { about: acting.map((finding) => ({ kind: 'finding', key: finding.key })) },
      )
      const said = `${one.name} ${news}: the orchestrator is told${waits}`
      this.drawn(said, one.project)
      this.wire.draw()
      return said
    }
    // What it found becomes work — parked for the orchestrator to decide, unless
    // the schedule decides itself and the watch lets it (`proposals.ts`).
    const { started, decided, failed, offered } = await actOnFound(this.wire, one, looked, acting, {
      orchestrator: this.deps.orchestrator(one.project),
      itself: decidesOf(does) === 'itself',
      left,
    })
    this.stillOpen()
    // Queued as Tade closes, it starts when Tade is next open.
    if (started.length > 0 && !signal.aborted) {
      await this.wire.live?.refresh()
      this.deps.advanceQueue()
    }
    const parts = [
      offered,
      started.length > 0 ? `queued ${joined(started)}` : '',
      decided.length > 0 ? decided.join('; ') : '',
      failed.length > 0 ? `could not start work on ${failed.join('; ')}` : '',
    ].filter(Boolean)
    return say(
      `${one.name} ${news}: ${parts.join('; ')}${waits}`,
      // Trouble only where something actually went wrong. A rule that said no
      // is Tade working, and drawing it red teaches people to ignore red.
      started.length === 0 && decided.length === 0 && !offered,
    )
  }

  /**
   * Make a schedule, or change the one that name already belongs to.
   *
   * Here rather than in the queue's tools because all of it is about
   * schedules: which of the three things it does each time, what a watch was
   * turned on with, and when it runs — which a watch has an answer to of its
   * own, so it need not be said.
   */
  async set(req: ScheduleRequest): Promise<string> {
    const now = this.wire.now()
    const id = scheduleIdOf(req.name)
    const existing = this.wire.opts.client.schedules().find((one) => one.id === id)
    const ways = [req.agent, req.ask, req.watch].filter((way) => way !== undefined)
    if (ways.length !== 1) {
      throw new Error(
        'say what it does each time with one of: agent (what to tell it), ask, or watch',
      )
    }
    let does: ScheduleDoes
    let when = req.when
    let waits = ''
    if (req.watch !== undefined) {
      const host = this.wire.opts.extensions
      await host?.askReady(req.watch.split('.')[0])
      const offer = host?.watches().find((one) => one.id === req.watch)
      const refused = host
        ? host.watchProblem(req.watch, req.input ?? {})
        : 'this window runs no extensions'
      if (refused || !offer) throw new Error(refused ?? `there is no watch called ${req.watch}`)
      if (req.watch === BETTER_MODEL && req.found === 'agent') {
        throw new Error(
          'Better model only offers comparisons in the Inbox; it never starts agents.',
        )
      }
      // The boundary, at the one door every way of turning a watch on goes
      // through. `tade_watch_change` has already asked this and asks it again
      // here on purpose: `tade_schedule` writes a watch schedule too, and a
      // rule with a door beside it that nobody guards is worse than no rule,
      // because it reads like a promise. Nothing here gates an agent or an
      // ask schedule — those are the queue's, and always were.
      if ((req.by ?? 'orchestrator') === 'orchestrator') await mayWatch(this.wire, offer, true)
      if (req.most !== undefined && !(Number.isInteger(req.most) && req.most > 0)) {
        throw new Error('most is how many new things one look acts on: a whole number, 1 or more')
      }
      // Refused rather than kept: a look that tells, tells everything new.
      if (req.most !== undefined && (req.found ?? offer.offers) === 'ask') {
        throw new Error(
          'most is how many agents one look starts, and a watch that tells starts none: it tells everything new it finds',
        )
      }
      does = {
        kind: 'watch',
        watch: req.watch,
        input: { ...(req.input ?? {}) },
        // What the watch says it is for, unless somebody said otherwise.
        found: req.found ?? offer.offers,
        // The watch's own number where it has one, as `standingSchedules` uses
        // it: what is right for a watch that starts agents is not what is right
        // for one that asks a question.
        most: req.most ?? offer.most ?? DEFAULT_MOST,
        ...(req.size ? { size: req.size } : {}),
        ...(req.decides ? { decides: req.decides } : {}),
        // A person's say about how loud it is outlives a change that does not mention it.
        ...((req.loud ?? (existing?.does.kind === 'watch' && existing.does.loud === true))
          ? { loud: true }
          : {}),
      }
      when ??= { every: offer.every }
      // Turned on while its extension cannot look is allowed, and said.
      if (offer.problem) waits = ` It cannot look yet: ${offer.problem}.`
    } else if (req.ask !== undefined) {
      does = { kind: 'ask', prompt: req.ask }
    } else {
      does = {
        kind: 'agent',
        prompt: req.agent ?? '',
        ...(req.done ? { done: req.done } : {}),
        ...(req.size ? { size: req.size } : {}),
        ...(req.decides ? { decides: req.decides } : {}),
      }
    }
    // Refused rather than kept: a word nothing would ever read.
    if (req.decides && decidesOf(does) === null) {
      throw new Error(
        'decides is about work a schedule starts, and one that asks or tells starts none',
      )
    }
    if (req.loud !== undefined && does.kind !== 'watch') {
      throw new Error(
        'loud is about what a watch finds: an agent or an ask schedule lands in its thread, and its work waits in the Inbox already',
      )
    }
    if (req.size && decidesOf(does) === null) {
      throw new Error(
        'size is about work a schedule starts, and one that asks or tells starts none',
      )
    }
    if (does.kind !== 'watch' && !does.prompt.trim()) {
      throw new Error('say what it does each time: agent (what to tell it) or ask')
    }
    if (!when) throw new Error('say when it runs: at, every or cron')
    const posts = await postsOf(req.posts, this.deps.placeOf, this.deps.topicOf)
    const { config, client } = this.wire.opts
    if (postsElsewhere(config, { project: req.project, ...posts }, client.owners)) {
      const of = orchestratorName(config, orchestratorAbout(config, req.project, client.owners))
      throw new Error(
        `it would post what is ${of}'s in a channel that is not: post it in one of ${of}'s channels, or in no channel`,
      )
    }
    const kept = await this.wire.opts.client.setSchedule(
      {
        id,
        name: req.name,
        project: req.project,
        said: req.said,
        when,
        does,
        ...(posts ?? {}),
        missed: req.missed ?? 'once',
        by: req.by ?? 'orchestrator',
        // Kept when it is changed: intervals count from when it was made.
        created: existing?.created ?? new Date(now).toISOString(),
      },
      req.by ?? 'orchestrator',
    )
    const view = scheduleView(kept, this.wire.live?.runsOf(kept.id) ?? NEVER_RAN, now)
    this.wire.draw()
    const next = view.next.map((at) => whenShort(at, now))
    return `${kept.name} (${kept.id}): ${view.when}, ${view.does}. ${next.length > 0 ? `Next: ${next.join(', ')}.` : 'It has nothing left to run.'}${postsSaid(kept.posts)}${waits}`
  }

  /**
   * What the orchestrator's watch tools do, answered from this window, held to
   * `WATCH_REACH` (`watch-tools.ts`).
   */
  tools(): WatchTools {
    return watchTools(this.wire, this)
  }
}

/**
 * Make a watch loud or quiet, as whoever asked (THREADS.md §3.8): loud, what
 * it finds is pushed to a phone and rung on this desktop, within the push
 * budget and quiet hours; quiet, a finding that only tells raises its thread's
 * count and nothing else. Work it proposes is loud either way (`findingLoud`).
 */
export async function setLoud(
  client: Pick<Workbench, 'schedules' | 'setSchedule'>,
  id: string,
  loud: boolean,
  by: string,
): Promise<string> {
  const one = client.schedules().find((each) => each.id === id)
  if (one?.does.kind !== 'watch') throw new Error(`${id} is not a watch`)
  if ((one.does.loud === true) !== loud) {
    const { loud: _was, ...does } = one.does
    await client.setSchedule({ ...one, does: loud ? { ...does, loud: true } : does }, by)
  }
  return loud
    ? `${one.name} is loud: what it finds is pushed and rung`
    : `${one.name} is quiet: what it finds only counts in its thread`
}
