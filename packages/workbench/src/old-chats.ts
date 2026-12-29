import { createReadStream } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import {
  chatNumberOf,
  type EventFilter,
  fenceFor,
  harnessNow,
  type OldChatThread,
  OUTSIDE_IS_MATERIAL,
  type TadeEvent,
  type TaskId,
} from '@tade/core'
import { scrub } from '@tade/telemetry'
import {
  BACKGROUND_ENDED,
  type ChatInfo,
  chatsFrom,
  type ThreadAgentHost,
  threadAgentCwdRefused,
} from './chats.ts'
import { ifMissing } from './machine-file.ts'

// The chats from before threads (`chats/<n>`), drawn as threads in
// `#tade-here` under Older (THREADS-FLOW.md §4.8, row A.7).
//
// **A fold, not a migration.** Nothing is copied and the journal is never
// edited: each chat is read out of the lines the journal already keeps of it —
// when it ran, where, in what — and its title out of the first thing said in
// it: its launch line (the opening a chat was started with), else Claude Code's
// prompt history (the first thing typed in it), else its transcript where one
// survives. Measured on 27 Dec: 23 of the 33 are titled so; the other ten left
// their first line nowhere (pi's sessions and some prompt histories are gone),
// and are named by their number.
//
// **Bringing one back starts it under its old id**, bound to `task:chats/<n>`.
// Every chat before 19 Dec ran in a harness Tade no longer has (Claude Code,
// pi), whose conversations Pi Durable cannot come back to — measured on 27 Dec:
// 33 chats, none with a Pi Durable store, five with a Claude Code transcript
// still on disk. So a chat whose conversation the harness still keeps is
// brought back on it, as a closed chat always was (`BACKGROUND_ENDED`); every
// other one starts a **new** conversation and says so, in the thread and to the
// agent, with a bounded excerpt of its old transcript where one survives — read
// as material, never as instruction, and with anything credential-shaped taken
// out. Never presented as the old conversation carried on.

/** What the journal says of chats: when each ran, in what, and where — and what it was launched with. */
export const OLD_CHAT_EVENTS = [
  'run_started',
  'lane_opened',
  'lane_closed',
  'lane_exited',
  'run_exited',
] as const

/** A chat from before threads, as the journal and what survives of its conversation remember it. */
export interface OldChat extends OldChatThread {
  harness: string
  account: string | null
  cwd: string
  /** The words it was opened with, where its launch line carried them. */
  opening: string | null
  /** Its Claude Code transcript, where the journal names one and it is still on disk. */
  transcript: string | null
}

/** A chat as the journal alone says it, before anything on disk is asked. */
export interface OldChatHeard extends Omit<OldChat, 'transcript'> {
  /** Where its Claude Code transcript would be: the session id and the folder it kept them in. */
  session: { id: string; look: string } | null
}

/** A Claude Code session id: a UUID. */
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** How much of a title's first line is kept: the fold cuts it again to a row. */
const TITLE_MOST = 200

/** The first line of some words that says anything, cut to a title's worth; empty for none. */
export function firstLineOf(words: string): string {
  const line =
    words
      .split('\n')
      .map((one) => one.trim())
      .find(Boolean) ?? ''
  return line.length > TITLE_MOST ? `${line.slice(0, TITLE_MOST - 1)}…` : line
}

/** A text field of an event's detail, or empty. */
function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * What an old launch line says of its chat: the words it was opened with and
 * where its Claude Code transcript is. Claude Code's took the opening after its
 * `--append-system-prompt-file`, pi's after its `--append-system-prompt`, and
 * Claude Code's carried its session id with the folder it kept sessions in
 * right after it. Null fields for a line that says neither — never a guess.
 */
export function launchSaid(args: readonly unknown[]): {
  opening: string | null
  session: { id: string; look: string } | null
} {
  const words = args.map(text)
  let opening: string | null = null
  for (const flag of ['--append-system-prompt-file', '--append-system-prompt']) {
    const at = words.indexOf(flag)
    const said = at < 0 ? '' : (words[at + 2] ?? '')
    if (said.trim() !== '') {
      opening = said
      break
    }
  }
  const at = words.findIndex((one) => SESSION.test(one))
  const look = at < 0 ? '' : (words[at + 1] ?? '')
  return {
    opening,
    session: at >= 0 && look.startsWith('/') ? { id: words[at] as string, look } : null,
  }
}

