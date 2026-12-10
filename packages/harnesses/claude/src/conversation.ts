import { appendFile, mkdir, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  type ConversationFormat,
  type ConversationLine,
  derivedHex,
  ifMissing,
} from '@tade/harnesses-core'
import { linesBack } from './form.ts'
import { folderFor } from './sessions.ts'
import { isCopy, sessionIdFor, transcriptFor } from './transcript.ts'

// Claude Code's record of a conversation, read for replicating it
// (`ConversationFormat`, `@tade/harnesses-core`'s `conversation.ts`).
//
// Its format is private, so this is narrow on purpose. An entry of the tree is
// a line with a `uuid`, a `parentUuid` and a type it is known to give one
// (`TREE`); bookkeeping is a line without one, of a type it is known to write
// (`KEPT`) — what a request cost, the request it sent, which mode it was in,
// where it was told to come back to — and stays on the machine that wrote it.
// A line without a uuid of a type it has not been seen to write is kept too,
// so long as nothing in it is of the conversation (`OF_THE_TREE`): each new
// Claude Code adds such a line (2.1.337's `api-request-route`: which provider
// and credential a request went by), and every one of them, unknown, stopped
// every merge until it was named here. Anything else is a shape this does not
// know, and stops the merge.
//
// **Every byte is kept but the ones named.** A line is taken only where
// writing it back out of what it parsed to gives the line exactly — Claude
// Code writes them with `JSON.stringify`, and every one of the 79,006 entries
// of a month's orchestrator record does — so replacing one field keeps every
// other key where it was and every other byte as it was. The fields touched:
// `cwd` (blanked to compare, set to this machine's on the way in), and on a
// copy `uuid`, `parentUuid` and the message's id. The session id needs nothing: it is made from
// the task's name (`sessionIdFor`), so it is the same on every machine.
//
// **A large tool result is kept beside the record**, in the folder named for
// the session (`besideOf`), and an entry names it by an absolute path into the
// config folder of the machine that wrote it — "Full output saved to: …/<id>/
// tool-results/<file>", and `persistedOutputPath` — which the model reads
// when it needs more than the preview. That path is the one other thing
// touched: blanked to `<tade:beside>/tool-results/<file>` to compare, and set
// to this machine's folder on the way in, where the file itself is put after
// it has travelled with the entries (`beside`). A
// path written some other way — `~/`, a folder with a space in it — is left
// as it was, and its file does not travel.
//
// **What Claude Code told the model of the machine it runs on is not said on
// another** (`OF_A_MACHINE`): where it works, its instruction files, its agent
// types. It works out what to say of them from what the conversation says was
// said already, so another machine's list undid this one's, and every change
// of machines sent the whole of CLAUDE.md and every agent type again — 3
// December: 40 changes and more, ten copies of it in one conversation. On the
// way in such an entry keeps its place in the tree and sends nothing
// (`setAside`), with what it was beside it, and is read back as it was
// (`asWritten`): what travels and what is compared are the bytes they always
// were, with a machine on an older Tade too.
//
// **Where `--resume` comes back to** was read out of the 2.1.311 that runs
// here: the last `last-prompt` line's `leafUuid`, unless the record's last
// entry descends from it, and the entry with the newest timestamp only where
// neither says. So a merge ends with a `last-prompt` naming the last copy
// (`pointer`), which is bookkeeping and stays here like the rest; held by a
// test against a record that pins it, and to be checked again when Claude
// Code moves forward.

/** The entries of its tree that Tade knows. */
const TREE = new Set(['user', 'assistant', 'attachment', 'system', 'progress'])

