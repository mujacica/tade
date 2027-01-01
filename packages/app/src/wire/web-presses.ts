import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chosenAfter } from '@tade/checks-core'
import {
  type Asker,
  checksFor,
  closedKept,
  KEPT_BACK,
  markOf,
  type ProposalStanding,
  proposalsIn,
  type When,
} from '@tade/core'
import { git } from '@tade/status'
import {
  type ApproveCall,
  type BranchPushCall,
  byOf,
  type DiscardCall,
  type DismissCall,
  documentRev,
  type FinishedCall,
  type From,
  type HandCall,
  type HushCall,
  type LaterCall,
  type LeftoversCall,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  type PressActing,
  type ProposalCall,
  type QuestionCall,
  type QuitCall,
  type ResolveCall,
  type RunCall,
  type ScheduleCall,
  type SeenCall,
  type ServerCall,
  type WhereCall,
} from '@tade/web'
import { deleteDocument, documentsOf, recordAuthored } from '@tade/workbench'
import type { ScheduleView } from '../model.ts'
import { scheduleViews } from '../queue.ts'
import { hush, wasHushed } from '../schedules-view.ts'
import { isThere } from '../there.ts'
import { notify, type Wiring, why } from './context.ts'
import type { ProposalRequest } from './proposals.ts'
import type { ScheduleRequest } from './schedules.ts'
import type { Settings } from './settings.ts'
import type { ActingDeps } from './web-acting.ts'
import type { AwayDeps } from './web-deps.ts'
import { documentName, documentsListed } from './web-documents.ts'
import type { FinishDeps } from './web-finish.ts'
import { revOf, sayRevOf } from './web-reviews.ts'
import { addTodoAs, changeTodoAs, tickTodo } from './web-todos.ts'
import { checksOf, treeAt } from './web-trees.ts'

// The window's end of the presses a device was missing (`@tade/web`'s
// `presses.ts`): each through the door the window's own press, its CLI
// command or its orchestrator tool already goes through, with what a request
// from away adds — that the thing is still as the screen had it (`was`), one
// act per thing at a time, and who asked carried into the record (`byOf`).
//
// | verb | the door | what makes it safe at the moment of the write |
// |---|---|---|
// | `proposal` | `decideProposal` (`tade_proposal_decide`'s) | its own one-at-a-time and its standing re-read |
// | `finished` | `Agents.removeExactly`, all asked at once | the finished list read again and compared |
// | `schedule` | `Schedules.set` (`tade_schedule`'s) | a name already taken changes that one, as it does there |
// | `hush` | the window's own `hush` | the trouble read again, never named by the page |
// | `where` | `Settings.writeKey`, as ACTIONS' `check-here` | the checks page read again |
// | `discard` | `deleteDocument` (`tade_document_delete`'s) | the document's revision read again |
// | `server` | `Settings.writeKey` of `mcp.servers.<name>`, off | a name already taken is refused |
// | `run` | the extension host's own call, as its button's | the action looked up again |
// | `push` | `git push` of its branch, never forced | its head read again; git refuses what moved |
// | `question` | `Decisions.answerAsked`, DECISIONS' own answer | the question read again: still open, the option by its number |
// | `later` | `Decisions.laterAs`, DECISIONS' own Later | the item read again: still waiting, at the rev shown |
// | `hand` | `Decisions.handAs`, DECISIONS' own Hand | the item read again at the rev shown, then sent once as the person's line |
// | `seen` | `Decisions.seenAs`, DECISIONS' own look | each item read again: only one still waiting, at the rev shown, is written |
// | `dismiss` | `Decisions.dismissAs`, DECISIONS' own Dismiss | the item read again: still failed, stuck or blocked, its agent not moved since |
// | `todo` | `confirmTodo`, `/todos`' own tick (`web-todos.ts`) | the item read again: as far along as it was drawn |
// | `leftovers` | `Decisions.leftoversAs`, DECISIONS' Start each / Leave all | the item read again at the rev shown, its open items read again from the journal |
//
// Harness is the agent menu's own, beside model and account (`web-agent.ts`).