/**
 * Every chat from before threads the journal has heard of, oldest first. Pure:
 * a fold over `OLD_CHAT_EVENTS` lines, any others passed over, so a chat
 * started again is not stopped any more and its first opening is its title.
 */
export function oldChatsFrom(events: Iterable<TadeEvent>): OldChatHeard[] {
  const heard = new Map<string, OldChatHeard>()
  for (const event of events) {
    const task = event.task ?? ''
    if (task.split('/').length !== 2 || chatNumberOf(task) === null) continue
    if (!(OLD_CHAT_EVENTS as readonly string[]).includes(event.type)) continue
    const at = Date.parse(event.ts)
    if (Number.isNaN(at)) continue
    const one = heard.get(task) ?? {
      task,
      title: '',
      first: at,
      last: at,
      harness: '',
      account: null,
      cwd: '',
      opening: null,
      session: null,
    }
    heard.set(task, one)
    one.last = Math.max(one.last, at)
    if (event.type === 'run_started') {
      one.harness = text(event.detail.adapter) || one.harness
      one.account = text(event.detail.account) || null
      one.cwd = text(event.detail.cwd) || one.cwd
    } else if (event.type === 'lane_opened' && event.lane === `${task}/agent`) {
      one.cwd = text(event.detail.cwd) || one.cwd
      const said = launchSaid(Array.isArray(event.detail.args) ? event.detail.args : [])
      // The first opening is what it was about; a later one is it being reopened.
      if (one.opening === null && said.opening !== null) one.opening = said.opening
      if (said.session) one.session = said.session
    }
  }
  for (const one of heard.values()) one.title = one.opening ? firstLineOf(one.opening) : ''
  return [...heard.values()].sort((a, b) => a.first - b.first || a.task.localeCompare(b.task))
}

/** Where Claude Code filed a folder's conversations: the resolved path, every other character a dash. */
async function claudeFolderFor(cwd: string, look: string): Promise<string> {
  // A folder that is gone is filed as it was said, which is how Claude Code named it then.
  const real = await realpath(cwd).catch(ifMissing(cwd))
  return join(look, 'projects', real.replace(/[^a-zA-Z0-9]/g, '-'))
}

/** How much of a transcript is read for its first line, or for an excerpt: never the whole file. */
export const TRANSCRIPT_READ_MOST = 256 * 1024

/**
 * At most `most` bytes of a file from its start, or its end; null where there
 * is no file there. Anything else that stops it being read is thrown: a file
 * that could not be read is not one that is not there.
 */
async function readSome(file: string, most: number, from: 'start' | 'end'): Promise<string | null> {
  const handle = await open(file, 'r').catch(ifMissing(null))
  if (handle === null) return null
  try {
    const size = (await handle.stat()).size
    const length = Math.min(size, most)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, from === 'start' ? 0 : size - length)
    return buffer.toString('utf8')
  } finally {
    await handle.close()
  }
}

/** One JSON line as an object, or null for a line that is not one: a parser of an outside format never throws. */
function jsonLine(line: string): Record<string, unknown> | null {
  if (!line.trim().startsWith('{')) return null
  const parsed: unknown = (() => {
    try {
      return JSON.parse(line)
    } catch (problem) {
      // A line cut where a read began or a write stopped, and nothing else, is not one.
      if (problem instanceof SyntaxError) return null
      throw problem
    }
  })()
  return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null
}

/** One turn of a Claude Code transcript as plain words: who said it and what. Null for anything else. */
export function transcriptTurn(line: string): { who: 'person' | 'agent'; words: string } | null {
  const entry = jsonLine(line)
  if (entry === null) return null
  const { type, message } = entry as { type?: unknown; message?: { content?: unknown } }
  if (type !== 'user' && type !== 'assistant') return null
  const content = message?.content
  const words =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content
            .map((part: { type?: unknown; text?: unknown }) =>
              part?.type === 'text' && typeof part.text === 'string' ? part.text : '',
            )
            .filter(Boolean)
            .join('\n')
        : ''
  // Tade's own words to it, its tool results and empty turns are not what was talked about.
  if (words.trim() === '' || words.startsWith('[Tade] ')) return null
  return { who: type === 'user' ? 'person' : 'agent', words: words.trim() }
}

