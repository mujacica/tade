import type { TadeEvent } from './events.ts'

// Chats: agents that belong to no project.
//
// Somebody wants an agent to talk to about this machine, or about something
// that is nothing to do with any repository they have open. That is not a
// task — there is no work to merge, nothing to check and nobody to attribute
// a commit to — so it is not one: no task file, no branch, no worktree, and
// none of the instructions a task's agent is given about committing, checking
// and pushing. It is a conversation in the lower pane, beside the terminals,
// and it is an agent in every other way: a lane with a harness in it, through
// the same supervision channel, so what it costs, how long it ran, which
// account it ran as and whether that account was a subscription all land in
// the same folds as every other agent's (`spendFrom`, `runtimeFrom`).
//
// The whole of what makes one a chat is its id. `chats` is the first segment
// of the task, which is where every fold in Tade reads a project from, so a
// chat's spend and runtime file themselves under `chats` without a word from
// anybody — and `chats` is a name no project may have (`CHATS`, checked where
// a project is opened), so the bucket can never be some repository's.

/**
 * The first segment of every chat's task id, and a project name nothing may
 * use. A reserved word rather than a flag on a record, because the folds that
 * have to tell a chat from a task — spend, runtime, the registry, the window's
 * tabs — all have the id and nothing else.
 */
export const CHATS = 'chats'

/** `chats/3` → 3; `chats/3/agent` → 3. Null for anything that is not a chat's. */
export function chatNumberOf(id: string): number | null {
  const parts = id.split('/')
  if (parts[0] !== CHATS) return null
  const said = parts[1] ?? ''
  if (!/^\d+$/.test(said)) return null
  // Two segments is the task, three is its lane, and `chats/3/agent/x` is
  // nobody's: a prefix match would read a lane Tade never made as a chat.
  if (parts.length > 3 || (parts.length === 3 && parts[2] !== 'agent')) return null
  return Number(said)
}

/**
 * Whether this is an agent with no task — a chat's id, `chats/3`, or a thread
 * agent's, `here/k7f2` — rather than a task's. Every fold that must not treat
 * one as a task (asking, waiting, leftovers, turn ends, the prompt) asks this.
 */
export function isChatTask(id: string): boolean {
  return (id.split('/').length === 2 && chatNumberOf(id) !== null) || isThreadAgent(id)
}

// Thread agents: an agent with no project, bound to one thread
// (THREADS-FLOW.md §4). Its id carries its topic's id — `topic:k7f2` ↔
// `here/k7f2` — so the thread it answers in is read off the id, with no map to
// keep, and `here` takes `chats`' place as the reserved first segment every
// fold reads a project from: its spend and runtime file under `here`. Old
// `chats/<n>` ids keep reading as they did; new agents get `here/<id>`.

/** The first segment of every thread agent's id, and a project name nothing may use. */
export const HERE = 'here'

/** A topic's id, as fits one segment of a `tade/1` task (`[a-z0-9][a-z0-9._-]{0,99}`). */
const TOPIC_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/

/** `here/k7f2` → `k7f2`; `here/k7f2/agent` → `k7f2`. Null for anything else. */
function topicIdOf(id: string): string | null {
  const parts = id.split('/')
  if (parts[0] !== HERE || !TOPIC_ID.test(parts[1] ?? '')) return null
  if (parts.length > 3 || (parts.length === 3 && parts[2] !== 'agent')) return null
  return parts[1] ?? null
}

/** Whether this is a thread agent's id — `here/k7f2` — rather than its lane or a task's. */
export function isThreadAgent(id: string): boolean {
  return id.split('/').length === 2 && topicIdOf(id) !== null
}

/** The thread agent a topic has: `topic:k7f2` → `here/k7f2`. Null for a key that is not a topic's. */
export function threadAgentOf(topic: string): string | null {
  if (!topic.startsWith('topic:')) return null
  const id = topic.slice('topic:'.length)
  return TOPIC_ID.test(id) ? `${HERE}/${id}` : null
}

/** The topic a thread agent answers in: `here/k7f2` or its lane `here/k7f2/agent` → `topic:k7f2`. */
export function topicOfAgent(id: string): `topic:${string}` | null {
  const topic = topicIdOf(id)
  return topic === null ? null : `topic:${topic}`
}

/** Whether this is a chat's lane — `chats/3/agent`. */
export function isChatLane(id: string): boolean {
  return id.split('/').length === 3 && chatNumberOf(id) !== null
}

/** The task a chat's lane belongs to: `chats/3/agent` → `chats/3`. */
export function chatTaskOf(lane: string): string {
  return lane.split('/').slice(0, 2).join('/')
}

/**
 * The task id the next chat gets: one past the highest number the journal has
 * ever carried.
 *
 * A fold over what happened rather than a counter anybody keeps, like every
 * other statistic here — and unlike the lowest free number, which is how a
 * terminal is named. A terminal is a shell and reusing its name costs nothing;
 * a chat is a conversation, and a harness names its session after the task, so
 * a second `chats/3` would not be a new chat at all. It would be the one
 * somebody closed this morning, carrying on mid-sentence.
 *
 * The journal is the only thing that remembers a chat that is over: the lane
 * registry forgets a dead lane whose task has no file, and a chat never has
 * one.
 */
export function nextChatTask(events: readonly TadeEvent[]): string {
  let highest = 0
  for (const event of events) {
    for (const said of [event.task, event.lane]) {
      const number = said ? chatNumberOf(said) : null
      if (number !== null && number > highest) highest = number
    }
  }
  return `${CHATS}/${highest + 1}`
}

/**
 * What a chat is called on its tab: `chat` and its number — `chat 1`. Its
 * number, because that is its id, and the id is what the orchestrator is told
 * to steer and stop it by. Never its harness: there is one, Tade's own, and
 * which it is is nobody's business but Tade's (`harness` is kept for callers).
 */
export function chatName(task: string, _harness: string): string {
  const number = chatNumberOf(task)
  return `chat ${number ?? ''}`.trim()
}
