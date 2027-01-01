import {
  askedIn,
  linksInUse,
  namesKept,
  perCompany,
  saysYes,
  TADE,
  threadIs,
  writtenFor,
} from '@tade/core'
import type { Workbench } from '@tade/workbench'

// What the orchestrator may write to an agent once projects are linked to
// accounts (`core/src/links.ts`).
//
// A company's orchestrator hears of its own projects alone, so it writes freely
// to their agents (`freelyTold`). Tade's may hold more: the person can paste one
// company's material into any conversation. So what it writes to an agent that
// may not be told freely goes through **unless it names something of another
// company's** (`namesKept`): a project, its folder, the company, or one of its
// accounts or their folders. That is refused whole and handed back, never
// trimmed, until **the person says yes** to the orchestrator's question quoting
// it (`passedByThem`). A name may be an ordinary word, so it asks more often
// than it must and never less; the person decides, never the orchestrator.
//
// It was stricter until 2026-12-30: the person's exact words and pointers to
// the project's files alone. That left a linked project's agents briefed with
// one line and nothing of what it was about, while the leak it was for — a
// paste from another company — is what names that company.
//
// It stands in front of every method of the `ToolHost`, and each is listed here
// with what it carries to an agent: one that is not listed is refused while
// links are in use, so a new one cannot forget to say.
//
// What this does not hold is the orchestrator's own shell, which runs as the
// person and can write any file they can.

type Params = Record<string, unknown>

/** Text on its way to an agent of `task`, or to every project's where that is null. */
interface Told {
  task: string | null
  /** Sentences an agent is told. */
  texts?: readonly unknown[]
  /** Short names an agent sees: a task's, a schedule's, a document's. */
  names?: readonly unknown[]
}

type Carries = (p: Params, tade: Workbench) => readonly Told[] | Promise<readonly Told[]>

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const fields = (value: unknown): Params =>
  typeof value === 'object' && value !== null ? (value as Params) : {}

/** A task not made yet, by its project. */
const newIn = (project: unknown): string => `${text(project)}/new`
const CHAT = 'chats/1'
/** A thread's agent where no thread is named: one not started yet, in a channel of the writer's own. */
const THREAD = 'here/new'

/**
 * The agent of the thread a call names. By its own id, never `THREAD`: whose it is is read
 * from its channel, and one nobody started is nobody's, so a company's orchestrator was
 * refused its own company's names in its own thread.
 */
const threadOf = (key: unknown): string =>
  text(key).startsWith('topic:') ? threadIs(text(key)) : THREAD

/** Every string in a value, however deep. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (typeof value !== 'object' || value === null) return []
  return Object.values(value).flatMap(strings)
}

const linkText = (links: unknown): unknown[] =>
  list(links).flatMap((one) => [fields(one).title, fields(one).url])

const NOTHING: Carries = () => []

const inProject = (input: Params): string | null => (input.project ? newIn(input.project) : null)

/**
 * What an extension's tool puts in front of an agent of what it is handed: in
 * words said to it, or in a record or a review its own tools read back. What
 * the orchestrator writes about a finding is not here: its verdicts are its
 * own to give, and an agent of a linked project is not shown their words (`jev`).
 */
export const TOOLS_CARRY: Readonly<Record<string, (input: Params) => readonly Told[]>> = {
  sentry_fix: (input) => [{ task: inProject(input), texts: [input.note] }],
  done_gate_send_back: (input) => [
    { task: text(input.task) || null, texts: [input.said, input.person] },
  ],
  done_gate_overrule: (input) => [
    { task: text(input.task) || null, texts: [input.said, input.looked, input.person] },
  ],
  review_say: (input) => [{ task: inProject(input), texts: [input.body] }],
  review_open: (input) => [
    { task: text(input.task) || inProject(input), texts: [input.title, input.body] },
  ],
}

