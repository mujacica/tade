import type { QueueState } from '@tade/core'
import { IDLE_REASON, type Waiting } from '@tade/core/pure'
import { type ScheduleThere, schedulesOf } from './machine-there.ts'
import {
  elsewhereOf,
  listedThere,
  type Machine,
  type Machines,
  type Place,
  type RemoteAgent,
  type RemoteProject,
} from './machines.ts'
import {
  type AgentPane,
  type AppState,
  type QueuedView,
  type ScheduleView,
  waitingHere,
} from './model.ts'
import { type MenuItem, menuItems, queueMenuItems, scheduleMenuItems } from './panels/menu/state.ts'

// Another machine's agents, queued work and schedules as this machine's own
// rows: the same `AgentPane`, `QueuedView` and `ScheduleView` the side draws
// here, so a project there is drawn by the same views — `taskRow`, `queueRow`,
// `schedulesSection` — and pressed through the same actions and menus.
//
// **The machine is a value, and it travels in the id.** A row's id is what
// every control on it carries — `close-task:<id>`, `{ kind: 'task', task }`,
// `schedule-pause:<id>`, a menu's subject — so an id from another machine is
// that machine's id with the machine in front of it (`there`), and the one
// place that turns a press into an act asks `refOf` which machine it is for.
// Nothing between the drawing and that place knows two kinds of row exist.
// A task or schedule id here never starts with `@` (`TaskId`), and the
// separator is a control character no name can hold, so the two never meet.

const MARK = '@'
const SEP = '\u001f'

/** An id on another machine, as the rows here carry it. */
export function there(machine: string, id: string): string {
  return `${MARK}${machine}${SEP}${id}`
}

/** Which machine an id a row carried is on — null for this one — and its id there. */
export function refOf(id: string): { machine: string | null; id: string } {
  if (!id.startsWith(MARK)) return { machine: null, id }
  const cut = id.indexOf(SEP)
  if (cut < 0) return { machine: null, id }
  return { machine: id.slice(MARK.length, cut), id: id.slice(cut + SEP.length) }
}

/** Whether a row's id is another machine's. */
export function isThere(id: string): boolean {
  return refOf(id).machine !== null
}

/** An agent on another machine that wants you, and where it is there. */
export type WaitingThere = Place & { agent: string }

/**
 * The agents on other machines that want you, as their tabs count them
 * (`remoteStanding`): what `! N waiting` adds beside this machine's, and where
 * its press goes after them (`nextWaiting`).
 */
export function waitingThere(machines: Machines): WaitingThere[] {
  const waiting: WaitingThere[] = []
  for (const machine of machines.remotes)
    for (const project of machine.projects)
      for (const agent of project.agents)
        if (listedThere(agent) && agent.counts === 'needs-you')
          waiting.push({ machine: machine.name, project: project.name, agent: agent.id })
  return waiting
}

/**
 * The agents on other machines that wait on you, as Inbox items: what asks,
 * and what failed — the two the Inbox's head counts there (`countedThere`) and
 * the away page's Inbox lists (`thereRows`). Its task is its id with its
 * machine (`there`), so the list, the card and Open agent all know where it
 * is; what it asks is answered on its agent there, never from this machine's
 * acts, so it offers no answers here (`waitingAnswers`). Seen, since having
 * looked at it is that machine's to write down, never this one's journal.
 */
export function waitingItemsThere(machines: Machines): Waiting[] {
  const items: Waiting[] = []
  for (const machine of machines.remotes)
    for (const project of machine.projects)
      for (const agent of project.agents) {
        if (!listedThere(agent)) continue
        if (agent.counts !== 'needs-you' && agent.counts !== 'failed') continue
        const asks = agent.counts === 'needs-you'
        items.push({
          key: `there:${machine.name}:${agent.id}`,
          rev: agent.reason,
          kind: asks ? 'blocked' : 'stuck',
          group: asks ? 'asks' : 'stuck',
          owner: 'person',
          project: project.name,
          task: there(machine.name, agent.id),
          since: agent.movedAt,
          says: agent.reason,
          options: [],
          recommended: null,
          asked: null,
          seen: true,
        })
      }
  return items
}

/**
 * Where `! N waiting` goes next, after the agent in front of you: the tasks
 * here, then the agents there (`waitingThere`), round again. A task here by
 * its id, an agent there by where it is; null where nothing wants you.
 */