/** What the presses need of the window: a few doors, and the subjects' one method each. */
export interface PressDoors {
  wire: Wiring
  /** The agents subject's removal, which marks an agent stopped on purpose first. Answers what it said, what was kept included. */
  removeExactly(task: string, by: string): Promise<string>
  /** The commits it made that local main lacks, in a sentence (`Workbench.offMainSaid`), or null. */
  offMain?(task: string): Promise<string | null>
  /** The one door a key is written by (`Settings.writeKey`). */
  writeKey(key: string, value: unknown, was: string, how: { by?: string }): Promise<void>
  /** A schedule made or changed (`Schedules.set`); absent where nothing holds them. */
  schedule?(req: ScheduleRequest): Promise<string>
  /** A proposal decided (`decideProposal`); absent where nothing holds the queue. */
  decide?(req: ProposalRequest): Promise<string>
  /** A `tade_ask` question answered as DECISIONS answers one (`Decisions.answerAsked`). */
  question?(call: QuestionCall, by: string): Promise<Outcome>
  /** An Inbox item left for later, or brought back, as DECISIONS does (`Decisions.laterAs`). */
  later?(call: LaterCall, by: string): Promise<Outcome>
  /** An Inbox item handed to its orchestrator now (`Decisions.handAs`). */
  hand?(call: HandCall, from: From): Promise<Outcome>
  /** Inbox items looked at on a device, written as DECISIONS writes a look (`Decisions.seenAs`). */
  seen?(call: SeenCall, by: string): Promise<Outcome>
  /** A failed, stuck or blocked item put away, as DECISIONS does (`Decisions.dismissAs`). */
  dismiss?(call: DismissCall, by: string): Promise<Outcome>
  /** An agent's leftovers started each or all left, as DECISIONS does (`Decisions.leftoversAs`). */
  leftovers?(call: LeftoversCall, by: string): Promise<Outcome>
  /** A background job stopped (`BackgroundJobs.quitAs`); absent where nothing runs them. */
  quit?(call: QuitCall, by: string): Promise<Outcome>
  /** The schedules as the window shows them. */
  schedules(): readonly ScheduleView[]
  /** What finishing work reads: a tree's checks, the reviews, and the extensions' tools as yours. */
  finish: Pick<FinishDeps, 'held' | 'reviews' | 'run'>
}

/** The doors over one window, out of what the away subject is handed (`AwayDeps`). */
export function pressDoorsFor(
  wire: Wiring,
  deps: Pick<AwayDeps, 'lifecycle' | 'settings' | 'presses'>,
  finish: PressDoors['finish'],
): PressDoors {
  return {
    wire,
    removeExactly: async (task, by) => {
      const menus = deps.lifecycle.menus?.()
      if (menus === undefined) throw new NotOffered('this window closes no agent from away')
      return menus.remove(task, by as Asker)
    },
    offMain: (task) => wire.opts.client.offMainSaid(task),
    writeKey: (key, value, was, how) =>
      deps.settings.writeKey(key, value as Parameters<Settings['writeKey']>[1], was, how),
    ...deps.presses,
    schedules: () => scheduleViews(wire.opts.client.schedules(), wire.live ?? null, wire.now()),
    finish,
  }
}

const digest = (prefix: string, ...parts: readonly string[]): string =>
  `${prefix}${createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 12)}`

/** What the finished agents are now, in a word that moves when the list does. */
export function finishedRev(tasks: readonly string[]): string {
  return digest('f', ...[...tasks].sort())
}

/** Every agent here that has finished: this machine's own, never another machine's row. */
export function finishedHere(wire: Wiring): string[] {
  return wire.state.panes
    .filter((pane) => !pane.queued && !isThere(pane.task) && markOf(pane) === 'done')
    .map((pane) => pane.task)
}

/** What one proposal is now: still standing, or how it was settled. */
export function proposalRev(one: ProposalStanding): string {
  return digest('p', one.proposal.task, String(one.proposal.at ?? ''), one.settled ?? '')
}

/** The proposals, out of the queue's whole-journal lines. */
export function proposalsHere(wire: Wiring): ProposalStanding[] {
  return proposalsIn(wire.live?.queueFacts().events ?? [])
}

/** What a watch's trouble is now, for the hush that names it. */
export function hushRev(id: string, problem: string): string {
  return digest('h', id, problem)
}

