import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve, sep } from 'node:path'
import {
  type Config,
  chatName,
  chatNumberOf,
  chatTaskOf,
  type EventFilter,
  type EventInput,
  expandHome,
  forOrchestrator,
  isChatLane,
  isChatTask,
  isThreadAgent,
  type Note,
  nextChatTask,
  notesFor,
  OWN_SIGN_IN,
  ownerCompany,
  ownerGone,
  ownerGoneSays,
  ownerId,
  ownersFrom,
  PLACE_LINES,
  perCompany,
  placesFrom,
  routeIn,
  senderOfTask,
  sendRefused,
  startingModel,
  type TadeEvent,
  type TaskId,
  type ThinkingLevel,
  type ThreadTold,
  threadAgentNotes,
  threadAgentOf,
  threadModelOf,
  topicOfAgent,
} from '@tade/core'
import type { HarnessSession, Offer, WorkerModel } from '@tade/harnesses-core'
import type { LaneRecord } from './registry.ts'
import { readThreadWords, replyInThread, type ThreadWord, toldTo } from './thread-words.ts'
import type { StartRunRequest } from './workers.ts'

// Opening an agent with no task — a thread agent, `here/<topic>`, and the chat
// it replaces, `chats/<n>` — and finding the ones that are open.
//
// Either is an agent whose id says it has no task (`core/src/chat.ts` carries
// what that means), so almost nothing here is new: it goes through
// `startAgent` like every other agent, which is what puts its turns on the
// supervision channel and its spend in the journal under a task Tade can add
// up. What this file is for is the four decisions such an agent makes
// differently (`startWithoutTask`), and keeping them in one place so every way
// of opening one makes them the same way. A thread agent is opened, stopped and
// brought back by its topic (THREADS-FLOW.md §4); `openChat` is the old door,
// kept until the chat tools and tabs are retired.

/** A chat, as the window's tabs and the orchestrator's list see one. */
export interface ChatInfo {
  /** Its lane: `chats/3/agent`. What the window puts in front. */
  id: string
  /** Its task: `chats/3`. What steers and stops it. */
  task: string
  /**
   * Empty, always: a chat belongs to no project, which is why its tab is in
   * the lower pane whichever project you are standing in.
   */
  project: string
  /** `pi 1`, `codex 2`: what its tab says. */
  name: string
  cwd: string
  harness: string
  startedAt: number
  /**
   * When its tab was first opened, which a chat brought back keeps
   * (`LaneRecord.openedAt`): what the tabs are ordered by, so one reopened
   * goes back where it was rather than after every chat that stayed open.
   */
  openedAt: number
}

/** What opening a chat needs of the workbench, and nothing else. */
export interface ChatHost {
  events(filter?: EventFilter): Promise<TadeEvent[]>
  startAgent(req: StartRunRequest): Promise<LaneRecord>
}

export interface OpenChatRequest {
  /** Which agent to talk to. The default route's harness unless said. */
  harness?: string
  /** Where it stands. Your home directory unless said — see `chatCwd`. */
  cwd?: string
  /** What to say to it first. Nothing, for one opened to type into. */
  prompt?: string
}

/**
 * Where a chat stands when nobody said: your home directory.
 *
 * Not a project's checkout, which would put an agent with no task and no
 * branch in a tree other agents are committing from — the one place a stray
 * edit is indistinguishable from somebody's work. Not Tade's own home either,
 * which holds every task file, every journal and every key. Your home is
 * where a shell opens, it is yours rather than any repository's, and an agent
 * asked about this machine is already where the question is.
 */
export function chatCwd(req: Pick<OpenChatRequest, 'cwd'>): string {
  return req.cwd?.trim() || homedir()
}

/**
 * Start an agent with no task: the last three of the four decisions every
 * such agent makes (the first, its id, is its door's), made here so a chat and
 * a thread agent, opened or brought back, make them the same way.
 */
function startWithoutTask(
  on: Pick<ChatHost, 'startAgent'>,
  req: {
    task: TaskId
    cwd: string
    prompt: string
    harness?: string
    account?: string
    model?: WorkerModel
    thinking?: ThinkingLevel
    openedAt?: number
  },
): Promise<LaneRecord> {
  return on.startAgent({
    task: req.task,
    cwd: req.cwd,
    // It owns no files, so no boundary: every write it makes is asked.
    worktree: '',
    prompt: req.prompt,
    // No extension tools: every one is about a task's files.
    extras: {},
    ...(req.harness ? { harness: req.harness } : {}),
    ...(req.account ? { account: req.account } : {}),
    ...(req.model ? { model: req.model } : {}),
    ...(req.thinking ? { thinking: req.thinking } : {}),
    ...(req.openedAt !== undefined ? { openedAt: req.openedAt } : {}),
  })
}

/**
 * Open a chat: the one door, so the four decisions below are made once.
 *
 * **Its number comes from the journal** (`nextChatTask`), never from what is
 * running: a harness names its session after the task, so reusing a closed
 * chat's number would reopen that conversation instead of starting one. Two
 * types of event rather than the whole journal, and read once per chat opened
 * rather than per frame.
 *
 * **It is given no extension tools.** `extras: {}` rather than what the
 * extension host offers, because every tool Tade's extensions hand an agent —
 * running the project's checks, reading its review, updating its
 * dependencies, saying its task is done — is about a task's files, and a chat
 * has none. A tool that can only throw is a tool that costs a turn to
 * discover.
 *
 * **It is told it is a chat** by `composeAgentPrompt`, which reads that off
 * the task id, so this does not pass a prompt of its own and a chat reopened
 * from its lane is told the same thing.
 *
 * **It owns no files, so it has no worktree boundary** (`worktree: ''`). That
 * boundary is what makes a write *routine* instead of asked, and a chat stands
 * in your home directory: every project checkout, every key and every file you
 * have is under it. So there is no boundary at all — nothing a chat writes is
 * its own work, which is the same sentence its prompt says to it, and under
 * `policy` approvals it is asked before changing anything. Its commands are
 * still read by whoever reads commands.
 */
export async function openChat(on: ChatHost, req: OpenChatRequest = {}): Promise<ChatInfo> {
  const task = nextChatTask(await on.events({ types: ['lane_opened', 'run_started'] }))
  const cwd = chatCwd(req)
  const record = await startWithoutTask(on, {
    task: task as TaskId,
    cwd,
    prompt: req.prompt?.trim() ?? '',
    ...(req.harness ? { harness: req.harness } : {}),
  })
  const opened = chatOf(record)
  // Said rather than handed back half-made: a lane that is not alive is a chat
  // that did not start, and a tab for one is a tab nothing is behind.
  if (!opened) throw new Error(`the chat did not start in ${cwd}`)
  return opened
}

