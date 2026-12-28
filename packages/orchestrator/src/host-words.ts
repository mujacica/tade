import { realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import {
  askedIn,
  documentsDir,
  expandHome,
  LINES_LOOKED_BACK,
  linksInUse,
  THEIR_WORDS_TYPES,
  taskDir,
  theirWords,
} from '@tade/core'
import { readTaskFile, type Workbench } from '@tade/workbench'

// What the orchestrator may write to an agent once projects are linked to
// accounts (`core/src/links.ts`).
//
// One orchestrator hears of every project, so what it writes may have any of
// them in it, and no code can tell a reworded fact from an instruction. So an
// agent that may not be told freely (`freelyTold`) is given two things from it
// and no other: **the person's own words**, held against what they really said,
// and **pointers** to its own project's files, documents and tasks. Anything
// else is refused whole and handed back, never trimmed.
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
  /** Sentences: the person's, or pointers. */
  texts?: readonly unknown[]
  /** Short names an agent sees, made of words the person used. */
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
const THREAD = 'here/new'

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
  done_gate_send_back: (input) => [{ task: text(input.task) || null, texts: [input.said] }],
  done_gate_overrule: (input) => [{ task: text(input.task) || null, texts: [input.said] }],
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
  'queue/decide': (p) => {
    if (p.decision !== 'steer') return []
    const from = text(p.task).split('/')[0]
    const on = text(p.on).includes('/') ? text(p.on) : `${from}/${text(p.on)}`
    // Dropping work into another project's agent hands it what that work was told.
    if (on.split('/')[0] !== from)
      return [{ task: on, texts: [p.message, `everything ${text(p.task)} was told`] }]
    return [{ task: on, texts: [p.message] }]
  },
  'check/propose': (p) => [{ task: newIn(p.project), texts: [p.mistake, p.seen], names: [p.name] }],
  'template/use': (p, tade) => {
    const values = strings(p.inputs)
    const projects = values.filter((one) => Object.hasOwn(tade.config.projects, one))
    const texts = values.filter((one) => !projects.includes(one))
    return projects.length > 0
      ? projects.map((project) => ({ task: newIn(project), texts }))
      : [{ task: null, texts }]
  },
  // A persona is what every project's agents are told they are.
  'persona/propose': (p) => [{ task: null, texts: [p.title, p.prompt], names: [p.name] }],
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
  'thread/agent': (p) => [{ task: THREAD, texts: [p.prompt] }],
  // A helper is a thread's agent, and `what` its thread's title. A command is the orchestrator's own shell.
  'jobs/start': (p) =>
    p.kind === 'helper' ? [{ task: THREAD, texts: [p.prompt], names: [p.what] }] : [],
  // A topic's title is told to the agent in it.
  'threads/act': (p) => [{ task: THREAD, texts: [p.prompt, p.title] }],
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
  'inbox/list': NOTHING,
  'template/list': NOTHING,
  'template/dry-run': NOTHING,
  'persona/list': NOTHING,
  'persona/decide': NOTHING,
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

/** Throws why a call may not be made, where it would carry the orchestrator's own words to an agent that may not have them. */
export async function wordsAllowed(tade: Workbench, method: string, p: Params): Promise<void> {
  if (!linksInUse(tade.config)) return
  const carries = Object.hasOwn(WORDS_CARRIED, method) ? WORDS_CARRIED[method] : undefined
  if (!carries)
    throw new Error(
      `${method} is refused while projects are linked to accounts: what it tells an agent is not known`,
    )
  let said: readonly string[] | null = null
  for (const { task, texts = [], names = [] } of await carries(p, tade)) {
    const sentences = texts.map(text).filter(Boolean)
    const called = names.map(text).filter(Boolean)
    if (sentences.length + called.length === 0) continue
    if (task !== null && (await tade.freelyTold(task))) continue
    said ??= theirWords(
      await tade.log.read({ types: [...THEIR_WORDS_TYPES], limit: LINES_LOOKED_BACK }),
    ).said
    const project = task?.split('/')[0] ?? null
    for (const one of sentences)
      if (!(await sentenceAllowed(tade, project, said, one))) throw new Error(refusal(project, one))
    for (const one of called)
      if (!nameAllowed(project, said, one)) throw new Error(nameRefusal(project, one))
  }
}

const who = (project: string | null): string =>
  project === null || project === 'here' || project === 'chats'
    ? 'Projects here are linked to accounts, so what every agent is told'
    : `Projects here are linked to accounts, so what an agent in ${project} is told by you`

const clip = (words: string): string => (words.length > 120 ? `${words.slice(0, 119)}…` : words)

function refusal(project: string | null, one: string): string {
  return `Not passed on, and nothing was started or changed. ${who(project)} can only be the person's own words, word for word, or a pointer: a path, document or task of that project, like "Read <path>". This is neither: "${clip(one)}". Pass a line of theirs as they said it, or ask them to say it; what they typed is kept.${project === null ? ' Where it is for one project alone, name that project.' : ''}`
}

function nameRefusal(project: string | null, one: string): string {
  return `Not passed on, and nothing was started or changed. ${who(project)} is made of the person's own words, names too, and "${clip(one)}" has a word in it they have not used lately. Name it with words of theirs.`
}

const plain = (words: string): string => words.toLowerCase().replace(/\s+/g, ' ').trim()

/** Each line the person's or a pointer; the whole of it theirs as well. */
async function sentenceAllowed(
  tade: Workbench,
  project: string | null,
  said: readonly string[],
  words: string,
): Promise<boolean> {
  if (isTheirs(said, words)) return true
  for (const line of words.split('\n').filter((one) => one.trim()))
    if (!isTheirs(said, line) && !(await isPointer(tade, project, line))) return false
  return true
}

/** How long a piece of one of their lines must be to be theirs without being the whole of it. */
const PIECE_WORDS = 4

function isTheirs(said: readonly string[], words: string): boolean {
  const want = plain(words)
  if (!want) return true
  return said.some((line) => {
    const whole = plain(line)
    if (whole === want || line.split(/\n|(?<=[.!?])\s/).some((one) => plain(one) === want))
      return true
    return want.split(' ').length >= PIECE_WORDS && pieceOf(whole, want)
  })
}

/** Whether `piece` is in `whole` at the ends of words, so no word of theirs is cut into another. */
function pieceOf(whole: string, piece: string): boolean {
  const inWord = (one: string | undefined) => one !== undefined && /[\p{L}\p{N}_-]/u.test(one)
  for (let at = whole.indexOf(piece); at >= 0; at = whole.indexOf(piece, at + 1))
    if (!inWord(whole[at - 1]) && !inWord(whole[at + piece.length])) return true
  return false
}

/** The words a pointer may have around what it points at, and nothing else. */
const GLUE: ReadonlySet<string> = new Set(
  'read see open look at the a and then in your its this that file files document documents plan task context first do what it says there go on from carry continue with follow work start'.split(
    ' ',
  ),
)

/** A line of nothing but glue and things of this project that are really there. */
async function isPointer(tade: Workbench, project: string | null, line: string): Promise<boolean> {
  if (project === null) return false
  for (const raw of line.trim().split(/\s+/)) {
    const word = raw.replace(/^[-*"'`“‘(]+|["'`”’).,:;!?]+$/g, '')
    if (!word || GLUE.has(word.toLowerCase())) continue
    if (!(await ofProject(tade, project, word))) return false
  }
  return true
}

async function ofProject(tade: Workbench, project: string, word: string): Promise<boolean> {
  if (word.startsWith(`${project}/`) && (await readTaskFile(tade.home, word))) return true
  const configured = tade.config.projects[project]
  if (!configured) return false
  const root = expandHome(configured.root)
  const places = [
    root,
    documentsDir(tade.home, project),
    join(taskDir(tade.home, `${project}/x`), '..'),
  ]
  const given = expandHome(word)
  const real = await really(isAbsolute(given) ? given : resolve(root, given))
  if (real === null) return false
  for (const place of places) {
    const at = await really(place)
    const inside = at === null ? null : relative(at, real)
    if (inside !== null && !inside.startsWith('..') && !isAbsolute(inside)) return true
  }
  return false
}

/** Where a path really is, or null where nothing is there. */
async function really(path: string): Promise<string | null> {
  try {
    return await realpath(path)
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ENAMETOOLONG') return null
    throw err
  }
}

/** Words any name may have: what is done, never what about. */
const DOING: ReadonlySet<string> = new Set(
  'add audit build change check clean fix improve investigate look md new plan research review small test tests try update work write'.split(
    ' ',
  ),
)

function nameAllowed(project: string | null, said: readonly string[], name: string): boolean {
  const used = new Set(said.flatMap((line) => line.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []))
  if (project) for (const word of project.split('-')) used.add(word)
  return (name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).every(
    (word) => /^\d+$/.test(word) || DOING.has(word) || used.has(word) || used.has(`${word}s`),
  )
}
