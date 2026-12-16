import { type FileHandle, open, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionIdFor, transcriptFor, turnLine } from './transcript.ts'

// Whether a question is up in an agent's lane, out of what Claude Code writes
// itself: for a window that opened on an agent that was already working, and
// heard nothing of what it asked.
//
// Words typed into a form answer it, and may answer it wrong. Claude Code
// writes the question before it draws the form and its answer once it is over,
// Escape included, which runs no hook (2.1.335, tried in a lane): so a question
// with no answer after it is a form that is up. Whatever cannot be read, or
// could be read two ways, is "cannot tell" and never "there is none".

/** A question it has up: `whole` where one message answers it. */
export interface Asking {
  call: string
  whole: boolean
}

/**
 * A question read off its transcript: also the tool that put it up and what it
 * was handed, so it can be said whole (`formInLane`), and when it was written —
 * null where its line did not say.
 */
export interface Asked extends Asking {
  tool: string
  input: unknown
  at: number | null
}

/** The form that is up, or null for none, and whether a turn is under way; `why` where it cannot be told. */
export type Form = { asking: Asked | null; turn: boolean } | { why: string }

/** The tools that put a form up and wait for a person. */
export function isForm(tool: unknown): boolean {
  return tool === 'AskUserQuestion' || tool === 'ExitPlanMode'
}

/**
 * What a form asks, in one line read off its own fields — the first question,
 * and how many more — or null for a tool that puts no form up. Never its JSON.
 */
export function formAsks(tool: unknown, input: unknown): string | null {
  if (!isForm(tool)) return null
  if (tool === 'ExitPlanMode') return 'a plan to approve'
  const asked = (input as { questions?: unknown } | null | undefined)?.questions
  const all = Array.isArray(asked) ? asked : []
  const first = (all[0] as { question?: unknown } | null | undefined)?.question
  const text = typeof first === 'string' ? first.replace(/\s+/g, ' ').trim() : ''
  if (text === '') return 'a question'
  const line = text.length > 160 ? `${text.slice(0, 159)}…` : text
  return all.length > 1 ? `${line} (+${all.length - 1} more)` : line
}

/** One question, with one answer: what a single message answers. */
export function isWhole(tool: unknown, input: unknown): boolean {
  if (tool !== 'AskUserQuestion') return false
  const asked = (input as { questions?: unknown } | null | undefined)?.questions
  if (!Array.isArray(asked) || asked.length !== 1) return false
  return (asked[0] as { multiSelect?: unknown } | null)?.multiSelect !== true
}

/** What a task's agent has up now, from its transcript at `file` or wherever Claude Code filed it. */
export async function formOn(task: string, configDir: string, file?: string | null): Promise<Form> {
  try {
    const path = file ?? (await transcriptFor(task, configDir))
    if (await isElsewhere(task, configDir)) {
      return { why: 'its lane is in another conversation than the one Tade started' }
    }
    if (path !== null) return await formIn(path)
    // No record of it is nothing asked, where the folders could be looked in.
    const root = join(configDir, 'projects')
    for (const dir of await namesIn(root)) await namesIn(join(root, dir))
    return { asking: null, turn: false }
  } catch (err) {
    return { why: `its transcript could not be read: ${(err as Error).message}` }
  }
}

/** The names in a folder: none where there is no such folder, or it is a file. Any other failure throws. */
async function namesIn(folder: string): Promise<string[]> {
  try {
    return await readdir(folder)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return []
    throw err
  }
}

/**
 * Whether the running Claude Codes are known and none of them is in this
 * task's conversation: after `/clear` the form is written in another one.
 * A Claude Code that keeps no such list says nothing either way.
 */
async function isElsewhere(task: string, configDir: string): Promise<boolean> {
  const folder = join(configDir, 'sessions')
  const session = sessionIdFor(task)
  let known = false
  for (const name of await namesIn(folder)) {
    if (!/^\d+\.json$/.test(name) || !isRunning(Number.parseInt(name, 10))) continue
    const kept = objectIn(await readFile(join(folder, name), 'utf8').catch(goneAs('')))
    if (typeof kept?.sessionId !== 'string') continue
    if (kept.sessionId === session) return false
    known = true
  }
  return known
}