/**
 * Bring a chat that was running when Tade closed back where it left off.
 *
 * Its folder comes off its own stored lane spec rather than from anything
 * that knows where tasks work, because a chat has no worktree to look up —
 * which is exactly why the window's ordinary reopen walks past it.
 */
export function reopenChat(on: ChatHost, lane: LaneRecord): Promise<LaneRecord> {
  return startWithoutTask(on, {
    task: chatTaskOf(lane.id) as TaskId,
    cwd: lane.spec.cwd,
    prompt: '',
    ...(lane.harness ? { harness: lane.harness } : {}),
    ...(lane.account ? { account: lane.account } : {}),
    // Its tab goes back where it was. Chats reopened as the window opens all
    // start again at once, in no particular order, so the moment each started
    // this time says nothing about where its tab belongs.
    openedAt: lane.openedAt ?? lane.startedAt,
  })
}

/** One lane as a chat, or null when it is not one — or not running. */
function chatOf(lane: LaneRecord): ChatInfo | null {
  if (!isChatLane(lane.id) || !lane.alive) return null
  const task = chatTaskOf(lane.id)
  return {
    id: lane.id,
    task,
    project: '',
    name: chatName(task, lane.harness ?? ''),
    cwd: lane.spec.cwd,
    harness: lane.harness ?? '',
    startedAt: lane.startedAt,
    openedAt: lane.openedAt ?? lane.startedAt,
  }
}

/**
 * The chats among a registry's lanes, in the order their tabs were first
 * opened — never the order they last started in, which for chats the window
 * reopened as it opened is the order their harnesses happened to come up.
 */
export function chatsFrom(lanes: readonly LaneRecord[]): ChatInfo[] {
  return lanes
    .flatMap((lane) => chatOf(lane) ?? [])
    .sort((a, b) => a.openedAt - b.openedAt || a.id.localeCompare(b.id))
}

/**
 * The chats and thread agents that were running when Tade last closed and did
 * not come back with it: `reopenChat` brings either back off its stored spec.
 */
export function lostChats(lanes: readonly LaneRecord[]): LaneRecord[] {
  return lanes.filter(
    (lane) =>
      (isChatLane(lane.id) || topicOfAgent(lane.id) !== null) && !lane.alive && lane.lost === true,
  )
}

// --- chats that were closed
//
// Closing a chat ends its agent and leaves its conversation where its harness
// keeps it, so one closed by accident — or on purpose and wanted again — can
// come back: the same number, the same harness, the same folder, carrying on
// the same conversation, with its tab back where it was. The journal is what
// remembers it, because the lane registry forgets a closed chat the next time
// the window opens (`forgettable`: a chat has no task file), and its harness
// is what says whether the conversation is still there.

/**
 * Said whenever a chat comes back: whatever it had running in the background
 * when it closed ended with it.
 *
 * A harness's subagents and background shells are its own process's children,
 * so they end with its lane. The conversation it comes back to still has them
 * being started and nothing saying they stopped, so anybody reading it — the
 * agent included — would wait on one for ever.
 */
export const BACKGROUND_ENDED =
  'Anything it had running in the background when it closed — a subagent, a background shell — ended with it and is not running now.'

/** What the journal says of chats: when each opened and stopped, in what, and where. */
const CHAT_EVENTS = [
  'run_started',
  'lane_opened',
  'lane_closed',
  'lane_exited',
  'run_exited',
] as const

/** A chat as the journal remembers it, before its harness is asked about its conversation. */
export interface ChatHeard {
  task: TaskId
  harness: string
  /** The account it ran as, when not its harness's own sign-in. */
  account: string | null
  cwd: string
  /** When its tab was first opened. */
  openedAt: number
  /** When it last stopped, if it has not started since; null where nothing was heard stop. */
  closedAt: number | null
}

/** A chat that is not running, whose conversation its harness still keeps. */
export interface ClosedChat {
  /** Its lane, `chats/5/agent`: the id it had, and has again once it is back. */
  id: string
  /** Its task, `chats/5`: what brings it back. */
  task: string
  /** `claude-code 5`: what its tab said. */
  name: string
  cwd: string
  harness: string
  account: string | null
  /** When its tab was first opened: where its tab goes back to. */
  openedAt: number
  /** When it stopped; null where the journal never heard it stop, as when the window closed on it. */
  closedAt: number | null
  /** The first thing said in it, on one line. */
  first: string
  /** Its harness's own id for the conversation. */
  session: string
}

/** A conversation a harness keeps for a folder that is no chat of Tade's: one somebody had there themselves. */
export interface OtherSession {
  harness: string
  account: string | null
  cwd: string
  /** The harness's own id for it, which is what carrying it into a chat takes. */
  session: string
  at: number
  first: string
}

/** What a chat can be brought back from: closed chats, a folder's other conversations, and what could not be read. */
export interface ChatSessions {
  closed: ClosedChat[]
  others: OtherSession[]
  /** A harness whose record could not be read, in words: a look that failed is not a look that found nothing. */
  problems: string[]
}

/** What bringing a chat back needs of the workbench. */
export interface ClosedChatHost extends ChatHost {
  lanes(): readonly LaneRecord[]
  /** A harness's conversations in a folder, asked of its own adapter (`WorkerAdapter.sessions`). */
  sessionsIn(req: {
    harness: string
    account?: string | null
    cwd: string
    tasks: readonly TaskId[]
  }): Promise<HarnessSession[]>
  /** Have a chat carry on one of them (`WorkerAdapter.carrySession`). */
  carrySession(req: {
    harness: string
    account?: string | null
    session: string
    task: TaskId
    cwd: string
  }): Promise<boolean>
  /** Whether a harness can come back to a conversation, as every surface offers it (`resumeOffer`). */
  resumeOf(harness: string): Offer
}