/** How many person/agent turns a whole transcript kept, streamed a line at a time. */
async function messagesIn(file: string): Promise<number> {
  const lines = createInterface({
    input: createReadStream(file, 'utf8'),
    crlfDelay: Number.POSITIVE_INFINITY,
  })
  let messages = 0
  try {
    for await (const line of lines) if (transcriptTurn(line) !== null) messages++
  } finally {
    lines.close()
  }
  return messages
}

/** The first thing the person said in a transcript, from its first `TRANSCRIPT_READ_MOST` bytes. */
async function firstSaidIn(file: string): Promise<string> {
  const head = await readSome(file, TRANSCRIPT_READ_MOST, 'start')
  for (const line of (head ?? '').split('\n')) {
    const turn = transcriptTurn(line)
    if (turn?.who === 'person') return firstLineOf(turn.words)
  }
  return ''
}

/**
 * The first thing typed in each Claude Code session, out of the prompt history
 * it keeps beside its sessions (`<look>/history.jsonl`): an entry per prompt,
 * oldest first, with its session id. A slash command (`/model`) is not what a
 * chat was about, so the first prompt that is not one is kept. Read once per
 * folder and at most `HISTORY_READ_MOST` bytes of it from its start, where the
 * old chats are; none where it cannot be read.
 */
export async function firstPromptsIn(look: string): Promise<Map<string, string>> {
  const firsts = new Map<string, string>()
  const head = await readSome(join(look, 'history.jsonl'), HISTORY_READ_MOST, 'start')
  for (const line of (head ?? '').split('\n')) {
    const entry = jsonLine(line)
    if (entry === null) continue
    const said = typeof entry.display === 'string' ? entry.display.trim() : ''
    const session = typeof entry.sessionId === 'string' ? entry.sessionId : ''
    if (said === '' || said.startsWith('/') || session === '' || firsts.has(session)) continue
    firsts.set(session, firstLineOf(said))
  }
  return firsts
}

/** How much of a prompt history is read: about 4.5 MB on this machine on 27 Dec, all of it chats' era. */
export const HISTORY_READ_MOST = 16 * 1024 * 1024

/** What reading the chats needs: the journal, a page at a time, and one task's lines. */
export interface OldChatsHost {
  eventPages(filter: EventFilter, size?: number): AsyncIterable<TadeEvent[]>
  events(filter: EventFilter): Promise<TadeEvent[]>
}

/**
 * Every chat from before threads, titled. Which chats there were is read off
 * `run_started` a page at a time — every chat ran once — and then each chat's
 * own lines by its task, which the index answers without reading anybody
 * else's: the launch lines carry the opening, and they are most of the
 * journal's bytes of these types (26 MB of 34 on 27 Dec). Each named transcript
 * is looked for on disk and its person/agent turns counted, and a chat with no
 * opening in its launch line is titled from the first thing typed in it
 * (`firstPromptsIn`), else its transcript's first line. Where no transcript
 * survives its message count is absent, never nought. `between` runs after each
 * page and each chat, for a caller on a thread that must stay free.
 */
export async function oldChats(
  on: OldChatsHost,
  opts: { between?: () => Promise<void> } = {},
): Promise<OldChat[]> {
  const tasks = new Set<string>()
  for await (const page of on.eventPages({ types: ['run_started'] })) {
    for (const event of page)
      if (event.task && chatNumberOf(event.task) !== null && event.task.split('/').length === 2)
        tasks.add(event.task)
    await opts.between?.()
  }
  const kept: TadeEvent[] = []
  for (const task of tasks) {
    kept.push(...(await on.events({ task, types: OLD_CHAT_EVENTS })))
    await opts.between?.()
  }
  const heard = oldChatsFrom(kept)
  // Each folder's prompt history once, however many chats kept their sessions there.
  const histories = new Map<string, Promise<Map<string, string>>>()
  const historyOf = (look: string) => {
    const was = histories.get(look)
    if (was) return was
    const reading = firstPromptsIn(look)
    histories.set(look, reading)
    return reading
  }
  return Promise.all(
    heard.map(async ({ session, ...one }): Promise<OldChat> => {
      const transcript = session ? await transcriptOf(session, one.cwd) : null
      // Its opening, else the first thing typed in it, else its transcript's first line.
      const title =
        one.title ||
        (session ? ((await historyOf(session.look)).get(session.id) ?? '') : '') ||
        (transcript ? await firstSaidIn(transcript) : '')
      const messages = transcript === null ? null : await messagesIn(transcript)
      return { ...one, title, transcript, ...(messages === null ? {} : { messages }) }
    }),
  )
}