/** What a file that has gone since it was listed is read as; any other failure throws. */
function goneAs(instead: string): (err: NodeJS.ErrnoException) => string {
  return (err) => {
    if (err.code === 'ENOENT') return instead
    throw err
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * The form a transcript says is up, read back from its end to the reply that
 * settles it: the last one written, whose questions are all answered or not.
 */
export async function formIn(file: string): Promise<Form> {
  const answered = new Set<string>()
  const open: Asked[] = []
  let reply: unknown = null
  // Something said after that reply.
  let words = false
  let last: ReturnType<typeof turnLine> = null
  for await (const line of linesBack(file)) {
    if (!line.trim()) continue
    const entry = objectIn(line)
    if (entry === null) return { why: 'a line of its transcript could not be read' }
    if (entry.isSidechain === true) continue
    last ??= turnLine(entry)
    const message = entry.message as { id?: unknown; content?: unknown } | null | undefined
    const content = message?.content
    const parts = (Array.isArray(content) ? content : []) as Record<string, unknown>[]
    if (entry.type === 'user') {
      if (entry.isCompactSummary === true) break
      if (entry.isMeta === true) continue
      const results = parts.filter((part) => part?.type === 'tool_result')
      for (const part of results) answered.add(String(part.tool_use_id))
      if (results.length === 0 && reply === null) words = true
      continue
    }
    if (entry.type !== 'assistant') continue
    // A reply is several lines of one id; another reply before it was settled by it.
    if (reply !== null && reply !== (message?.id ?? '')) break
    reply = message?.id ?? ''
    const stamped = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : Number.NaN
    const at = Number.isFinite(stamped) ? stamped : null
    for (const part of parts) {
      if (part?.type !== 'tool_use' || !isForm(part.name)) continue
      const call = String(part.id)
      if (answered.has(call)) continue
      const whole = isWhole(part.name, part.input)
      open.push({ call, whole, tool: String(part.name), input: part.input ?? {}, at })
    }
  }
  const [asking] = open
  const turn = last === 'working' || last === 'said'
  if (asking === undefined) return { asking: null, turn }
  if (open.length > 1) return { why: 'it has asked more than one thing at once' }
  if (words) return { why: 'something was said to it after a question it has no answer to' }
  return { asking, turn }
}

/** How much of a transcript is read at a time, from its end. */
const CHUNK = 64 * 1024

/** A file's lines, last first, and no more of it than was asked for. */
export async function* linesBack(file: string): AsyncGenerator<string> {
  const handle: FileHandle = await open(file, 'r')
  try {
    let end = (await handle.stat()).size
    let rest = Buffer.alloc(0)
    while (end > 0) {
      const from = Math.max(0, end - CHUNK)
      const read = Buffer.alloc(end - from)
      const { bytesRead } = await handle.read(read, 0, read.length, from)
      if (bytesRead < read.length) throw new Error('it was cut shorter as it was read')
      const bytes = Buffer.concat([read, rest])
      end = from
      // What is before the first line's end is the end of a line not read yet.
      const first = from === 0 ? 0 : bytes.indexOf(10) + 1
      if (from > 0 && first === 0) {
        rest = bytes
        continue
      }
      const lines = bytes.toString('utf8', first).split('\n')
      rest = bytes.subarray(0, first)
      for (let n = lines.length - 1; n >= 0; n--) yield lines[n] ?? ''
    }
  } finally {
    await handle.close()
  }
}

/** A JSON object, or null for anything else. */
function objectIn(text: string): Record<string, unknown> | null {
  try {
    const kept: unknown = JSON.parse(text)
    return typeof kept === 'object' && kept !== null && !Array.isArray(kept)
      ? (kept as Record<string, unknown>)
      : null
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
}