/** What each method of the host carries to an agent. */
export const WORDS_CARRIED: Readonly<Record<string, Carries>> = {
  'task/create': (p) => [
    {
      task: newIn(p.project),
      texts: [p.intent, p.context, ...linkText(p.links)],
      names: [p.slug, p.produces, p.effort],
    },
  ],
  'queue/plan': (p) =>
    list(p.agents).map((one) => {
      const agent = fields(one)
      return {
        task: newIn(agent.project || p.project),
        texts: [p.context, agent.said, agent.prompt, agent.context],
        names: [agent.name, agent.produces, p.effort],
      }
    }),
  'queue/change': (p) => [
    ...(text(p.prompt) ? [{ task: text(p.task) || null, texts: [p.prompt] }] : []),
    // A schedule's name is what the tasks it makes are called.
    ...(text(p.name) ? [{ task: p.project ? newIn(p.project) : null, names: [p.name] }] : []),
  ],
  'queue/schedule': (p) => [
    {
      task: text(p.project) === 'here' ? THREAD : newIn(p.project),
      texts: [p.agent, p.said],
      names: [p.name, ...strings(p.input)],
    },
  ],
  // Leftovers decided start work the orchestrator already holds, in words it already wrote.
  'queue/leftovers': NOTHING,
  'queue/decide': (p) => {
    if (p.decision !== 'steer') return []
    const from = text(p.task).split('/')[0]
    const on = text(p.on).includes('/') ? text(p.on) : `${from}/${text(p.on)}`
    // Dropping work into another project's agent hands it what that work was told.
    if (on.split('/')[0] !== from)
      return [{ task: on, texts: [p.message, `everything ${text(p.task)} was told`] }]
    return [{ task: on, texts: [p.message] }]
  },

  // A note is told to every agent it is about.
  'memory/remember': (p) =>
    (p.scope === null || p.scope === undefined ? [null] : [p.scope].flat()).map((scope) => ({
      task: scope === null ? null : text(scope).includes('/') ? text(scope) : newIn(scope),
      texts: [p.text],
    })),
  'inbox/answer': async (p, tade) => {
    const lines = await tade.events({
      types: ['question_asked', 'question_answered', 'question_withdrawn'],
    })
    const asked = askedIn(lines).find((one) => one.id === text(p.id))
    // One of the agent's own options is its own words back.
    if (asked?.by !== 'agent' || !asked.task || asked.options.includes(text(p.answer))) return []
    return [{ task: asked.task, texts: [p.answer] }]
  },
  // In the environment of the agent it names.
  'task/rename': (p) => [{ task: text(p.task), names: [p.title] }],
  'worker/start': (p) => [{ task: text(p.task), texts: [p.prompt] }],
  'worker/steer': (p) => [{ task: text(p.task), texts: [p.message] }],
  // Why a command was refused is told to the agent that asked.
  'worker/decide': (p) => [
    { task: text(p.run).replace(/\/agent$/, ''), texts: [fields(p.decision).reason] },
  ],
  // Kept with the change, and told to the agent where it is taken up again later.
  'worker/bump': (p) => [{ task: text(p.task), texts: [p.reason] }],
  'thread/agent': (p) => [{ task: threadOf(p.thread), texts: [p.prompt] }],
  // A helper is a thread's agent, and `what` its thread's title. A command is the orchestrator's own shell.
  'jobs/start': (p) =>
    p.kind === 'helper' ? [{ task: THREAD, texts: [p.prompt], names: [p.what] }] : [],
  // A topic's title is told to the agent in it.
  'threads/act': (p) => [{ task: threadOf(p.thread), texts: [p.prompt, p.title] }],
  'chat/open': (p) => [{ task: CHAT, texts: [p.prompt] }],
  'lane/write': (p) => {
    const lane = /^(.+)\/agent$/.exec(text(p.lane))
    return lane?.[1] ? [{ task: lane[1], texts: [p.data] }] : []
  },
  // The one setting that is words told to every agent.
  'config/change': (p) =>
    text(p.path) === 'agents.instructions' ? [{ task: null, texts: [p.value] }] : [],
  // What a tool of Tade's own puts in front of an agent it starts.
  'extension/call': (p) => {
    const tool = text(p.tool)
    return Object.hasOwn(TOOLS_CARRY, tool) ? (TOOLS_CARRY[tool]?.(fields(p.input)) ?? []) : []
  },

  'file/read': NOTHING,
  'memory/read': NOTHING,
  'todos/read': NOTHING,
  'todos/confirm': NOTHING,
  'todos/add': NOTHING,
  'todos/later': NOTHING,
  'origin/allow': NOTHING,
  'status/read': NOTHING,
  'worker/pending': NOTHING,
  'memory/retire': NOTHING,
  'worker/stop': NOTHING,
  'worker/remove': NOTHING,
  'task/park': NOTHING,
  'task/done': NOTHING,
  'task/worktree': NOTHING,
  'queue/list': NOTHING,
  'documents/list': NOTHING,
  'documents/triage': NOTHING,
  'documents/delete': NOTHING,
  'documents/cleanup': NOTHING,
  'inbox/ask': NOTHING,
  'inbox/withdraw': NOTHING,
  'inbox/dismiss': NOTHING,
  'inbox/list': NOTHING,
  'intake/list': NOTHING,
  'intake/show': NOTHING,
  'config/settings': NOTHING,
  'watch/list': NOTHING,
  'watch/change': NOTHING,
  'project/open': NOTHING,
  'project/close': NOTHING,
  'project/rename': NOTHING,
  'project/reorder': NOTHING,
  'project/configure': NOTHING,
  'project/sync': NOTHING,
  'plan/limits': NOTHING,
  'trouble/report': NOTHING,
  'worker/model': NOTHING,
  'worker/thinking': NOTHING,
  'worker/account': NOTHING,
  'orchestrator/model': NOTHING,
  'worker/fresh': NOTHING,
  'worker/calls': NOTHING,
  'updates/read': NOTHING,
  'updates/run': NOTHING,
  'window/reload': NOTHING,
  'machines/read': NOTHING,
  'machines/env-move': NOTHING,
  // A server's own orchestrator and agents, on that machine's accounts.
  'servers/read': NOTHING,
  'servers/conversation': NOTHING,
  'servers/act': NOTHING,
  'servers/say': NOTHING,
  'threads/list': NOTHING,
  'thread/stop': NOTHING,
  'jobs/stop': NOTHING,
  'jobs/list': NOTHING,
  'worker/list': NOTHING,
  'events/read': NOTHING,
  'chat/list': NOTHING,
  'chat/reopen': NOTHING,
  'terminal/list': NOTHING,
  'terminal/open': NOTHING,
  'terminal/close': NOTHING,
  'terminal/rename': NOTHING,
  'terminal/run': NOTHING,
  'terminal/read': NOTHING,
  'terminal/search': NOTHING,
  'said/search': NOTHING,
}