/** A watch's trouble now, or null where its last look was fine. */
export function troubleOf(one: ScheduleView): string | null {
  return one.watch?.looks[0]?.problem ?? null
}

/** The schedules of one project, in a word that moves when one is made, renamed or removed. */
export function schedulesRev(schedules: readonly ScheduleView[], project: string): string {
  return digest(
    'c',
    project,
    ...schedules.filter((one) => one.project === project).map((one) => `${one.id}:${one.name}`),
  )
}

/** Whether an error is a file or folder that is not there. */
const missing = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'ENOENT'

/** The tool servers written down here, in a word that moves when one is added or taken out. */
export function serversRev(names: readonly string[]): string {
  return digest('m', ...[...names].sort())
}

/** The actions the extensions offer now. */
export function actionsHere(wire: Wiring): ActionHere[] {
  return (wire.opts.extensions?.actions() ?? []).map(({ extension, action }) => ({
    extension: extension.name,
    id: action.id,
    title: action.title,
    project: action.project === true,
    ...(action.press === undefined ? {} : { press: action.press }),
    ...(action.about === undefined ? {} : { about: action.about }),
  }))
}

/** One thing an extension can do now, as a page draws its row and its press. */
export interface ActionHere {
  extension: string
  id: string
  title: string
  project: boolean
  press?: string
  about?: string
}

/** One action as it is offered now: its title and whether it works on a project. */
export function actionRev(one: { extension: string; id: string; title: string }): string {
  return digest('x', one.extension, one.id, one.title)
}