/** Its bookkeeping that Tade knows, each kept by the machine that wrote it. */
const KEPT = new Set([
  'agent-color',
  'agent-name',
  'agent-setting',
  'ai-title',
  'api-request',
  'api-request-blob',
  'api-request-shape',
  'artifact-autoreact-ledger',
  'artifact-comment-monitor',
  'atis-latch',
  'attribution-snapshot',
  'bridge-session',
  'content-replacement',
  'cost-state',
  'custom-title',
  // These four are 2.1.325–2.1.331's: a session's owner, what it was derived
  // from and its data flow, none with a uuid or anything of the tree. Unknown,
  // they kept the orchestrator's conversation apart on every machine.
  'data-flow-incomplete',
  'data-flow-records',
  'derived-from',
  'dev-mods',
  'ended-by-model',
  'file-history-delta',
  'file-history-snapshot',
  'fork-context-ref',
  'frame-link',
  'history-suppression',
  'isolation-latch',
  'last-prompt',
  'memory-mode',
  'mode',
  'permission-mode',
  'pr-link',
  'queue-operation',
  'relocated',
  'session-owner',
  'summary',
  'tag',
  'tools-used',
  'worktree-state',
])

/**
 * The keys that would make a line without a uuid part of the conversation
 * rather than bookkeeping: a place in the tree, words, a tool's answer, or
 * where to come back to. A line of an unnamed type with none of them is kept.
 */
const OF_THE_TREE = ['parentUuid', 'leafUuid', 'message', 'content', 'toolUseResult', 'isSidechain']

type Entry = Record<string, unknown>

/** What a pointer Tade wrote says was last asked: how it is told from Claude Code's own. */
const TAKEN = 'what happened on another machine'

/**
 * The attachments that say what a machine is, and that Claude Code works out
 * again from the ones before: each re-sent in full after another machine's.
 * Nothing anybody said is one: `queued_command` is words, and stays.
 */
const OF_A_MACHINE = new Set(['agent_listing_delta', 'environment', 'instructions'])

/** What such an entry of another machine's is here: a type Claude Code has no words for. */
const SET_ASIDE = 'tade-other-machine'

/** What a path into a record's side folder is written as in a canonical line. */
const BESIDE = '<tade:beside>'

/**
 * A large tool result's path as Claude Code writes it, under any account's
 * folder and any session's (a conversation carried from another keeps naming
 * where it was): the file's name there is the first group.
 */
const RESULT_AT =
  /(?<![\w.~-])(?:\/[^/"\\\s<>]+)+?\/projects\/[^/"\\\s]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(tool-results\/[A-Za-z0-9_-](?:[A-Za-z0-9_.-]{0,126}[A-Za-z0-9_-])?)/g

/** The same, blanked in a canonical line. */
const RESULT_NAMED =
  /<tade:beside>\/(tool-results\/[A-Za-z0-9_-](?:[A-Za-z0-9_.-]{0,126}[A-Za-z0-9_-])?)/g

/** A line with every large result's path blanked, and the files it names. */
function blanked(line: string): {
  text: string
  beside: { name: string; path: string | null }[]
} {
  if (!line.includes('/tool-results/')) return { text: line, beside: [] }
  const beside: { name: string; path: string | null }[] = []
  for (const [, name] of line.matchAll(RESULT_NAMED))
    beside.push({ name: name as string, path: null })
  const text = line.replace(RESULT_AT, (path: string, name: string) => {
    beside.push({ name, path })
    return `${BESIDE}/${name}`
  })
  return { text, beside }
}

/** What a line parsed to, where writing that back out gives the line exactly. */
function parsed(line: string): Entry | string {
  let entry: unknown
  try {
    entry = JSON.parse(line)
  } catch (err) {
    if (err instanceof SyntaxError) return 'a line that is not JSON'
    throw err
  }
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return 'a line that is not an object'
  }
  if (JSON.stringify(entry) !== line)
    return 'a line written in a way Tade cannot copy byte for byte'
  return entry as Entry
}