/** The lines the person's yes to a passage is read out of (`passedByThem`). */
const ANSWER_TYPES = ['question_asked', 'question_answered', 'said'] as const

/** How far back a yes to a passage is looked for. */
const ANSWERS_LOOKED_BACK = 400

/**
 * Throws why a call may not be made, where it would carry to an agent something of
 * another company's that the person has not said may go there. `whole` is the
 * workbench unscoped: what is kept is asked of every project there is, never of the
 * ones this orchestrator is told of. `id` is the orchestrator writing: only a yes in
 * its own conversation lets its words go.
 */
export async function wordsAllowed(
  tade: Workbench,
  method: string,
  p: Params,
  whole: Workbench = tade,
  id: string = TADE,
): Promise<void> {
  if (!linksInUse(whole.config)) return
  const carries = Object.hasOwn(WORDS_CARRIED, method) ? WORDS_CARRIED[method] : undefined
  if (!carries)
    throw new Error(
      `${method} is refused while projects are linked to accounts: what it tells an agent is not known`,
    )
  let lines: readonly AnswerLine[] | null = null
  for (const { task, texts = [], names = [] } of await carries(p, tade)) {
    const words = [...texts, ...names].map(text).filter(Boolean)
    if (words.length === 0) continue
    // A company's starts a thread in its own channels alone (`callAllowed`), so its agent is its own.
    if (task === THREAD && id !== TADE) continue
    if (task !== null && (await tade.freelyTold(task))) continue
    const project = task?.split('/')[0] ?? null
    const kept = [...new Set(words.flatMap((one) => namesKept(whole.config, project, one)))]
    if (kept.length === 0) continue
    lines ??= (
      (await whole.log.read({
        types: [...ANSWER_TYPES],
        limit: ANSWERS_LOOKED_BACK,
      })) as readonly AnswerLine[]
    ).filter((line) => inConversationOf(whole, id, line))
    if (!passedByThem(kept, lines)) throw new Error(refusal(project, kept.length))
  }
}