/** A chat's Claude Code transcript, where the folder it was kept in still has it. */
async function transcriptOf(
  session: { id: string; look: string },
  cwd: string,
): Promise<string | null> {
  if (!cwd) return null
  const file = join(await claudeFolderFor(cwd, session.look), `${session.id}.jsonl`)
  const handle = await open(file, 'r').catch(ifMissing(null))
  if (handle === null) return null
  await handle.close()
  return file
}

/** How much of an old conversation a new one is told: its newest turns, whole, up to this. */
export const EXCERPT_MOST = 12_000

/**
 * The newest turns of a transcript, oldest first, as plain words: at most
 * `EXCERPT_MOST` characters, read from its last `TRANSCRIPT_READ_MOST` bytes —
 * a turn cut at the front of what was read is dropped rather than half-told —
 * with anything credential-shaped and the home folder taken out (`scrub`).
 * Empty where nothing in it was said.
 */
export async function transcriptExcerpt(file: string, home = homedir()): Promise<string> {
  const tail = await readSome(file, TRANSCRIPT_READ_MOST, 'end')
  if (tail === null) return ''
  const lines = tail.split('\n')
  // The first line read may be the end of one cut in half: never a turn.
  const turns = lines
    .slice(1)
    .map(transcriptTurn)
    .filter((one) => one !== null)
  const out: string[] = []
  let used = 0
  for (let at = turns.length - 1; at >= 0; at--) {
    const turn = turns[at] as { who: 'person' | 'agent'; words: string }
    const said = `${turn.who === 'person' ? 'The person' : 'You'}: ${scrub(turn.words, home)}`
    if (used + said.length > EXCERPT_MOST) break
    out.unshift(said)
    used += said.length + 2
  }
  return out.join('\n\n')
}

/**
 * What a chat brought back as a new conversation is told first: that it is
 * new, why its old one could not come back, and — where its transcript
 * survives — the newest of what was said in it, fenced, under
 * `OUTSIDE_IS_MATERIAL`.
 */
export function newConversationOpening(chat: {
  task: string
  harness: string
  title: string
  excerpt: string
}): string {
  const was = chat.title ? ` It was about: “${chat.title}”.` : ''
  const why =
    chat.harness && harnessNow(chat.harness) !== chat.harness
      ? `It ran in ${chat.harness}, which Tade no longer runs, so its conversation cannot be carried on.`
      : 'Its conversation is not kept any more, so it cannot be carried on.'
  const lines = [
    `You are ${chat.task}, a chat from before Tade had threads, brought back in its thread. This is a new conversation, not the old one carried on.${was} ${why}`,
  ]
  if (chat.excerpt) {
    const fence = fenceFor(chat.excerpt)
    lines.push(
      'The newest of what was said in the old one, from its transcript:',
      OUTSIDE_IS_MATERIAL,
      `${fence}\n${chat.excerpt}\n${fence}`,
      'Say in a line or two what that conversation was about, then wait for the person: they will tell you what they want now.',
    )
  } else {
    lines.push(
      'Nothing of what was said in it survives. Wait for the person to tell you what they want.',
    )
  }
  return lines.join('\n\n')
}

/** What was said of a chat brought back: in the thread, and to whoever asked. */
export interface OldChatBack {
  chat: ChatInfo
  /** Whether it carries on its old conversation, or starts a new one. */
  resumed: boolean
  /** Said in its thread, in words a person reads. */
  said: string
}