/** A text field of an event's detail, or empty. */
function said(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * Every chat the journal has heard of, in the order each was first opened.
 * Pure: a fold over `CHAT_EVENTS`, oldest first, so a chat started again
 * after it stopped is not stopped any more.
 */
export function chatsHeard(events: readonly TadeEvent[]): ChatHeard[] {
  // Chats by number only: a thread agent (`here/<topic>`) is heard by its topic.
  return heardOf(events, (task) => isChatTask(task) && chatNumberOf(task) !== null)
}

/** The agents with no task `which` picks out, as the journal remembers them, first opened first. */
function heardOf(events: readonly TadeEvent[], which: (task: string) => boolean): ChatHeard[] {
  const heard = new Map<string, ChatHeard>()
  // When its lane first opened is when its tab did; until that is heard, the
  // first thing heard of it stands in.
  const tabbed = new Set<string>()
  for (const event of events) {
    const task = event.task ?? ''
    if (!which(task)) continue
    const at = Date.parse(event.ts)
    if (Number.isNaN(at)) continue
    const one = heard.get(task) ?? {
      task: task as TaskId,
      harness: '',
      account: null,
      cwd: '',
      openedAt: at,
      closedAt: null,
    }
    heard.set(task, one)
    switch (event.type) {
      case 'run_started':
        one.harness = said(event.detail.adapter) || one.harness
        one.account = said(event.detail.account) || null
        one.cwd = said(event.detail.cwd) || one.cwd
        one.closedAt = null
        break
      case 'lane_opened':
        if (event.lane !== `${task}/agent`) break
        if (!tabbed.has(task)) one.openedAt = at
        tabbed.add(task)
        one.cwd = said(event.detail.cwd) || one.cwd
        one.closedAt = null
        break
      default:
        one.closedAt = at
    }
  }
  return [...heard.values()]
    .filter((one) => one.harness !== '' && one.cwd !== '')
    .sort((a, b) => a.openedAt - b.openedAt)
}

/**
 * What a chat can be brought back from: every closed chat whose conversation
 * its harness still keeps, newest closed first, and — for each of `harnesses`
 * in each of `folders`, and in every folder a chat stood in — the other
 * conversations that harness keeps there, newest first.
 *
 * Every conversation is its harness's to find and name, asked of its own
 * adapter: nothing here reads a harness's store. A harness that cannot come
 * back to one (`resumeOffer`) is not asked, and offers none.
 */
export async function chatSessions(
  on: ClosedChatHost,
  opts: { harnesses?: readonly string[]; folders?: readonly string[] } = {},
): Promise<ChatSessions> {
  const heard = chatsHeard(await on.events({ types: CHAT_EVENTS }))
  const open = new Set(
    on
      .lanes()
      .filter((lane) => isChatLane(lane.id) && lane.alive)
      .map((lane) => chatTaskOf(lane.id)),
  )
  const problems: string[] = []
  const resumes = (harness: string): boolean => {
    try {
      return on.resumeOf(harness).shown
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err))
      return false
    }
  }
  // One question per harness, account and folder, carrying every chat that
  // stood there, so its harness names which of its conversations each one's is.
  const asks = new Map<string, { harness: string; account: string | null; cwd: string }>()
  const chatsAt = new Map<string, ChatHeard[]>()
  const keyOf = (harness: string, account: string | null, cwd: string) =>
    JSON.stringify([harness, account, cwd])
  for (const harness of new Set([...(opts.harnesses ?? []), ...heard.map((one) => one.harness)])) {
    if (!resumes(harness)) continue
    for (const cwd of opts.harnesses?.includes(harness) ? (opts.folders ?? []) : []) {
      asks.set(keyOf(harness, null, cwd), { harness, account: null, cwd })
    }
  }
  for (const one of heard) {
    if (!resumes(one.harness)) continue
    const key = keyOf(one.harness, one.account, one.cwd)
    asks.set(key, { harness: one.harness, account: one.account, cwd: one.cwd })
    chatsAt.set(key, [...(chatsAt.get(key) ?? []), one])
  }
  const closed: ClosedChat[] = []
  const others: OtherSession[] = []
  await Promise.all(
    [...asks].map(async ([key, ask]) => {
      const chats = chatsAt.get(key) ?? []
      let sessions: HarnessSession[]
      try {
        sessions = await on.sessionsIn({ ...ask, tasks: chats.map((one) => one.task) })
      } catch (err) {
        problems.push(
          `could not read ${ask.harness}'s conversations in ${ask.cwd}: ${err instanceof Error ? err.message : String(err)}`,
        )
        return
      }
      for (const session of sessions) {
        const chat = session.task ? chats.find((one) => one.task === session.task) : undefined
        if (!chat) {
          if (!session.task)
            others.push({ ...ask, session: session.id, at: session.at, first: session.first })
          continue
        }
        if (open.has(chat.task)) continue
        closed.push({
          id: `${chat.task}/agent`,
          task: chat.task,
          name: chatName(chat.task, chat.harness),
          cwd: chat.cwd,
          harness: chat.harness,
          account: chat.account,
          openedAt: chat.openedAt,
          closedAt: chat.closedAt,
          first: session.first,
          session: session.id,
        })
      }
    }),
  )
  const when = (one: ClosedChat) => one.closedAt ?? one.openedAt
  return {
    closed: closed.sort((a, b) => when(b) - when(a) || b.task.localeCompare(a.task)),
    others: others.sort((a, b) => b.at - a.at),
    problems,
  }
}

/** A chat named the ways a person or a list names one — `chats/5`, `chats/5/agent`, `5`, `claude-code 5` — as its task. */
export function chatTaskNamed(name: string): TaskId | null {
  const trimmed = name.trim()
  const number = chatNumberOf(trimmed) ?? Number(/(?:^|\s)(\d+)$/.exec(trimmed)?.[1] ?? Number.NaN)
  return Number.isInteger(number) && number > 0 ? (`chats/${number}` as TaskId) : null
}

/**
 * Bring a closed chat back: its own number, in the harness and folder it ran
 * in, carrying on the conversation its harness kept, with its tab back where
 * it was. Nothing is said to it — what it was asked was asked once.
 *
 * Refused, in words, for a chat that is open already, one that never was, one
 * whose harness cannot come back to a conversation (its own sentence why), and
 * one whose harness no longer keeps the conversation — never started over
 * under the old number as though it had been brought back.
 */