/** Where a task's branch stands: its name and the commit at its head. */
export async function branchOf(worktree: string): Promise<{ branch: string; head: string } | null> {
  const [name, head] = await Promise.all([
    git(worktree, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git(worktree, ['rev-parse', 'HEAD']),
  ])
  const branch = name.stdout.trim()
  if (!name.ok || !head.ok || branch === '' || branch === 'HEAD') return null
  return { branch, head: head.stdout.trim() }
}

/** What a push compares: the commit its branch is at. */
export function pushRev(head: string): string {
  return `b${head.slice(0, 12)}`
}

/**
 * The rule a person typed, read the way `tade_schedule` takes one: `cron …`,
 * a moment (`2026-12-24T09:00:00+01:00`), or every so often with times and
 * days (`30m`, `day 09:00`, `week 09:00 mon fri`). A sentence where it is none.
 */
export function whenOf(typed: string): When | string {
  const said = typed.trim()
  if (said.toLowerCase().startsWith('cron ')) return { cron: said.slice(5).trim() }
  if (/^\d{4}-\d{2}-\d{2}T/.test(said)) {
    return Number.isNaN(Date.parse(said)) ? `${said} is not a moment` : { at: said }
  }
  const [every, ...rest] = said.replace(/^every\s+/i, '').split(/[\s,]+/)
  if (every === undefined || every === '') return 'say when it runs'
  const times = rest.filter((one) => /^\d{1,2}:\d{2}$/.test(one))
  const on = rest
    .filter((one) => !times.includes(one) && one.toLowerCase() !== 'at' && one !== 'on')
    .map((one) => (/^\d+$/.test(one) ? Number(one) : one.toLowerCase()))
  return {
    every: every.toLowerCase(),
    ...(times.length > 0 ? { times } : {}),
    ...(on.length > 0 ? { on } : {}),
  }
}

/** The presses, over one window. */
export function pressActing(deps: ActingDeps & { presses: PressDoors }): PressActing {
  const doors = deps.presses
  const wire = doors.wire
  // One act per thing at a time: a press that arrives while the same one is
  // being carried out is refused with what was asked of it, never run twice.
  const busy = new Set<string>()
  const alone = async <T>(what: string, was: string, work: () => Promise<T>): Promise<T> => {
    if (busy.has(what)) throw new Moved(`${what} is being changed by another request`, was)
    busy.add(what)
    try {
      return await work()
    } finally {
      busy.delete(what)
    }
  }
  const said = (words: string): void => {
    notify(wire, words)
    wire.draw()
  }
  return {
    proposal: (call, from) => alone(`proposal ${call.task}`, call.was, () => proposal(call, from)),
    finished: (call, from) => alone('finished', call.was, () => finished(call, from)),
    quit: (call, from) => alone(`quit ${call.job}`, call.was, () => quit(call, from)),
    schedule: (call, from) =>
      alone(`schedule ${call.project}`, call.was, () => schedule(call, from)),
    hush: async (call) => hushed(call),
    where: (call, from) => alone(`checks ${call.project}`, call.was, () => where(call, from)),
    discard: (call, from) =>
      alone(`document ${call.task} ${call.name}`, call.was, () => discard(call, from)),
    server: (call, from) => alone('servers', call.was, () => server(call, from)),
    run: (call, from) => alone(`run ${call.extension}`, call.was, () => run(call, from)),
    push: (call, from) => alone(`push ${call.task}`, call.was, () => push(call, from)),
    approve: (call, from) =>
      alone(`review ${call.project}#${call.review}`, call.was, () => approve(call, from)),
    resolve: (call, from) =>
      alone(`review ${call.project}#${call.review}`, call.was, () => resolve(call, from)),
    question: (call, from) => {
      const door = doors.question
      if (door === undefined) throw new NotOffered('nothing here holds the questions')
      return alone(`question ${call.id}`, call.was, () => door(call, byOf(from)))
    },
    later: (call, from) => {
      const door = doors.later
      if (door === undefined) throw new NotOffered('nothing here holds the Inbox')
      return alone(`later ${call.item}`, call.was, () => door(call, byOf(from)))
    },
    hand: (call, from) => {
      const door = doors.hand
      if (door === undefined) throw new NotOffered('nothing here holds the Inbox')
      return alone(`hand ${call.item}`, call.was, () => door(call, from))
    },
    seen: (call, from) => {
      const door = doors.seen
      if (door === undefined) throw new NotOffered('nothing here holds the Inbox')
      return door(call, byOf(from))
    },
    dismiss: (call, from) => {
      const door = doors.dismiss
      if (door === undefined) throw new NotOffered('nothing here holds the Inbox')
      return alone(`dismiss ${call.item}`, call.was, () => door(call, byOf(from)))
    },
    todo: (call, from) => {
      keepsTodos()
      return alone(`todo ${call.item}`, call.was, () => tickTodo(wire, call, byOf(from)))
    },
    todoadd: (call, from) => {
      keepsTodos()
      return addTodoAs(wire, call, byOf(from))
    },
    todochange: (call, from) => {
      keepsTodos()
      return alone(`todo ${call.item}`, call.was, () => changeTodoAs(wire, call, byOf(from)))
    },
    leftovers: (call, from) => {
      const door = doors.leftovers
      if (door === undefined) throw new NotOffered('nothing here holds the Inbox')
      return alone(`leftovers ${call.task}`, call.was, () => door(call, byOf(from)))
    },
  }

  /** A Tade Server's users share a journal, and the to-do list is over the whole of one. */
  function keepsTodos(): void {
    if (wire.opts.client.scope !== null) throw new NotOffered('nothing here keeps a to-do list')
  }

  /** The review as its forge says now, read again for the act. */
  function reviewNow(project: string, review: number) {
    doors.finish.reviews.forget(project, review)
    return doors.finish.reviews.detail(project, review, 0)
  }

  async function approve(call: ApproveCall, from: From): Promise<Outcome> {
    const one = await reviewNow(call.project, call.review)
    const rev = revOf(one)
    if (rev !== call.was) {
      throw new Moved(`#${call.review} has moved on since that screen was drawn`, rev)
    }
    if (one.state !== 'open') throw new NotOffered(`#${call.review} is ${one.state}`)
    if (one.decision === 'approved') return { did: false, rev, said: 'It is approved already.' }
    try {
      // Through the review extension's own tool, as the person's call: the forge
      // is handed the commit that was read, so a push since is its refusal.
      await doors.finish.run(
        'review_approve',
        { review: `#${call.review}`, project: call.project, head: one.head.sha },
        { kind: 'you' },
        () => {},
      )
    } catch (err) {
      return { did: false, rev, said: why(err) }
    } finally {
      doors.finish.reviews.forget(call.project, call.review)
    }
    said(`${byOf(from)} approved #${call.review} in ${call.project}`)
    return { did: true, rev: `${rev}.approved`, said: `#${call.review} is approved.` }
  }

  async function resolve(call: ResolveCall, from: From): Promise<Outcome> {
    const one = await reviewNow(call.project, call.review)
    const thread = one.threads.find((each) => each.id === call.thread)
    if (thread === undefined) throw new NotThere(`there is no such conversation on #${call.review}`)
    const rev = sayRevOf(one, call.thread)
    if (rev !== call.was) {
      throw new Moved(`#${call.review} has moved on since that screen was drawn`, rev)
    }
    if (thread.resolved) return { did: false, rev, said: 'It is resolved already.' }
    try {
      await doors.finish.run(
        'review_resolve',
        { review: `#${call.review}`, project: call.project, thread: call.thread },
        { kind: 'you' },
        () => {},
      )
    } catch (err) {
      return { did: false, rev, said: why(err) }
    } finally {
      doors.finish.reviews.forget(call.project, call.review)
    }
    said(`${byOf(from)} resolved a conversation on #${call.review} in ${call.project}`)
    return { did: true, rev: `${rev}.resolved`, said: 'Resolved.' }
  }

  async function proposal(call: ProposalCall, from: From): Promise<Outcome> {
    if (doors.decide === undefined) throw new NotOffered('nothing here holds the queue')
    const one = proposalsHere(wire).find((each) => each.proposal.task === call.task)
    if (one === undefined) throw new NotThere(`${call.task} is not work put to you to decide`)
    const now = proposalRev(one)
    // Proposed work decided from the Inbox names it by the Inbox row's revision
    // (`waitingItems`' `String(proposal.at)`), the screen by its own: either is what was shown.
    const shown = call.was === now || (one.settled === null && call.was === String(one.proposal.at))
    if (!shown) throw new Moved(`${call.task} has been decided about since`, now)
    if (one.settled !== null)
      throw new NotOffered(`${call.task} is settled already: ${one.settled}`)
    try {
      const words = await doors.decide({
        task: call.task,
        decision: call.decision,
        because: call.because,
        ...(call.on === '' ? {} : { on: call.on }),
        ...(call.message === '' ? {} : { message: call.message }),
        ...(call.size === undefined ? {} : { size: call.size }),
        by: byOf(from),
      })
      const after = proposalsHere(wire).find((each) => each.proposal.task === call.task)
      return { did: true, rev: after === undefined ? 'gone' : proposalRev(after), said: words }
    } catch (err) {
      return { did: false, rev: now, said: why(err) }
    }
  }

  /** A background job stopped from a device, as the footer's list stops one (`wire/jobs.ts`). */
  async function quit(call: QuitCall, from: From): Promise<Outcome> {
    if (!doors.quit) throw new NotOffered('this window runs no background jobs')
    return doors.quit(call, byOf(from))
  }

  async function finished(call: FinishedCall, from: From): Promise<Outcome> {
    const tasks = finishedHere(wire)
    const now = finishedRev(tasks)
    if (now !== call.was) throw new Moved('which agents have finished has changed since', now)
    if (tasks.length === 0) return { did: false, rev: now, said: 'No agent here has finished.' }
    const by = byOf(from)
    // All asked at once: each is off the list at once, and the window removes
    // them a few at a time, git's part one at a time per repository (`removeAll`).
    const failed: string[] = []
    let kept = 0
    await Promise.all(
      tasks.map(async (task) => {
        try {
          // None is asked about by itself here, so one local main lacks work of stays.
          const off = await doors.offMain?.(task)
          if (off) failed.push(`${task}: kept: ${off}`)
          else if ((await doors.removeExactly(task, by)).includes(KEPT_BACK)) kept++
        } catch (err) {
          failed.push(`${task}: ${why(err)}`)
        }
      }),
    )
    const closed = tasks.length - failed.length
    const words =
      failed.length === 0
        ? `Closed ${closed} finished agent${closed === 1 ? '' : 's'}.`
        : `Closed ${closed} of ${tasks.length}. ${failed.join('; ')}`
    return {
      did: closed > 0,
      rev: finishedRev(finishedHere(wire)),
      said: `${words}${closedKept(kept)}`,
    }
  }

  async function schedule(call: ScheduleCall, from: From): Promise<Outcome> {
    if (doors.schedule === undefined) throw new NotOffered('nothing here holds the schedules')
    if (!Object.hasOwn(wire.opts.config.projects, call.project)) {
      throw new NotThere(`there is no project here called ${call.project}`)
    }
    const now = schedulesRev(doors.schedules(), call.project)
    if (now !== call.was) throw new Moved(`${call.project}’s schedules have changed since`, now)
    const when = whenOf(call.when)
    if (typeof when === 'string') return { did: false, rev: now, said: when }
    try {
      const words = await doors.schedule({
        name: call.name.trim(),
        project: call.project,
        // Pressed, not said: what is kept as said is the act's own sentence,
        // never words put in the person's mouth.
        said: `made on ${byOf(from)}`,
        ...(call.does === 'watch' ? {} : { when }),
        ...(call.does === 'agent' ? { agent: call.words } : {}),
        ...(call.does === 'ask' ? { ask: call.words } : {}),
        ...(call.does === 'watch' ? { watch: call.words.trim(), when } : {}),
        by: byOf(from),
      })
      return { did: true, rev: schedulesRev(doors.schedules(), call.project), said: words }
    } catch (err) {
      return { did: false, rev: now, said: why(err) }
    }
  }

  function hushed(call: HushCall): Outcome {
    const one = doors.schedules().find((each) => each.id === call.clock)
    if (one === undefined || one.project !== call.project) {
      throw new NotThere(`${call.project} has no schedule called ${call.clock}`)
    }
    // The trouble is read here, never named by the page: a press can only
    // ever hush the failure that is there now.
    const problem = troubleOf(one)
    if (problem === null) throw new Moved(`${one.name} is looking fine again`, 'fine')
    const now = hushRev(one.id, problem)
    if (now !== call.was) throw new Moved(`${one.name} fails another way now`, now)
    if (wasHushed(wire.state, one.id, problem)) {
      return { did: false, rev: now, said: 'It is hushed already.' }
    }
    wire.put(hush(wire.state, one.id, problem))
    wire.draw()
    return { did: true, rev: now, said: 'Hushed, until it fails another way.' }
  }

  async function where(call: WhereCall, from: From): Promise<Outcome> {
    const held = doors.finish.held
    const tree = await treeAt(held, call)
    if (tree === null) throw new NotThere(`there is no tree of ${call.task || call.project} here`)
    const { page } = await checksOf(held, tree)
    if (page.rev !== call.was) {
      throw new Moved('its checks have moved on since that screen was drawn', page.rev)
    }
    const found = page.checks.find((one) => one.id === call.check)
    if (found === undefined) throw new NotThere(`there is no check called ${call.check}`)
    const runs = found.skip === ''
    if (runs === call.here) {
      return {
        did: false,
        rev: page.rev,
        said: runs ? 'It runs here already.' : 'It is CI’s already.',
      }
    }
    const chosen = checksFor(wire.opts.config, call.project).run_here
    await doors.writeKey(
      `projects.${call.project}.checks.run_here.${call.check}`,
      chosenAfter(chosen, call.check, runs),
      chosen[call.check] === undefined ? '' : String(chosen[call.check]),
      { by: byOf(from) },
    )
    wire.live?.hurryUp(call.task)
    said(
      `${byOf(from)}: ${call.check} ${call.here ? 'runs here' : 'is left to CI'} in ${call.project}`,
    )
    return {
      did: true,
      rev: `${page.rev}.moved`,
      said: call.here ? `${call.check} runs here from now on.` : `${call.check} is left to CI.`,
    }
  }

  async function discard(call: DiscardCall, from: From): Promise<Outcome> {
    const home = wire.opts.home
    const client = wire.opts.client
    const listed = (await documentsListed(wire.live ?? null)) ?? (await documentsOf(client))
    const one = listed.findLast(
      (each) => each.task === call.task && documentName(home, each) === call.name,
    )
    if (one === undefined)
      throw new NotThere(`there is no document of ${call.task} called ${call.name}`)
    const now = documentRev({ at: Date.parse(one.at) || 0, decided: one.triaged })
    if (now !== call.was) throw new Moved(`${call.name} was written or decided about since`, now)
    if (one.state === 'deleted' || one.state === 'gone') {
      return { did: false, rev: now, said: 'It is gone already.' }
    }
    await deleteDocument(client, { task: call.task, path: one.path, why: call.why, by: byOf(from) })
    said(`${byOf(from)} deleted ${call.name} of ${call.task}: ${call.why.trim()}`)
    return { did: true, rev: `${now}.gone`, said: 'Deleted, and the journal says who and why.' }
  }

  async function server(call: ServerCall, from: From): Promise<Outcome> {
    const servers = Object.keys(wire.opts.config.mcp.servers)
    const now = serversRev(servers)
    if (now !== call.was) throw new Moved('the tool servers here have changed since', now)
    if (servers.includes(call.name)) {
      throw new NotOffered(`there is a tool server called ${call.name} already`)
    }
    const args = call.args.trim() === '' ? [] : call.args.trim().split(/\s+/)
    const written = {
      transport: call.transport,
      ...(call.command.trim() === '' ? {} : { command: call.command.trim() }),
      ...(args.length === 0 ? {} : { args }),
      ...(call.url === '' ? {} : { url: call.url }),
      ...(call.about.trim() === '' ? {} : { about: call.about.trim() }),
    }
    try {
      // The one door a key is written by: a declaration the config would not
      // load with is put back and its own words said.
      await doors.writeKey(`mcp.servers.${call.name}`, written, '', { by: byOf(from) })
    } catch (err) {
      return { did: false, rev: now, said: why(err) }
    }
    said(`${byOf(from)} wrote down the tool server ${call.name}, off`)
    return {
      did: true,
      rev: serversRev([...servers, call.name]),
      said: `${call.name} is written down, and off: turn it on from Extensions, which shows all of it first.`,
    }
  }

  async function run(call: RunCall, from: From): Promise<Outcome> {
    const host = wire.opts.extensions
    if (host === undefined) throw new NotOffered('this Tade runs no extensions')
    const found = host
      .actions()
      .find((one) => one.extension.name === call.extension && one.action.id === call.action)
    if (found === undefined) {
      throw new NotThere(`${call.extension} offers no action called ${call.action}`)
    }
    const now = actionRev({
      extension: call.extension,
      id: found.action.id,
      title: found.action.title,
    })
    if (now !== call.was) throw new Moved(`${found.action.title} has changed since`, now)
    if (found.action.project === true && !Object.hasOwn(wire.opts.config.projects, call.project)) {
      throw new NotOffered(`${found.action.title} works on a project: say which`)
    }
    said(`${byOf(from)} ran ${found.action.title}`)
    try {
      const answer = await host.call(
        found.action.tool,
        {
          ...(found.action.input ?? {}),
          ...(found.action.project === true ? { project: call.project } : {}),
        },
        // The person's own call, as its button in the window makes it.
        {
          caller: { kind: 'you' },
          id: `away-${call.action}-${Date.now()}`,
          tade: wire.opts.extensionWorkbench ?? null,
        },
      )
      const text =
        typeof answer === 'object' && answer !== null && 'said' in answer
          ? String((answer as { said: unknown }).said)
          : `${found.action.title}: done.`
      return { did: true, rev: now, said: text }
    } catch (err) {
      return { did: false, rev: now, said: why(err) }
    }
  }

  async function push(call: BranchPushCall, from: From): Promise<Outcome> {
    const worktree = wire.live?.worktreeOf(call.task)
    if (!worktree) throw new NotThere(`the window does not know where ${call.task} works`)
    const at = await branchOf(worktree)
    if (at === null) throw new NotOffered(`${call.task} is on no branch to push`)
    const now = pushRev(at.head)
    if (now !== call.was) throw new Moved(`${call.task}’s branch has moved since`, now)
    // Its own branch to the remote it tracks or `origin`, never forced: a
    // branch somebody else moved is refused in git's own words.
    const pushed = await git(
      worktree,
      ['push', '--porcelain', 'origin', `HEAD:refs/heads/${at.branch}`],
      120_000,
    )
    if (!pushed.ok) {
      return {
        did: false,
        rev: now,
        said: (pushed.stderr || pushed.stdout).trim() || 'git would not push it',
      }
    }
    said(`${byOf(from)} pushed ${at.branch} of ${call.task}`)
    return { did: true, rev: now, said: `Pushed ${at.branch} (${at.head.slice(0, 7)}).` }
  }
}