/**
 * Bring a chat from before threads back, in its thread, under its old id —
 * `chats/<n>`, bound to `task:chats/<n>`, never a new topic. Where its harness
 * still keeps its conversation it carries on, in its own folder; otherwise it
 * starts a new conversation in its own folder — your home folder where that is
 * inside a project opened since (a thread agent never stands in one) — told
 * the newest of its old transcript where that survives (`transcriptExcerpt`).
 * What was done is said in words for the thread either way.
 *
 * Refused, in words, for a chat running already and one that never was.
 */
export async function bringBackOldChat(
  on: ThreadAgentHost,
  name: string,
  opts: { home?: string } = {},
): Promise<OldChatBack> {
  const task = name.trim().replace(/^task:/, '')
  if (task.split('/').length !== 2 || chatNumberOf(task) === null)
    throw new Error(`${name} is not a chat from before threads: those are named like chats/5`)
  if (on.lanes().some((lane) => lane.id === `${task}/agent` && lane.alive))
    throw new Error(`${task} is running already`)
  const heard = oldChatsFrom(await on.events({ types: OLD_CHAT_EVENTS })).find(
    (one) => one.task === task,
  )
  if (!heard) throw new Error(`no chat called ${task} was ever opened here`)
  const harness = heard.harness ? harnessNow(heard.harness) : ''
  // Carried on only where the harness it ran in is still the one it would run
  // in now and still keeps its conversation: a gone harness's never is.
  const keeps =
    harness !== '' &&
    harness === heard.harness &&
    on.resumeOf(harness).shown &&
    (
      await on
        .sessionsIn({
          harness,
          account: heard.account,
          cwd: heard.cwd,
          tasks: [task as TaskId],
        })
        // Its harness could not say: not the same as its conversation being gone.
        .catch((problem: unknown) => {
          throw new Error(
            `could not ask ${harness} whether it still keeps ${task}'s conversation: ${problem instanceof Error ? problem.message : String(problem)}`,
          )
        })
    ).some((one) => one.task === task)
  const refused = heard.cwd ? threadAgentCwdRefused(heard.cwd, on.config.projects) : 'none'
  const home = opts.home ?? homedir()
  const cwd = refused === null ? heard.cwd : home
  const moved =
    refused === null || !heard.cwd
      ? ''
      : ` It stood in ${heard.cwd}, which is inside a project now, so it stands in ${home} instead.`
  if (keeps) {
    await on.startAgent({
      task: task as TaskId,
      cwd,
      worktree: '',
      prompt: '',
      extras: {},
      harness,
      ...(heard.account ? { account: heard.account } : {}),
      openedAt: heard.first,
    })
    return {
      chat: backOf(on, task, cwd),
      resumed: true,
      said: `${task} is back on its conversation. ${BACKGROUND_ENDED}${moved}`,
    }
  }
  const session = await transcriptBesides(heard)
  const excerpt = session ? await transcriptExcerpt(session, opts.home ?? homedir()) : ''
  await on.startAgent({
    task: task as TaskId,
    cwd,
    worktree: '',
    prompt: newConversationOpening({ task, harness: heard.harness, title: heard.title, excerpt }),
    // No extension tools and no boundary, as every agent with no task (`chats.ts`).
    extras: {},
    openedAt: heard.first,
  })
  const because =
    heard.harness && harnessNow(heard.harness) !== heard.harness
      ? `it ran in ${heard.harness}, which Tade no longer runs`
      : 'its harness no longer keeps it'
  return {
    chat: backOf(on, task, cwd),
    resumed: false,
    said: `${task} is back as a new conversation: its old one could not be carried on, because ${because}. ${
      excerpt
        ? 'It was told the newest of what was said in the old one, from its transcript.'
        : 'Nothing of what was said in the old one survives.'
    }${moved}`,
  }
}

/** A chat's transcript, where the journal names one that is still on disk. */
function transcriptBesides(heard: OldChatHeard): Promise<string | null> {
  return heard.session ? transcriptOf(heard.session, heard.cwd) : Promise.resolve(null)
}

/** The chat just started, as its lane says; said rather than handed back half-made. */
function backOf(on: Pick<ThreadAgentHost, 'lanes'>, task: string, cwd: string): ChatInfo {
  const chat = chatsFrom(on.lanes()).find((one) => one.task === task)
  if (!chat) throw new Error(`${task} did not start again in ${cwd}`)
  return chat
}