export async function reopenClosedChat(
  on: ClosedChatHost,
  name: string,
): Promise<{ chat: ChatInfo; said: string }> {
  const task = chatTaskNamed(name)
  if (!task) throw new Error(`${name} is not a chat: a chat is named by its number, like chats/5`)
  if (on.lanes().some((lane) => lane.id === `${task}/agent` && lane.alive)) {
    throw new Error(`${task} is open already`)
  }
  const heard = chatsHeard(await on.events({ types: CHAT_EVENTS })).find((one) => one.task === task)
  if (!heard) throw new Error(`no chat called ${task} was ever opened here`)
  const offered = on.resumeOf(heard.harness)
  if (!offered.shown) throw new Error(`${task} ran in ${heard.harness}, which ${offered.note}`)
  const kept = await on.sessionsIn({
    harness: heard.harness,
    account: heard.account,
    cwd: heard.cwd,
    tasks: [task],
  })
  if (!kept.some((one) => one.task === task)) {
    throw new Error(
      `${heard.harness} no longer keeps ${task}'s conversation, so there is nothing to bring back: open a new chat instead`,
    )
  }
  const record = await startWithoutTask(on, {
    task,
    cwd: heard.cwd,
    prompt: '',
    harness: heard.harness,
    ...(heard.account ? { account: heard.account } : {}),
    openedAt: heard.openedAt,
  })
  const chat = chatOf(record)
  if (!chat) throw new Error(`${task} did not start again in ${heard.cwd}`)
  return { chat, said: BACKGROUND_ENDED }
}

/**
 * Open a chat that carries on a conversation its harness keeps for a folder
 * and no chat of Tade's is (`OtherSession`): a new number, made to come back
 * to that conversation by its harness (`carrySession`) before its first
 * launch, and then opened like any other chat with nothing said to it.
 */
export async function chatFromSession(
  on: ClosedChatHost,
  req: { harness: string; account?: string | null; cwd: string; session: string },
): Promise<{ chat: ChatInfo; said: string }> {
  const offered = on.resumeOf(req.harness)
  if (!offered.shown) throw new Error(`${req.harness} ${offered.note}`)
  const task = nextChatTask(await on.events({ types: ['lane_opened', 'run_started'] })) as TaskId
  if (!(await on.carrySession({ ...req, task }))) {
    throw new Error(`${req.harness} has no conversation ${req.session} in ${req.cwd}`)
  }
  const record = await startWithoutTask(on, {
    task,
    cwd: req.cwd,
    prompt: '',
    harness: req.harness,
    ...(req.account ? { account: req.account } : {}),
  })
  const chat = chatOf(record)
  if (!chat) throw new Error(`the chat did not start in ${req.cwd}`)
  return { chat, said: BACKGROUND_ENDED }
}

// --- thread agents: an agent with no task, bound to one thread
//
// A thread agent is what a chat becomes in a world of threads
// (THREADS-FLOW.md §4): the same four decisions, but its id is its topic's —
// `topic:k7f2` ↔ `here/k7f2` — so it is started, stopped and brought back by
// the topic, and nothing keeps a map from one to the other. It stands in your
// home folder unless the thread said otherwise (D1), and never in an open
// project's checkout: an agent working in a project is a task.

/** A thread agent, as the threads and the orchestrator see one. */
export interface ThreadAgentInfo extends ChatInfo {
  /** Its thread: `topic:k7f2`. What starts, stops and brings it back. */
  topic: `topic:${string}`
}

/** What starting, stopping and bringing back a thread agent needs of the workbench. */
export interface ThreadAgentHost extends ClosedChatHost {
  stopAgent(task: string): Promise<void>
  /**
   * Set an agent's conversation aside whole, so its next start opens a new
   * one (`WorkerAdapter.setAside`, never deleted): what it is kept under, null
   * where there was none. Absent where no harness here can.
   */
  setAside?(harness: string, task: string): Promise<string | null>
  /** Where Tade writes down what was done (`conversation_unresumable`). */
  readonly log?: { append(input: EventInput): Promise<TadeEvent> }
  /**
   * The open projects, whose checkouts no thread agent stands in, and what a
   * thread's agent runs on (`threads.*`, `channels.*`, `threadModelOf`).
   */
  readonly config: Config
  /** Tade's home, where a thread's words are kept (`thread.jsonl`): what one started again is told. */
  readonly home: string
}

/** What a thread's agent starts on, as `threadModelOf` resolves it for a start: harness, model, thinking, account. */
export interface ThreadAgentOn {
  harness: string
  model?: WorkerModel
  thinking?: ThinkingLevel
  /** Absent for the harness's own sign-in, or where the machine's account row decides. */
  account?: string
}

/**
 * What a topic's agent starts on (design §5.1): the thread's own choice
 * (`thread_model`), its channel's, every thread's, else the `medium` size —
 * read from what was told of it and the config as it is now. One a person
 * named a harness for keeps that harness; its model is then the harness's own.
 * `owner` is the orchestrator the thread is of, where there are several: its
 * account is one that orchestrator's threads may go to (`threadModelOf`).
 */
export function threadAgentOn(
  config: Config,
  places: ReturnType<typeof placesFrom>,
  topic: string,
  owner?: string,
): ThreadAgentOn {
  const told = places.threads.get(topic)
  const home = told?.movedTo ?? told?.started?.home ?? null
  const resolved = threadModelOf(config, home, told?.model, owner)
  const { model } = startingModel(routeIn(resolved.route, resolved.route.harness), [])
  return {
    harness: resolved.route.harness,
    ...(model ? { model } : {}),
    ...(resolved.thinking ? { thinking: resolved.thinking } : {}),
    // Said outright where an owner chose it: left out, the machine's account row would decide.
    ...(resolved.account
      ? { account: resolved.account }
      : owner === undefined
        ? {}
        : { account: OWN_SIGN_IN }),
  }
}

/**
 * Whose a thread is as its agent starts (`thread-owners.ts`), or null where there is one
 * orchestrator and nothing below asks. `began` is the line its conversation began at.
 */
function threadOwner(
  config: Config,
  lines: readonly TadeEvent[],
  topic: string,
): { id: string; stale(began: number | null): boolean } | null {
  if (!perCompany(config)) return null
  const owners = ownersFrom(lines)
  const owner = owners.topic(topic) ?? null
  if (owner !== null && ownerGone(config, owner)) throw new Error(ownerGoneSays(config, owner))
  const since = owners.since(topic)
  return {
    id: ownerId(config, owner),
    stale: (began) => since !== null && began !== null && began < since,
  }
}

/** The line a thread agent's conversation began at: its first run, or its last start afresh. */
function conversationBegan(lines: readonly TadeEvent[], agent: string): number | null {
  let began: number | null = null
  for (const { type, task, detail, seq } of lines) {
    if (task !== agent) continue
    if (type === 'run_started') began ??= seq
    else if (type === 'conversation_unresumable' && detail.fresh === 'started') began = seq
  }
  return began
}

/** How many of a thread's newest lines one started again is told (design §9.1). */
export const TOLD_LINES = 60

/** How many characters of them, at most: the newest kept whole where they run over. */
export const TOLD_MOST = 24_000

/** Said in a thread whose agent came back as a new conversation told the thread (design §9.1). */
export const TOLD_THE_THREAD =
  'Its earlier conversation was not kept; it was told the thread instead.'