/** An entry of another machine's as it stands here: one that says what that machine is sends nothing. */
function setAside(entry: Entry): Entry {
  const attachment = entry.attachment as Entry | null | undefined
  if (entry.type !== 'attachment' || !OF_A_MACHINE.has(String(attachment?.type))) return entry
  // Claude Code sends what it wrote in `rendered`, so that goes aside with it.
  if (!Array.isArray(entry.rendered)) return entry
  const { rendered } = entry
  return { ...entry, attachment: { type: SET_ASIDE, attachment, rendered }, rendered: [] }
}

/** The entry as the machine that said it wrote it, key for key. */
function asWritten(entry: Entry): Entry {
  const aside = entry.attachment as Entry | null | undefined
  if (entry.type !== 'attachment' || aside?.type !== SET_ASIDE) return entry
  return { ...entry, attachment: aside.attachment, rendered: aside.rendered }
}

/** What an older Tade's copy's message id is prefixed with here, to be its own (`ownMessage`). */
const OLDER_COPY = 'msg_tade_was_'

/**
 * An older Tade's copy as it stands here: under a message id of its own.
 *
 * Before 1f3729a4 a copy kept the original's message id, and Claude Code puts
 * every line of one message id together into one message — the original's
 * blocks and the copy's, wherever each is — so the model was sent that reply
 * with every block twice, took it for how it writes, and wrote each of its
 * own replies twice from then on (5 December). A copy made here has an id of
 * its own (`copied`); one an older Tade made on another machine arrives with
 * the original's, and is given one on the way in, reversibly, so it is read
 * back as that machine wrote it (`asCopied`) and the two still compare equal.
 */
function ownMessage(entry: Entry): Entry {
  const message = entry.message as { id?: unknown } | null | undefined
  if (entry.type !== 'assistant' || !isCopy(entry) || typeof message?.id !== 'string') return entry
  if (message.id.startsWith('msg_tade_')) return entry
  return { ...entry, message: { ...message, id: `${OLDER_COPY}${message.id}` } }
}

/** The copy as the older Tade that made it wrote it. */
function asCopied(entry: Entry): Entry {
  const message = entry.message as { id?: unknown } | null | undefined
  if (entry.type !== 'assistant' || typeof message?.id !== 'string') return entry
  if (!message.id.startsWith(OLDER_COPY)) return entry
  return { ...entry, message: { ...message, id: message.id.slice(OLDER_COPY.length) } }
}

