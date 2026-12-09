import type { AgentMark } from '@tade/core'
import { printable, printableLines } from '@tade/core/pure'
import {
  type Machine,
  type MachineLink,
  NO_DETAIL,
  type RemoteAgent,
  type RemoteProject,
  type RemoteScreen,
} from './machines.ts'

// A Tade Server this machine is linked to (`tade server link`, design §8.4),
// in the window's project list (§8.5): its tasks, grouped by project, beside
// the other machines, and an agent there opened on its conversation.
//
// **The window does not speak `tade/1`.** Whatever does — the CLI, over
// `@tade/protocol`'s client and the read-only copy it keeps under
// `servers/<name>/` — hands the window each server's `tasks` stream as lines
// (`ServerSource`), and this is the one pure fold of them into the `Machine`
// every other machine is drawn as. A copy, never a second truth: the lines are
// the server's journal as it was read, and nothing here is remembered beside
// them, so a mark is what the newest line about a task says and nothing more.
//
// **Everything a server sent was written somewhere else**, by agents and by
// other people on its threads, so every string is reduced to text
// (`printable`) and bounded before it is drawn, as `machines.ts` does for a
// projection.
//
// **Nothing is acted on from here yet.** A server's verbs are `act`s, and the
// window offers none of them: every agent there is drawn with no `can`, so its
// menu is off with why, the `+` starts nothing there, and its orchestrator has
// no tab of its own (`readOnly`).

/** One line of a server's stream, as the window reads it: `tade/1`'s `Item`, in the fields it uses. */
export interface ServerLine {
  seq: number
  ts: string
  type: string
  task: string | null
  detail: Record<string, unknown>
  message?: {
    conversation: string
    role: 'person' | 'tade' | 'agent' | 'other'
    author: string
    surface: string
    text: string | null
  }
}

/** What is held of one linked server: how its link stands, and what it has read of its tasks. */
export interface ServerHeld {
  /** What this machine calls it: the folder under `servers/`. */
  name: string
  link: MachineLink
  /** Why it is down, revoked or refused, as its client said it. Null while it is up. */
  said: string | null
  /** When it was last heard from, in this machine's clock; null before anything. */
  asOf: number | null
  /** The `tasks` stream, oldest first: the copy kept on this machine, then what was read live. */
  lines: readonly ServerLine[]
}

/**
 * Where the window's linked servers come from. `open` starts reading every
 * one and calls `changed` whenever anything held moved; `held` hands back the
 * same array until then, so a frame keeps what it drew.
 */
export interface ServerSource {
  open(changed: () => void): void
  held(): readonly ServerHeld[]
  close(): Promise<void>
}

/** Why a server is only read from this window: no work started there, and no tab for its orchestrator. */
export const READ_ONLY_THERE =
  'a server is only read from this window yet: its work is started, and its orchestrator talked to, at its desk'

/** How long a name may be; a reason or a title, a little longer. */
const NAME_MOST = 80
const SAID_MOST = 240

/** What a task's newest line of each kind says about its agent. Other lines say nothing new. */
const MARK_OF: Readonly<Record<string, AgentMark>> = {
  task_created: 'stopped',
  run_started: 'working',
  turn_started: 'working',
  permission_granted: 'working',
  permission_denied: 'working',
  turn_done: 'idle',
  permission_request: 'needs-you',
  failed: 'failed',
  run_exited: 'stopped',
  lane_exited: 'stopped',
  agent_closed: 'stopped',
  task_done: 'done',
}

/** The mark, said as a clause, in this window's words about the server's journal. */
const REASON_OF: Readonly<Record<AgentMark, string>> = {
  working: 'on a turn, as the server last said',
  idle: 'its turn ended, as the server last said',
  'needs-you': 'asking to run something, as the server last said',
  failed: 'failed, as the server last said',
  done: 'finished, as the server says',
  stopped: 'not running, as far as the server has said',
  parked: 'parked, as the server says',
}

interface TaskSeen {
  id: string
  mark: AgentMark
  title: string | null
  movedAt: number | null
}

const FOLDED = new WeakMap<ServerHeld, Machine>()