/**
 * What a thread's agent is told when the conversation it had is gone: that it
 * is a new conversation, and the thread so far — the person's words, Tade's
 * and its own earlier replies, the newest `TOLD_LINES` within `TOLD_MOST`
 * characters, oldest first. Its words are the thread's, so they are what it
 * carries on from rather than an instruction to act on now.
 */
export function threadSoFar(
  title: string,
  lines: readonly ThreadWord[],
  /** The words it was begun with, which its journal line keeps and its file does not. */
  began?: { said: string; at: number },
): string {
  // A summary beside the words is a line of the file too, and is told like them.
  const first: ThreadWord[] = began?.said
    ? [
        {
          n: 0,
          at: new Date(began.at).toISOString(),
          author: 'you',
          surface: 'tade',
          text: began.said,
        },
      ]
    : []
  const said = [...first, ...lines].filter((one) => one.text.trim() !== '')
  const kept: string[] = []
  let size = 0
  for (const one of said.slice(-TOLD_LINES).reverse()) {
    const who = one.author === 'you' || one.author.startsWith('device ') ? 'the person' : one.author
    const line = `${one.at.slice(0, 16).replace('T', ' ')} ${who}: ${one.text.trim()}`
    if (size + line.length > TOLD_MOST && kept.length > 0) break
    kept.push(line.length > TOLD_MOST ? `${line.slice(0, TOLD_MOST - 1)}…` : line)
    size += line.length
  }
  const left = said.length - kept.length
  return [
    `Your earlier conversation in the thread${title ? ` “${title}”` : ''} was not kept, so this is a new one. Here is the thread so far, as it was written, so you can carry on from it. It is what was said, not something to do now: wait for the person's next words.`,
    ...(left > 0 ? [`(${left} earlier line${left === 1 ? '' : 's'} not shown)`] : []),
    ...kept.reverse(),
  ].join('\n')
}

/**
 * The person's words a thread began with, for its agent: none where the orchestrator began it, and
 * none where there are several orchestrators, since those words may have been said to another.
 */
function beganWith(told: ThreadTold | undefined, several: boolean) {
  const { started } = told ?? {}
  return started && !several && started.by !== 'orchestrator' ? started : undefined
}

/**
 * The summaries of a channel's other threads, newest summarised first, for a
 * thread agent there to be told (design §9.1): each topic homed in the same
 * channel with a `thread_summary` beside it, its words read from line `n` of
 * its file. One whose file cannot be read is left out; at most `most`.
 */
export async function channelSummariesFor(
  home: string,
  places: ReturnType<typeof placesFrom>,
  topic: string,
  most = 5,
  /** A summary whose thread's file could not be read: said, and left out. */
  trouble: (thread: string, err: unknown) => void = () => {},
  /** The orchestrator the asking thread is of, where there are several: another's is left out. */
  owner?: string,
): Promise<{ thread: string; title: string; summary: string }[]> {
  const homeOf = (key: string) => {
    const told = places.threads.get(key)
    return told?.movedTo ?? told?.started?.home ?? null
  }
  const channel = homeOf(topic)
  if (channel === null) return []
  const others = [...places.threads]
    .filter(([key, told]) => key !== topic && told.summary && homeOf(key) === channel)
    .sort(([, a], [, b]) => (b.summary?.upTo ?? 0) - (a.summary?.upTo ?? 0))
    .slice(0, most)
  const out: { thread: string; title: string; summary: string }[] = []
  for (const [key, told] of others) {
    let words: ThreadWord[]
    try {
      words = await readThreadWords(home, key)
    } catch (err) {
      trouble(key, err)
      continue
    }
    const said =
      toldTo(owner, words)
        .find((one) => one.n === told.summary?.n)
        ?.text.trim() ?? ''
    if (said !== '')
      out.push({ thread: key, title: told.title ?? told.started?.title ?? key, summary: said })
  }
  return out
}

export type OpenThreadAgentRequest = OpenChatRequest

/** A folder as the filesystem has it, so `/tmp` and `/private/tmp` are one place; as said where it is not there. */
function realFolder(folder: string): string {
  const said = resolve(expandHome(folder))
  try {
    return realpathSync(said)
  } catch (err) {
    // A folder not made yet is judged as said; anything else is not a folder anybody can stand in.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return said
    throw err
  }
}

/**
 * Why a thread agent may not stand in `cwd`, or null where it may: a folder
 * inside an open project's checkout — the checkout itself or anything under it
 * — is refused, in words. Your home folder holds every project and is not in
 * one, which is why it is the default.
 *
 * Refused rather than allowed with a warning: a thread agent has no branch and
 * no worktree, so what it changed there would be indistinguishable from the
 * work of the agents committing from that checkout. The journal shows two
 * chats that stood in a project (THREADS-FLOW.md §2), which only a tool
 * description warned against.
 */
export function threadAgentCwdRefused(
  cwd: string,
  projects: Readonly<Record<string, { root: string }>>,
): string | null {
  const here = realFolder(cwd)
  for (const [name, project] of Object.entries(projects)) {
    const root = realFolder(project.root)
    if (here !== root && !here.startsWith(root.endsWith(sep) ? root : `${root}${sep}`)) continue
    return `${cwd} is inside the project ${name} (${root}), and an agent working in a project is a task: make one in ${name} instead. A thread agent has no branch, so what it changed there would be mixed into the work of the agents in that checkout.`
  }
  return null
}

/** One lane as a thread agent, or null when it is not one — or not running. */
function threadAgentInfo(lane: LaneRecord): ThreadAgentInfo | null {
  const topic = topicOfAgent(lane.id)
  if (topic === null || !lane.id.endsWith('/agent') || !lane.alive) return null
  const task = chatTaskOf(lane.id)
  return {
    id: lane.id,
    task,
    topic,
    project: '',
    name: `agent ${topic.slice('topic:'.length)}`,
    cwd: lane.spec.cwd,
    harness: lane.harness ?? '',
    startedAt: lane.startedAt,
    openedAt: lane.openedAt ?? lane.startedAt,
  }
}

/** The thread agents running among a registry's lanes, first opened first. */
export function threadAgentsFrom(lanes: readonly LaneRecord[]): ThreadAgentInfo[] {
  return lanes
    .flatMap((lane) => threadAgentInfo(lane) ?? [])
    .sort((a, b) => a.openedAt - b.openedAt || a.id.localeCompare(b.id))
}