/** Whether a user entry is words said to it, rather than a tool's answer or its own command. */
function opens(entry: Entry): boolean {
  if (entry.type !== 'user') return false
  const content = (entry.message as { content?: unknown } | undefined)?.content
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.some((part) => (part as { type?: unknown })?.type === 'tool_result')
          ? null
          : content.map((part) => String((part as { text?: unknown })?.text ?? '')).join('')
        : null
  if (text === null) return false
  return !/^\s*(<command-|<local-command-|\[Request interrupted)/.test(text)
}

export const CLAUDE_CONVERSATION: ConversationFormat = {
  read(line): ConversationLine {
    const held = parsed(line)
    if (typeof held === 'string') return { kind: 'unknown', why: held }
    const entry = asCopied(asWritten(held))
    const type = entry.type
    if (typeof type !== 'string') return { kind: 'unknown', why: 'a line with no type' }
    if (!('uuid' in entry)) {
      return KEPT.has(type) || !OF_THE_TREE.some((key) => key in entry)
        ? { kind: 'kept' }
        : { kind: 'unknown', why: `a line of type ${type} with no uuid` }
    }
    if (!TREE.has(type)) return { kind: 'unknown', why: `an entry of type ${type}` }
    const { uuid, parentUuid, timestamp } = entry
    if (typeof uuid !== 'string' || uuid === '') {
      return { kind: 'unknown', why: `an entry of type ${type} whose uuid is not text` }
    }
    if (parentUuid !== null && typeof parentUuid !== 'string') {
      return {
        kind: 'unknown',
        why: `an entry of type ${type} whose parentUuid is neither text nor null`,
      }
    }
    const side = entry.isSidechain === true
    const message = (type === 'user' || type === 'assistant') && entry.isMeta !== true
    const { text, beside } = blanked(
      typeof entry.cwd === 'string'
        ? JSON.stringify({ ...entry, cwd: '' })
        : entry === held
          ? line
          : JSON.stringify(entry),
    )
    return {
      kind: 'entry',
      id: uuid,
      parent: parentUuid,
      at: typeof timestamp === 'string' ? timestamp : '',
      message,
      opens: message && !side && opens(entry),
      side,
      text,
      ...(beside.length > 0 ? { beside } : {}),
    }
  },

  localised(text, here) {
    const read = JSON.parse(text) as Entry
    const entry = ownMessage(setAside(read))
    const line =
      typeof entry.cwd === 'string'
        ? JSON.stringify({ ...entry, cwd: here.cwd })
        : entry === read
          ? text
          : JSON.stringify(entry)
    const folder = here.beside
    if (folder === undefined) return line
    // Escaped as JSON would, since it lands inside a string of the line.
    const at = JSON.stringify(folder).slice(1, -1)
    return line.replace(RESULT_NAMED, (_, name: string) => `${at}/${name}`)
  },

  besideOf(record) {
    return record.replace(/\.jsonl$/, '')
  },

  copied(text, to) {
    const read = JSON.parse(text) as Entry
    const entry: Entry = { ...read, parentUuid: to.parent, uuid: to.id }
    const message = entry.message as { id?: unknown } | null | undefined
    if (entry.type !== 'assistant' || typeof message?.id !== 'string') return JSON.stringify(entry)
    // Lines of one message keep one id between them, and it is not the
    // original's: Claude Code takes two lines of one message id for one
    // message, and came back along the original's branch instead of the copy's.
    const id = `msg_tade_${derivedHex(`message:${to.merge}:${message.id}`).slice(0, 24)}`
    return JSON.stringify({ ...entry, message: { ...message, id } })
  },

  marker({ id, parent, text, at, like }) {
    const from = JSON.parse(like) as Entry
    // The envelope its own words come in, so it reads it as one of them.
    return JSON.stringify({
      parentUuid: parent,
      isSidechain: false,
      type: 'user',
      message: { role: 'user', content: text },
      uuid: id,
      timestamp: at,
      userType: 'external',
      ...(typeof from.entrypoint === 'string' ? { entrypoint: from.entrypoint } : {}),
      cwd: '',
      sessionId: from.sessionId,
      ...(typeof from.version === 'string' ? { version: from.version } : {}),
    })
  },

  pointer(leaf, text, like) {
    const from = JSON.parse(like) as Entry
    return JSON.stringify({
      type: 'last-prompt',
      lastPrompt: text.slice(0, 200),
      leafUuid: leaf,
      sessionId: from.sessionId,
    })
  },

  header() {
    return null
  },

  idFor(seed) {
    // Shaped like its own ids: a name-based UUID (version 5, RFC 4122 variant).
    const hex = derivedHex(seed).slice(0, 32).split('')
    hex[12] = '5'
    hex[16] = ((Number.parseInt(hex[16] ?? '0', 16) & 0x3) | 0x8).toString(16)
    const h = hex.join('')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`
  },
}

/**
 * Where a task's record is here: wherever Claude Code filed it, or — where it
 * has none yet — the folder it files `cwd`'s conversations in, which is where
 * the next `--resume` launched in `cwd` looks.
 */
export async function recordFor(task: string, cwd: string, configDir: string): Promise<string> {
  return (
    (await transcriptFor(task, configDir)) ??
    join(await folderFor(cwd, configDir), `${sessionIdFor(task)}.jsonl`)
  )
}

/**
 * Canonical lines appended to a task's record here, each with this machine's
 * working directory, then a `last-prompt` naming `leaf`, so `--resume` comes
 * back to the end of what was appended — or, where that end leaves out what was
 * said here, naming where this record was (`ownSide`). Only ever appends.
 */
export async function takeInto(
  task: string,
  cwd: string,
  configDir: string,
  lines: readonly string[],
  leaf: string | null,
  /** Told where the record stays on its own side of a split instead of going on from `leaf`. */
  split: () => void = () => {},
  within = PARTED_WITHIN,
): Promise<void> {
  if (lines.length === 0) return
  const record = await recordFor(task, cwd, configDir)
  const own = leaf === null ? null : await ownSide(record, lines, leaf, within)
  if (own !== null) split()
  const here = await realpath(cwd).catch(ifMissing(cwd))
  const beside = CLAUDE_CONVERSATION.besideOf?.(record)
  const written: string[] = []
  let since = 0
  for (const line of lines) {
    written.push(CLAUDE_CONVERSATION.localised(line, { cwd: here, ...(beside ? { beside } : {}) }))
    // Each line is parsed and written out again: the window draws between every
    // few hundred kilobytes of them.
    since += line.length
    if (since < 256 * 1024) continue
    since = 0
    await new Promise((resolve) => setImmediate(resolve))
  }
  const like = lines.at(-1) as string
  const at = own ?? leaf
  const point = at ? CLAUDE_CONVERSATION.pointer(at, TAKEN, like) : null
  await appendLines(record, point ? [...written, point] : written)
}

/**
 * The pointer of the last take (`takeInto`) written again where it no longer
 * is the last: Claude Code writes where it was itself as it ends, which is
 * after a take, and came back to its own branch. Asked of the record's end
 * each time a run starts, so it holds over a restart of Tade too. An entry
 * written since the take is a turn that came after it, and is left to stand.
 * Read back to that entry or that pointer, however many notes of Claude Code's
 * own come after it: stopped short of, it came back to its own branch unsaid.
 */
export async function pointAgain(record: string): Promise<void> {
  let pointed = false
  for await (const line of linesBack(record)) {
    if (line === '') continue
    const entry = parsed(line)
    if (typeof entry === 'string' || 'uuid' in entry) return
    if (entry.type !== 'last-prompt') continue
    if (entry.lastPrompt === TAKEN) {
      if (pointed) await appendLines(record, [line])
      return
    }
    pointed = true
  }
}

/**
 * How much of a record's end is read for where two ends of it part, at most —
 * and as much more as there is to its last entry, which says where it is.
 */
const PARTED_WITHIN = 256 * 1024 * 1024

/** One entry as `ownSide` walks it. */
interface Step {
  parent: string | null
  /** Where in the record it is: higher is later. */
  place: number
  opens: boolean
  marker: boolean
}

/**
 * Where the record comes back to now, where going on from `leaf` would leave
 * that out: the two ends part, and the first thing said on this side since is
 * neither on `leaf`'s path nor copied onto it. Null where `leaf` is safe to go
 * on from: every turn of another machine's, and every join.
 *
 * A conversation that runs on two branches, each on its own machine, is one
 * each machine holds all of, so nothing else tells it apart from a turn to take
 * in — and taking it in left 54 of a machine's calls out of what its model read
 * (3 December). What cannot be told within `PARTED_WITHIN` stays where it is.
 */
async function ownSide(
  record: string,
  lines: readonly string[],
  leaf: string,
  within: number,
): Promise<string | null> {
  const steps = new Map<string, Step>()
  let pointed: string | null | undefined
  let last: string | null = null
  let read = 0
  let whole = true
  let place = 0
  // Asked less often the further back it is: each time costs all that was read.
  let ask = 200
  const note = (line: string, at: number): void => {
    const entry = parsed(line)
    if (typeof entry === 'string') return
    if (entry.type === 'last-prompt') {
      if (at < 0 && pointed === undefined) pointed = String(entry.leafUuid ?? '') || null
      return
    }
    if (typeof entry.uuid !== 'string') return
    const content = (entry.message as { content?: unknown } | undefined)?.content
    steps.set(entry.uuid, {
      // Past a summary of itself, the entry it was written after.
      parent: (entry.parentUuid ?? entry.logicalParentUuid ?? null) as string | null,
      place: at,
      opens: entry.isSidechain !== true && entry.isMeta !== true && opens(entry),
      marker: typeof content === 'string' && content.startsWith('[Tade] '),
    })
    if (at < 0 && last === null && entry.isSidechain !== true) last = entry.uuid
  }
  for (const [n, line] of lines.entries()) note(line, n)
  /** From `id` back to the beginning, or to what has not been read. */
  const walk = (id: string | null) => {
    const path: string[] = []
    let at = id
    for (let step = at && steps.get(at); at && step; step = at ? steps.get(at) : undefined) {
      path.push(at)
      at = step.parent
    }
    return { path, whole: at === null }
  }
  /** Undefined where more of the record has to be read first. */
  const told = async (whole: boolean): Promise<string | null | undefined> => {
    if (last === null) return whole ? null : undefined
    const newest = walk(last)
    let tip: string = last
    if (pointed && !newest.path.includes(pointed)) {
      // Not read back as far as what it points at: it may descend from it yet.
      if (!whole && (!steps.has(pointed) || !newest.whole)) return undefined
      if (steps.has(pointed)) tip = pointed
    }
    const mine = walk(tip)
    const theirs = walk(leaf)
    const on = new Set(theirs.path)
    const common = mine.path.findIndex((id) => on.has(id))
    if (common < 0 && !whole) return undefined
    const apart = common < 0 ? mine.path : mine.path.slice(0, common)
    const first = apart.findLast((id) => steps.get(id)?.opens && !steps.get(id)?.marker)
    if (first === undefined) return null
    const since = common < 0 ? theirs.path.length : theirs.path.indexOf(mine.path[common] as string)
    const { idFor } = CLAUDE_CONVERSATION
    // What was said here since, in the record's order: where a join's list of it begins and ends.
    const from = Math.min(...apart.map((id) => steps.get(id)?.place ?? 0))
    const here = [...steps.keys()]
      .filter((id) => !on.has(id) && (steps.get(id)?.place ?? 0) >= from)
      .sort((a, b) => (steps.get(a)?.place ?? 0) - (steps.get(b)?.place ?? 0))
    for (const marker of theirs.path.slice(0, since)) {
      const step = steps.get(marker)
      if (!step?.marker) continue
      // As this Tade makes the ids, and as one before it did.
      if (on.has(idFor(`copy2:${marker}:${first}`))) return null
      if (on.has(idFor(`copy:${marker}:${first}`))) return null
      // Joined, with nothing of it short enough to copy: the marker's id names what it is of.
      for (const start of here.slice(0, 5)) {
        for (const [n, end] of here.entries()) {
          // Two hashes each: the window draws between every thousand of them.
          if (n % 1000 === 999) await new Promise((resolve) => setImmediate(resolve))
          const ends = `${step.parent}:${start}:${end}`
          if (idFor(`merge2:${ends}`) === marker || idFor(`merge:${ends}`) === marker) return null
        }
      }
    }
    return tip
  }
  try {
    for await (const line of linesBack(record)) {
      if (line === '') continue
      read += line.length
      if (read > within && last !== null) {
        whole = false
        break
      }
      note(line, --place)
      if (-place < ask) continue
      ask *= 2
      const answer = await told(false)
      if (answer !== undefined) return answer
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  const answer = await told(whole)
  return answer === undefined ? (pointed ?? last) : answer
}

/** Lines appended to a record, made first where there is none. Each ends in a newline. */
async function appendLines(path: string, lines: readonly string[]): Promise<void> {
  if (lines.length === 0) return
  await mkdir(dirname(path), { recursive: true })
  await appendFile(path, `${lines.join('\n')}\n`, { mode: 0o600 })
}