/** A linked server as a machine of the window's: the same object for the same held value. */
export function serverMachine(held: ServerHeld): Machine {
  const was = FOLDED.get(held)
  if (was !== undefined) return was
  const tasks = new Map<string, TaskSeen>()
  for (const line of held.lines) {
    if (line.task === null || !line.task.includes('/')) continue
    if (line.type === 'task_removed') {
      tasks.delete(line.task)
      continue
    }
    const at = Date.parse(line.ts)
    const seen = tasks.get(line.task) ?? {
      id: line.task,
      mark: 'stopped' as AgentMark,
      title: null,
      movedAt: null,
    }
    const mark = MARK_OF[line.type]
    const title = typeof line.detail.title === 'string' ? text(line.detail.title, SAID_MOST) : ''
    tasks.set(line.task, {
      ...seen,
      mark: mark ?? seen.mark,
      title: title === '' ? seen.title : title,
      movedAt: Number.isFinite(at) ? at : seen.movedAt,
    })
  }
  const byProject = new Map<string, RemoteAgent[]>()
  for (const task of tasks.values()) {
    const [project = '', name = ''] = task.id.split('/')
    const agents = byProject.get(project) ?? []
    agents.push({
      id: task.id,
      name: text(name, NAME_MOST),
      title: task.title,
      mark: task.mark,
      counts: task.mark,
      queued: false,
      reason: REASON_OF[task.mark],
      movedAt: task.movedAt,
      rev: null,
      approval: null,
      parked: false,
      lane: 'none',
      can: [],
      cannot: [],
    })
    byProject.set(project, agents)
  }
  const projects: RemoteProject[] = [...byProject.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, agents]) => ({
      name: text(name, NAME_MOST),
      title: null,
      agents,
      more: 0,
      watching: null,
      rev: null,
      can: [],
      cannot: [],
    }))
  const machine: Machine = {
    name: held.name,
    link: held.link,
    rev: held.lines.at(-1)?.seq ?? null,
    said: held.said === null ? null : text(held.said, SAID_MOST),
    asOf: held.asOf,
    heard: held.asOf !== null || held.lines.length > 0,
    projects,
    spend: null,
    talk: null,
    closed: false,
    seen: [],
    detail: NO_DETAIL,
    readOnly: READ_ONLY_THERE,
  }
  FOLDED.set(held, machine)
  return machine
}

/** The most rows of a conversation drawn as an agent's screen, and the widest one. */
const SCREEN_MOST = { lines: 200, width: 240 }

/**
 * An agent on a server, opened: its conversation and its task's thread, as
 * the `tasks` stream carried them, oldest first — a line per line of what was
 * said, under who said it and where. Words the server no longer keeps are said
 * to be gone, never drawn as nothing.
 */
export function serverScreen(held: ServerHeld, task: string): RemoteScreen {
  const of = SCREENS.get(held) ?? new Map<string, RemoteScreen>()
  SCREENS.set(held, of)
  const was = of.get(task)
  if (was !== undefined) return was
  const screen = screenOf(held, task)
  of.set(task, screen)
  return screen
}

// Asked every frame while somebody looks, so the same lines hand back the same
// screen and the pane is kept from the last frame (`view/last-frame.ts`).
const SCREENS = new WeakMap<ServerHeld, Map<string, RemoteScreen>>()

function screenOf(held: ServerHeld, task: string): RemoteScreen {
  const rows: string[] = []
  let at: number | null = null
  for (const line of held.lines) {
    const said = line.message
    if (line.task !== task || said === undefined) continue
    const when = Date.parse(line.ts)
    if (Number.isFinite(when)) at = when
    const who = `${text(said.author, NAME_MOST)} · ${text(said.surface, NAME_MOST)}`
    const thread = said.conversation.startsWith('thread:') ? ' · thread' : ''
    rows.push(`${who}${thread}`)
    const words = said.text === null ? '(no longer kept)' : printableLines(said.text)
    for (const row of words.split('\n')) rows.push(`  ${cut(row, SCREEN_MOST.width)}`)
    rows.push('')
  }
  if (rows.length === 0) {
    return {
      task,
      lines: [],
      at: null,
      above: 0,
      why:
        held.link === 'live'
          ? 'nothing has been said in its conversation yet'
          : `nothing of its conversation was read before ${held.name} went`,
    }
  }
  const shown = rows.slice(-SCREEN_MOST.lines)
  return { task, lines: shown, at, above: rows.length - shown.length, why: null }
}

/** Text to draw: printable, trimmed and bounded. */
function text(value: string, most: number): string {
  const plain = printable(value).trim()
  const points = [...plain]
  return points.length <= most ? plain : `${points.slice(0, most - 1).join('')}…`
}

/** A row cut to so many code points, its trailing blanks gone. */
function cut(row: string, most: number): string {
  const points = [...row]
  return (points.length <= most ? row : points.slice(0, most).join('')).trimEnd()
}