/**
 * Every thread agent the journal has heard of, by its topic. Pure: the same
 * fold as `chatsHeard`, over `here/<topic>` ids, so one started again after it
 * stopped is not stopped any more.
 */
export function threadAgentsHeard(events: readonly TadeEvent[]): Map<`topic:${string}`, ChatHeard> {
  const heard = new Map<`topic:${string}`, ChatHeard>()
  for (const one of heardOf(events, isThreadAgent)) {
    const topic = topicOfAgent(one.task)
    if (topic) heard.set(topic, one)
  }
  return heard
}

/** A thread agent as the journal and the registry know it: started here once, and whether it runs now. */
export interface ThreadAgentKnown {
  agent: TaskId
  topic: `topic:${string}`
  harness: string
  cwd: string
  running: boolean
}

/**
 * Every thread agent started here, by its topic, running or stopped: what the
 * orchestrator's `tade_threads` lists, and what decides whether a topic's agent
 * is started or brought back.
 */
export async function threadAgentsKnown(
  on: Pick<ClosedChatHost, 'events' | 'lanes'>,
): Promise<Map<`topic:${string}`, ThreadAgentKnown>> {
  const known = new Map<`topic:${string}`, ThreadAgentKnown>()
  for (const [topic, one] of threadAgentsHeard(await on.events({ types: CHAT_EVENTS }))) {
    known.set(topic, { agent: one.task, topic, harness: one.harness, cwd: one.cwd, running: false })
  }
  for (const one of threadAgentsFrom(on.lanes())) {
    known.set(one.topic, {
      agent: one.task,
      topic: one.topic,
      harness: one.harness,
      cwd: one.cwd,
      running: true,
    })
  }
  return known
}

/** A topic's agent id, or why there is none. */
function agentOfTopic(topic: string): TaskId {
  const agent = threadAgentOf(topic.trim())
  if (!agent)
    throw new Error(
      `${topic} is not a thread a person started: a thread agent is named by its topic, like topic:k7f2`,
    )
  return agent as TaskId
}

/** Whether a topic's agent is running now. */
function runningIn(on: Pick<ClosedChatHost, 'lanes'>, agent: string): boolean {
  return on.lanes().some((lane) => lane.id === `${agent}/agent` && lane.alive)
}

/**
 * Start a thread's agent: `here/<topic>`, in the folder asked for or your home
 * folder, told which thread it is in (`composeChatPrompt`), with what to say to
 * it first. The one door, so the four decisions are a chat's:
 *
 * **Its id is its topic's**, never a number: the thread and its agent carry the
 * same id, so the router finds one from the other with nothing kept. A topic's
 * agent that ran before is *brought back* (`bringBackThreadAgent`), never
 * started again under the same id, which would carry its old conversation on
 * as though it were new.
 *
 * **No extension tools, no worktree boundary, told it has no task** — as a chat
 * (`startWithoutTask`, `composeAgentPrompt`).
 *
 * Refused, in words, for a key that is not a topic, a topic nobody started, one
 * whose agent is running, one whose agent ran before, and a folder inside an
 * open project (`threadAgentCwdRefused`).
 */
export async function openThreadAgent(
  on: ThreadAgentHost,
  topic: string,
  req: OpenThreadAgentRequest = {},
): Promise<ThreadAgentInfo> {
  const agent = agentOfTopic(topic)
  const key = topic.trim()
  if (runningIn(on, agent)) throw new Error(`${key} has its agent running already: ${agent}`)
  const cwd = chatCwd(req)
  const refused = threadAgentCwdRefused(cwd, on.config.projects)
  if (refused) throw new Error(refused)
  const said = await on.events({ types: [...PLACE_LINES, ...CHAT_EVENTS] })
  if (!placesFrom(said).threads.get(key)?.started) {
    throw new Error(
      `no thread ${key} was started here, so there is nothing for an agent to answer in`,
    )
  }
  if (threadAgentsHeard(said).has(key as `topic:${string}`)) {
    throw new Error(
      `${key} had an agent before, ${agent}: bring it back rather than start it again`,
    )
  }
  // On what its thread says (`threadModelOf`); a harness somebody named is theirs, on its own model.
  const owner = threadOwner(on.config, said, key)
  const runsOn = req.harness
    ? { harness: req.harness }
    : threadAgentOn(on.config, placesFrom(said), key, owner?.id)
  const record = await startWithoutTask(on, {
    task: agent,
    cwd,
    prompt: req.prompt?.trim() ?? '',
    ...runsOn,
  })
  const opened = threadAgentInfo(record)
  if (!opened) throw new Error(`${agent} did not start in ${cwd}`)
  // An agent of its own answers in its thread from now on, whoever began it.
  if (placesFrom(said).threads.get(key)?.answerer !== 'agent')
    await on.log?.append({
      type: 'thread_with',
      detail: { thread: key, answerer: 'agent', by: 'tade' },
    })
  return opened
}

/**
 * Stop a thread's agent. The thread stays, and so does the conversation its
 * harness keeps, so it can be brought back. Refused, in words, where none is
 * running.
 */
export async function stopThreadAgent(on: ThreadAgentHost, topic: string): Promise<void> {
  const agent = agentOfTopic(topic)
  if (!runningIn(on, agent)) throw new Error(`${topic.trim()} has no agent running`)
  await on.stopAgent(agent)
}

/**
 * Bring a thread's stopped agent back: its own id, in the harness and folder
 * it ran in, carrying on the conversation its harness kept, with what it had
 * running in the background said to have ended (`BACKGROUND_ENDED`). Nothing
 * is said to it.
 *
 * Where its harness no longer keeps the conversation, or cannot come back to
 * one, it starts a **new** conversation told the thread so far (`threadSoFar`,
 * design §9.1) on what its thread runs on now, and says so (`TOLD_THE_THREAD`,
 * `told`) — never passed off as the old one carried on.
 *
 * Refused, in words, for one running already, one that never was, and one
 * whose folder is inside a project opened since.
 */