export function nextWaiting(
  state: AppState,
  away: readonly WaitingThere[],
): string | WaitingThere | null {
  const waiting: (string | WaitingThere)[] = [...waitingHere(state), ...away]
  if (waiting.length === 0) return null
  const place = elsewhereOf(state)
  const at = waiting.findIndex((one) =>
    typeof one === 'string'
      ? one === state.focused
      : one.machine === place?.machine &&
        one.project === place.project &&
        one.agent === place.agent,
  )
  return waiting[(at + 1) % waiting.length] ?? null
}

/**
 * The fields of a pane that make this machine's `markOf` draw the mark that
 * machine drew: a remote sends its mark, never the facts it was made of.
 */
function asMarked(agent: RemoteAgent): Pick<AgentPane, 'state' | 'waiting' | 'reason'> {
  switch (agent.mark) {
    case 'working':
      return { state: 'working', waiting: false, reason: agent.reason }
    case 'failed':
      return { state: 'failed', waiting: false, reason: agent.reason }
    case 'parked':
      return { state: 'parked', waiting: false, reason: agent.reason }
    // Not `review`, which here is an agent whose turn ended and is drawn as
    // stopped: `merged` is the state `markOf` reads as done without a journal.
    case 'done':
      return { state: 'merged', waiting: false, reason: agent.reason }
    case 'idle':
      return { state: 'blocked', waiting: false, reason: IDLE_REASON }
    case 'needs-you':
      return { state: 'blocked', waiting: true, reason: agent.reason }
    default:
      return { state: 'queued', waiting: false, reason: agent.reason }
  }
}

/** An agent there, as a pane here: its id carries its machine (`there`). */
export function paneThere(agent: RemoteAgent, project: RemoteProject, machine: Machine): AgentPane {
  return { ...paneOf(agent, project), task: there(machine.name, agent.id) }
}

/**
 * An agent there, as a pane drawn standing in its project (`side.ts`): its id
 * as it is there, which the drawing names it by — the machine goes into what
 * is pressed on the way out (`thereTarget`).
 */
export function paneOf(agent: RemoteAgent, project: RemoteProject): AgentPane {
  return {
    task: agent.id,
    project: project.name,
    name: agent.name,
    title: agent.title,
    branch: '',
    // Its lane is that machine's: nothing here can draw it but through the link.
    lane: null,
    ...asMarked(agent),
    approval: null,
    lanes: [],
  }
}

/**
 * Queued work there, as queued work here. Its state is the one that machine's
 * look said, by its own queue rule (`told.state`); a server too old to say
 * leaves the one its mark is: held where it wants somebody, paused where it is
 * parked, waiting for its time where its look gave one and no task to wait on,
 * and otherwise waiting — and what the row says under its name is that machine's.
 */
export function queuedThere(
  agent: RemoteAgent,
  project: RemoteProject,
  machine: Machine,
): AgentPane & { queued: QueuedView } {
  return { ...queuedOf(agent, project), task: there(machine.name, agent.id) }
}

/** Queued work there, as `paneOf` draws an agent there: by its id there. */
export function queuedOf(
  agent: RemoteAgent,
  project: RemoteProject,
): AgentPane & { queued: QueuedView } {
  // What it waits for is what that machine's look said, each with why; the
  // row says the first of them as a wait here does (`queueSaid`).
  const after = agent.told?.after ?? []
  // Not before a time it was given, where it waits on no task: what it waits
  // on comes first there as here (`queueStateOf`).
  const at = agent.told?.at ?? null
  // How it stands there, where that machine's look said: its reason for a
  // hold, and only what it still waits on. Older servers say none, and then
  // it is read off the mark and the waits as before.
  const said = agent.told?.state
  const state: QueueState = said
    ? said
    : agent.mark === 'needs-you'
      ? { kind: 'held', on: null, because: agent.reason }
      : agent.parked
        ? { kind: 'paused', all: false, parked: true }
        : after.length === 0 && at !== null
          ? { kind: 'scheduled', at }
          : { kind: 'waiting', on: after.map((one) => one.task) }
  return {
    ...paneOf(agent, project),
    state: 'queued',
    // Its words and waits where that machine said them; never invented where it did not.
    queued: {
      state,
      after,
      prompt: agent.told?.words ?? '',
      touches: [],
      at,
    },
  }
}

/** What a schedule there does each time, by its kind: all that machine says of it. */
const DOES: Readonly<Record<ScheduleThere['kind'], string>> = {
  agent: 'starts an agent there',
  ask: 'asks the orchestrator there',
  watch: 'looks there',
}