const who = (project: string | null): string =>
  project === null || project === 'here' || project === 'chats'
    ? 'every agent'
    : `an agent in ${project}`

/**
 * Why a passage was held, without naming what in it was: that may be what the
 * orchestrator is not told of either (`failed`).
 */
function refusal(project: string | null, count: number): string {
  const things = count === 1 ? 'something' : `${count} things`
  return `Not passed on, and nothing was started or changed: this names ${things} of another company's, which ${who(project)} may not be told of unless the person says so. Ask them with tade_ask, quoting what you meant to pass on, whether it may go to ${who(project)} (yes, or no); once they say yes, make the same call again. If it is not needed, leave that part out and make the call without it.${project === null ? ' Where it is for one project alone, name that project.' : ''}`
}

/** A journal line, as far as a yes to a passage is read out of one. */
interface AnswerLine {
  type: string
  detail: Record<string, unknown>
}

/**
 * Whether a line is in orchestrator `id`'s own conversation: never a thread's, and where
 * there are several orchestrators, never one written for another. A "yes" typed to a
 * company's orchestrator, or a question it asked naming the same things, is not the
 * person letting Tade's words go — and the scoped log keeps a one-word "yes" (`wordless`).
 * An answer is carried whatever it says of whose it is: it is matched to its question by id.
 */
function inConversationOf(whole: Workbench, id: string, line: AnswerLine): boolean {
  if (line.type === 'question_answered') return true
  if (line.type === 'said' && line.detail.thread !== undefined) return false
  if (!perCompany(whole.config)) return true
  return (writtenFor({ detail: line.detail }) ?? TADE) === id
}

/**
 * Whether the person said yes to the orchestrator's newest question that names
 * every one of `kept`: an option they pressed or an answer they typed in the
 * Inbox, in the window or on a device of theirs, or a line they said after it
 * before it asked anything else. An answer the orchestrator wrote down for them
 * is not theirs here: it is the one deciding.
 */
export function passedByThem(kept: readonly string[], lines: readonly AnswerLine[]): boolean {
  const str = (value: unknown) => (typeof value === 'string' ? value : '')
  const names = (detail: Record<string, unknown>) => {
    const options = Array.isArray(detail.options) ? detail.options.map(str) : []
    const words = [str(detail.question), ...options].join('\n').toLowerCase()
    return kept.every((one) => words.includes(one.toLowerCase()))
  }
  let at = -1
  for (let n = lines.length - 1; n >= 0 && at < 0; n--) {
    const line = lines[n]
    if (line?.type === 'question_asked' && line.detail.by === 'orchestrator' && names(line.detail))
      at = n
  }
  const asked = lines[at]?.detail
  if (!asked) return false
  const id = str(asked.id)
  const options = Array.isArray(asked.options) ? asked.options.map(str) : []
  let typed = true
  for (const line of lines.slice(at + 1)) {
    const { detail } = line
    if (line.type === 'question_answered' && detail.id === id) {
      const by = str(detail.by)
      if (!(by === 'you' || by.startsWith('device '))) continue
      const option = typeof detail.picked === 'number' ? options[detail.picked] : undefined
      return saysYes(option ?? str(detail.answer)) === true
    }
    if (line.type === 'question_asked' && detail.by === 'orchestrator') typed = false
    if (line.type === 'said' && typed) {
      const yes = saysYes(str(detail.text))
      if (yes !== null) return yes
    }
  }
  return false
}