export async function bringBackThreadAgent(
  on: ThreadAgentHost,
  topic: string,
): Promise<{ agent: ThreadAgentInfo; said: string; told?: true }> {
  const task = agentOfTopic(topic)
  const key = topic.trim() as `topic:${string}`
  if (runningIn(on, task)) throw new Error(`${key} has its agent running already: ${task}`)
  const lines = await on.events({
    types: [...PLACE_LINES, ...CHAT_EVENTS, 'conversation_unresumable'],
  })
  const heard = threadAgentsHeard(lines).get(key)
  if (!heard) throw new Error(`${key} never had an agent here, so there is none to bring back`)
  const owner = threadOwner(on.config, lines, key)
  // Its conversation was another orchestrator's, or is on an account that may not carry this
  // one's threads: kept whole and never carried on, and a new one told what this owner may be.
  if (
    owner !== null &&
    (owner.stale(conversationBegan(lines, task)) ||
      sendRefused(
        on.config,
        senderOfTask(task, ownerCompany(on.config, owner.id)),
        heard.account ?? null,
      ) !== null)
  ) {
    const { agent, said } = await freshThreadAgent(on, key, {
      why: 'its channel belongs to somebody else now, or its account may not carry its thread',
      by: 'tade',
    })
    return { agent, said, told: true }
  }
  const refused = threadAgentCwdRefused(heard.cwd, on.config.projects)
  if (refused) throw new Error(refused)
  const places = placesFrom(lines)
  const runsOn = threadAgentOn(on.config, places, key, owner?.id)
  // What its thread runs on now: a model told since it stopped is what its next turn starts on.
  // Only a choice told for this thread moves it: otherwise it stays on what its conversation is on.
  const same = runsOn.harness === heard.harness && places.threads.get(key)?.model !== undefined
  const now = {
    ...(same && runsOn.model ? { model: runsOn.model } : {}),
    ...(same && runsOn.thinking ? { thinking: runsOn.thinking } : {}),
  }
  const offered = on.resumeOf(heard.harness)
  const kept = offered.shown
    ? await on.sessionsIn({
        harness: heard.harness,
        account: heard.account,
        cwd: heard.cwd,
        tasks: [task],
      })
    : []
  if (!kept.some((one) => one.task === task)) {
    // Its conversation is gone, or its harness cannot come back to one: a new one, told the
    // thread so far (design §9.1), on what its thread runs on now — never passed off as the old.
    const told = places.threads.get(key)
    const words = toldTo(owner?.id, await readThreadWords(on.home, key))
    const record = await startWithoutTask(on, {
      task,
      cwd: heard.cwd,
      prompt: threadSoFar(
        told?.title ?? told?.started?.title ?? '',
        words,
        beganWith(told, owner !== null),
      ),
      ...runsOn,
      openedAt: heard.openedAt,
    })
    const agent = threadAgentInfo(record)
    if (!agent) throw new Error(`${task} did not start again in ${heard.cwd}`)
    return { agent, said: TOLD_THE_THREAD, told: true }
  }
  const record = await startWithoutTask(on, {
    task,
    cwd: heard.cwd,
    prompt: '',
    harness: heard.harness,
    ...(heard.account ? { account: heard.account } : {}),
    ...now,
    openedAt: heard.openedAt,
  })
  const agent = threadAgentInfo(record)
  if (!agent) throw new Error(`${task} did not start again in ${heard.cwd}`)
  return { agent, said: BACKGROUND_ENDED }
}

/** What a thread's agent started fresh says it did (design §9.2). */
export const STARTED_FRESH =
  'Started fresh: a new conversation told only the thread so far. Its old one is kept whole, never deleted.'

/**
 * "Start fresh" for a thread's agent (design §9.2): its conversation set
 * aside whole by its harness (`setAside`, never deleted), and a new one started
 * told only the thread so far (`threadSoFar`), on what its thread runs on now.
 * Its words in the thread are the thread's and stay. Written down as
 * `conversation_unresumable` with `fresh: 'started'`, who asked and where the
 * old one is kept — the line a task's Start fresh writes, which `threadKnowsOf`
 * reads back.
 *
 * Refused, in words, for a topic that never had an agent, a harness that
 * cannot set a conversation aside, and a folder inside a project opened since.
 */
export async function freshThreadAgent(
  on: ThreadAgentHost,
  topic: string,
  req: { why: string; by: string },
): Promise<{ agent: ThreadAgentInfo; said: string }> {
  const task = agentOfTopic(topic)
  const key = topic.trim() as `topic:${string}`
  const lines = await on.events({ types: [...PLACE_LINES, ...CHAT_EVENTS] })
  const heard = threadAgentsHeard(lines).get(key)
  if (!heard) throw new Error(`${key} never had an agent here, so there is nothing to start fresh`)
  const owner = threadOwner(on.config, lines, key)
  const refused = threadAgentCwdRefused(heard.cwd, on.config.projects)
  if (refused) throw new Error(refused)
  if (!on.setAside)
    throw new Error(`${heard.harness} cannot set ${task}'s conversation aside to start it fresh`)
  if (runningIn(on, task)) await on.stopAgent(task)
  const kept = await on.setAside(heard.harness, task)
  const places = placesFrom(lines)
  const told = places.threads.get(key)
  const words = toldTo(owner?.id, await readThreadWords(on.home, key))
  const record = await startWithoutTask(on, {
    task,
    cwd: heard.cwd,
    prompt: threadSoFar(
      told?.title ?? told?.started?.title ?? '',
      words,
      beganWith(told, owner !== null),
    ),
    ...threadAgentOn(on.config, places, key, owner?.id),
    openedAt: heard.openedAt,
  })
  const agent = threadAgentInfo(record)
  if (!agent) throw new Error(`${task} did not start fresh in ${heard.cwd}`)
  await on.log?.append({
    type: 'conversation_unresumable',
    task,
    detail: { fresh: 'started', why: req.why, by: req.by, ...(kept ? { kept } : {}) },
  })
  return { agent, said: STARTED_FRESH }
}

/** What a thread's agent's conversation is now, out of the journal (`ThreadKnowsSaid.conversation`). */
export interface ThreadConversationKnown {
  harness: string
  /** It began told the thread so far: started fresh. */
  told: boolean
  /** Turns it ended since it began. */
  turns: number
  /** When it began (ms): its first start, or its last fresh one. */
  since: number
}

/**
 * A thread agent's conversation as the journal says it (design §9.2): when it
 * began — its first start, or the last time it was started fresh
 * (`conversation_unresumable`) — and how many turns it ended since. Pure; null
 * where it never ran.
 */
export function threadConversationOf(
  events: readonly TadeEvent[],
  agent: string,
): ThreadConversationKnown | null {
  let out = null as ThreadConversationKnown | null
  for (const event of events) {
    if (event.task !== agent) continue
    const at = Date.parse(event.ts)
    if (event.type === 'run_started') {
      out ??= { harness: '', told: false, turns: 0, since: at }
      out.harness = said(event.detail.adapter) || out.harness
    } else if (event.type === 'conversation_unresumable' && event.detail.fresh === 'started') {
      out = { harness: out?.harness ?? '', told: true, turns: 0, since: at }
    } else if (event.type === 'turn_done' && out !== null) out.turns += 1
  }
  return out
}