/**
 * A schedule there, as a schedule here: what it said of itself, and nothing
 * invented for what it did not — no runs, no findings it did not send, the
 * next run where it named one.
 */
export function scheduleThere(one: ScheduleThere, machine: string): ScheduleView {
  return { ...scheduleOf(one, machine), id: there(machine, one.id) }
}

/** A schedule there, as `paneOf` draws an agent there: by its id there. */
export function scheduleOf(one: ScheduleThere, machine: string): ScheduleView {
  return {
    id: one.id,
    name: one.name,
    project: one.project,
    said: '',
    kind: one.kind,
    does: DOES[one.kind],
    prompt: one.prompt ?? '',
    when: one.when,
    once: false,
    next: one.next === null ? [] : [one.next],
    paused: one.paused,
    by: machine,
    missed: 'once',
    runs: [],
  }
}

/** The schedules of the project a place names, as this machine's are shown. */
export function schedulesThere(machine: Machine, place: Place): ScheduleView[] {
  return schedulesOf(machine.detail)
    .filter((one) => one.project === place.project)
    .map((one) => scheduleThere(one, machine.name))
}

/**
 * The away view's verb each item of an agent's menu is, there (`/api/act/<verb>`):
 * the far side's own acts, each with its key, so a press sent twice over a link
 * that dropped is done once.
 */
export const VERB_OF: Readonly<Record<string, string>> = {
  start: 'start',
  stop: 'stop',
  'mark-done': 'done',
  rename: 'rename',
  model: 'model',
  account: 'account',
  park: 'park',
  remove: 'remove',
  'queue-start': 'queue',
  'queue-first': 'queue',
  'queue-pause': 'queue',
  'queue-resume': 'queue',
  'queue-wait': 'queue',
  'queue-remove': 'remove',
}

/**
 * What cannot cross the link at all, in the words the item says it with —
 * short, because a menu's note gives way where the menu has no room for it.
 */
function notAcross(item: string, machine: string): string | null {
  switch (item) {
    case 'changes':
      return `read on ${machine}`
    case 'editor':
      return `files on ${machine}`
    case 'copy-branch':
      return `${machine} sent none`
    // Shared from the machine whose work it is, at its own address.
    case 'share':
      return `shared on ${machine}`
    case 'queue-after':
      return `chosen on ${machine}`
    default:
      return null
  }
}

/**
 * An agent there's menu: the menu an agent here has, item for item
 * (`menuItems`, or `queueMenuItems` for queued work), each carried to that
 * machine — and off, saying why, where its link is down, where it says it
 * cannot be done to it now (its `cannot`), or where the act cannot cross a link at all.
 */
export function thereItems(
  agent: RemoteAgent,
  project: RemoteProject,
  machine: Machine,
): MenuItem[] {
  const listed = agent.queued
    ? queueMenuItems(queuedThere(agent, project, machine).queued)
    : menuItems(
        {
          lane: null,
          state: asMarked(agent).state,
          finished: agent.mark === 'done' ? { by: machine.name } : null,
        },
        0,
      )
  const down = machine.link === 'live' ? null : `${machine.name} is not linked right now`
  return listed.map((item) => {
    // Before what is true of it here: `none yet` about changes nobody here can read is not so.
    const across = notAcross(item.id, machine.name)
    if (across !== null) return { ...item, off: across }
    if (item.off) return item
    // Its address is that server's own, whether or not the link is up now.
    if (item.id === 'copy-link') return item
    if (down !== null) return { ...item, off: down }
    // What it says cannot be done to it now is off with its sentence, as an
    // item here is off by what is true of the agent. Everything else is
    // offered as it is here, and that machine answers the press — whether it
    // lets this one ask is its to say at the act, never guessed here.
    const verb = VERB_OF[item.id]
    const why = verb === undefined ? undefined : agent.cannot.find((one) => one.verb === verb)?.why
    return why === undefined ? item : { ...item, off: why }
  })
}

/** A schedule there's menu: a schedule here's, off where its link is down. */
export function thereScheduleItems(one: ScheduleView, machine: Machine): MenuItem[] {
  if (machine.link === 'live') return scheduleMenuItems(one)
  const down = `${machine.name} is not linked right now`
  return scheduleMenuItems(one).map((item) =>
    item.off || item.id === 'schedule-open' ? item : { ...item, off: down },
  )
}