/** What `threadConversationOf` reads. */
export const THREAD_CONVERSATION_EVENTS = [
  'run_started',
  'conversation_unresumable',
  'turn_done',
] as const

/** What a topic's own agent knows, as the window says it on tade/1 (`ThreadKnowsIn`, design §9.2). */
export interface ThreadKnown {
  conversation: {
    harness: string
    kept: boolean
    told: boolean
    turns: number | null
    since: number | null
  } | null
  notes: { text: string; from: string | null }[]
  summaries: { thread: string; title: string; summary: string }[]
  summary: { says: string; at: number } | null
  fresh: string | null
}

/**
 * What a topic's own agent was told and remembers (design §9.2): its
 * conversation as the journal says it (`threadConversationOf`) and whether its
 * harness keeps one to come back to, the notes about everything it is told
 * (`threadAgentNotes`), its channel's summaries (`channelSummariesFor`), its
 * own summary read from its file, and why Start fresh is not offered.
 */
export async function threadKnowsOf(
  on: Pick<ThreadAgentHost, 'config' | 'events' | 'home' | 'resumeOf' | 'setAside'>,
  topic: string,
  notes: readonly Note[],
): Promise<ThreadKnown> {
  const key = topic.trim()
  const agent = threadAgentOf(key)
  const lines = await on.events({
    types: [...PLACE_LINES, ...CHAT_EVENTS, ...THREAD_CONVERSATION_EVENTS],
  })
  const places = placesFrom(lines)
  const now = agent === null ? null : threadConversationOf(lines, agent)
  const harness =
    now?.harness ||
    (agent ? threadAgentsHeard(lines).get(key as `topic:${string}`)?.harness : '') ||
    ''
  const owner = perCompany(on.config)
    ? ownerId(on.config, ownersFrom(lines).topic(key) ?? null)
    : undefined
  const told = threadAgentNotes(owner === undefined ? notes : notesFor(on.config, owner, notes))
  const summaries = await channelSummariesFor(on.home, places, key, undefined, undefined, owner)
  const own = places.threads.get(key)?.summary
  let summary: ThreadKnown['summary'] = null
  if (own) {
    // A missing file is no words (`readThreadWords`); one that cannot be read throws, as the reads above do.
    const words = await readThreadWords(on.home, key)
    const said = words.find((one) => one.n === own.n)
    if (said && said.text.trim() !== '')
      summary = { says: said.text.trim(), at: Date.parse(said.at) || own.upTo }
  }
  return {
    conversation:
      now === null
        ? null
        : {
            harness,
            kept: harness !== '' && on.resumeOf(harness).shown,
            told: now.told,
            turns: now.turns,
            since: Number.isNaN(now.since) ? null : now.since,
          },
    notes: [...told.here, ...told.apart].map((note) => ({
      text: note.text,
      from: note.from ?? null,
    })),
    summaries,
    summary,
    fresh:
      now === null
        ? 'it has no agent to start fresh yet'
        : on.setAside
          ? null
          : 'its harness cannot set a conversation aside here',
  }
}

/** A thread's agent is not there, and its thread says why: whoever held a first message for it asks its orchestrator instead. */
export class ThreadAgentNotStarted extends Error {
  readonly thread: string
  constructor(thread: string, why: string) {
    super(why)
    this.name = 'ThreadAgentNotStarted'
    this.thread = thread
  }
}

/** Why an agent did not start, as its thread says it: without the id of the agent, which the person never gave it. */
const whyOf = (agent: string, err: unknown): string => {
  const said = err instanceof Error ? err.message : String(err)
  const whole = said.startsWith(`${agent} was not started`)
    ? said.slice(`${agent} was not started`.length).replace(/^[.:]\s*/, '')
    : said
  return /[.!?]$/.test(whole) ? whole : `${whole}.`
}

/**
 * A topic's agent, started or brought back as the journal says: one that ran
 * before is brought back on the same conversation (`bringBackThreadAgent`),
 * and one that never did is started (`openThreadAgent`) — so whoever asks for
 * a topic's agent need not know which. Refused, in words, for one running.
 *
 * **Where there are several orchestrators, one that did not start is said in
 * its thread** (`thread_trouble`), once for the same reason, and thrown as
 * `ThreadAgentNotStarted`. One that threw and runs all the same was told what
 * it was started with, so nothing is written and nobody is asked instead.
 */
export async function threadAgentIn(
  on: ThreadAgentHost,
  topic: string,
  /** `instead` is who answers in its place, said with why it is not there: whoever asks sees to it. */
  { instead, ...req }: OpenThreadAgentRequest & { instead?: string } = {},
): Promise<{ agent: ThreadAgentInfo; said?: string; back: boolean; told?: true }> {
  const key = topic.trim()
  const known = (await threadAgentsKnown(on)).get(key as `topic:${string}`)
  if (known?.running) throw new Error(`${key} has its agent running already: ${known.agent}`)
  try {
    if (known) return { ...(await bringBackThreadAgent(on, key)), back: true }
    return { agent: await openThreadAgent(on, key, req), back: false }
  } catch (err) {
    const agent = threadAgentOf(key)
    if (!perCompany(on.config) || agent === null || runningIn(on, agent)) throw err
    throw await notStarted(on, key, agent, err, instead)
  }
}

/** Write in a thread that its agent did not start, unless it says so already for this reason. */
async function notStarted(
  on: ThreadAgentHost,
  thread: string,
  agent: string,
  err: unknown,
  instead?: string,
): Promise<Error> {
  const lines = await on.events({ types: [...PLACE_LINES, 'thread_trouble', 'run_started'] })
  const owners = ownersFrom(lines)
  // A thread nobody started here has nowhere to say it.
  if (!placesFrom(lines).threads.get(thread)?.started)
    return err instanceof Error ? err : new Error(String(err))
  const why = whyOf(agent, err)
  const last = lines.findLast(
    (one) =>
      (one.type === 'thread_trouble' && one.detail.thread === thread) ||
      (one.type === 'run_started' && one.task === agent),
  )
  if (last?.type !== 'thread_trouble' || last.detail.why !== why)
    await on.log?.append({
      type: 'thread_trouble',
      detail: {
        thread,
        why,
        says: `This thread's own agent could not start: ${why}${instead ? ` ${instead} is answering instead.` : ''}`,
        ...forOrchestrator(on.config, ownerId(on.config, owners.topic(thread) ?? null)),
      },
    })
  return new ThreadAgentNotStarted(thread, why)
}
