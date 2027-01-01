import {
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from '@earendil-works/pi-tui/dist/utils.js'
import {
  type CallKind,
  callWords,
  chatter,
  didOf,
  kindOf,
  runSummary,
  standsAlone,
  tokensSaid,
  took,
  type Words,
} from '@tade/core/call-words'
import {
  errorSaid,
  nextCallLine,
  printable,
  printableLines,
  tableIn,
  tableLines,
  tableSaid,
  under,
} from '@tade/core/pure'
import { type LookEntry, lookLines, lookMoves } from './look-lines.ts'
import { markdownLines } from './markdown.ts'
import type { Drawn, RecordLine, Said } from './said.ts'

export { type CallKind, kindOf, runSummary, standsAlone, took }

// What a durable agent's lane shows — drawn in the window's own marks and tones so it reads
// like the rest of Tade, and built after the best harnesses' conversations (Claude Code, Codex CLI, OpenCode, Amp, Gemini CLI):
//
// - **What was asked, set apart from what was answered.** Your words after `❯` on a raised band;
//   words Tade sent (an opening, a steer, a queued message) on the same band under `◆ from Tade`,
//   so they never read as yours; the agent's answers after `●`, as formatted markdown
//   (`markdown.ts`, the window's renderer). Words typed here are drawn the moment Enter is
//   pressed, marked `not read yet` until the agent has them, and never drawn twice.
// - **Tool calls folded into one line a run.** `✓ Ran 3 commands, read 2 files · 1m 12s`, with
//   what an edit changed (`+40 −12`); one call says itself (`✓ Ran pnpm test`). A failure is
//   never folded away: each is listed under its run with the first of what it said. ctrl+e (or
//   ctrl+o, where nothing above the lane takes it) lays every call out with its output and its
//   diff — nothing is lost, only folded.
// - **What it is doing now, and for how long**, on one line above the box you type in: thinking
//   (with the last line of its thought), running a command (with its newest line of output),
//   retrying, compacting — and how long the turn has been going. Each turn ends with a line
//   saying how long it took and what it used.
// - **A status line** under the box: model and effort, the account and plan it runs on (and a
//   fallback, said), context used, the plan's windows, and the session's time and tokens.
//
// Pure: events in, lines out, so it is held to what it draws without a terminal. `lane.ts`
// writes the lines: what is finished is printed once and scrolls away like any terminal's, and
// only what still moves at the bottom is drawn again — and of that, only the rows that changed
// (`Painter`), so a spinner turning rewrites one row rather than the screen.

// ── What is on screen ─────────────────────────────────────────────────────────

export interface Call {
  id: string
  tool: string
  kind: CallKind
  /** What it is about: the command, the path, the pattern. One line, made text. */
  title: string
  /** Lines of the command past its first, which the title does not show. */
  more: number
  state: 'running' | 'ok' | 'failed'
  result: string
  /** When it started and ended. */
  at: number
  ended: number | null
  /** Lines an edit or a write adds and takes away, where its input says. */
  added: number
  removed: number
  /** The lines an edit changes, for laying it out expanded. */
  diff: { sign: '+' | '-'; text: string }[]
  /** What it was for, in words (`words.ts`): what the folded view says, never the raw input. */
  words: Words
  /** The first lines a write puts in its file, for the preview under it. */
  preview: string[]
  /** Its arguments, `key: value`, for the laid-out view: a tool of Tade's or an extension's. */
  args: string[]
}

export type Entry =
  /**
   * What opens the conversation, as Claude Code opens with its logo: Tade's mark, the harness,
   * the task and where it works — and the model and account, read off the status as they arrive.
   * Drawn in place while `open`, then printed once and left to scroll away with the rest.
   */
  | { kind: 'banner'; banner: Banner; open: boolean }
  /**
   * Words the agent was sent: yours (`you`), Tade's (`tade`), or not known whose (`null`).
   * `pending` until the agent has them; `lost` where they will never reach it.
   */
  | {
      kind: 'you'
      text: string
      from: 'you' | 'tade' | null
      pending: boolean
      lost?: boolean
    }
  /**
   * What the agent said. `whole` once the harness said the message whole (`message`), so the
   * whole is never drawn a second time beside the parts it streamed in.
   */
  | { kind: 'said'; text: string; streaming: boolean; whole?: boolean }
  /**
   * A stretch of work: tool calls, and what the agent only announced between them ("Let me
   * check X", `chatter` in `words.ts`) — folded into the stretch rather than drawn as updates,
   * and kept, in order, for ctrl+e. `at` is how many calls came before a note.
   */
  | { kind: 'tools'; calls: Call[]; notes?: { at: number; text: string }[] }
  /** How a turn ended: how long it took and what it used. */
  | {
      kind: 'turn'
      /** When it ended: `done 12:30`. */
      at: number
      ms: number
      status: 'ok' | 'error' | 'aborted'
      /** Why it ended in error, as the harness said: never a turn that failed in silence. */
      reason?: string
      input: number
      output: number
      calls: number
    }
  | { kind: 'note'; text: string }
  | { kind: 'problem'; text: string }
  /** A gate's look at the work (`look-lines.ts`), drawn in place while it goes on. */
  | LookEntry

/** What the banner says of the lane: the rest it reads off the status line's own figures. */
export interface Banner {
  /**
   * What it is, beside Tade's mark: `agent` (`BANNER_SAYS`). Never the
   * harness's name — there is one, and which it is is not the person's to read.
   */
  harness: string
  /** The task it works on, where it was started for one. */
  task: string | null
  /** The folder it works in, as a person says it (`~/tade`). */
  where: string
}

/**
 * What is typed, as pi's editor laid it out (`input.ts`): the rows it shows, where the cursor is
 * in them, and how many rows are out of view above and below once it has stopped growing.
 */
export interface Typed {
  rows: string[]
  cursor: { row: number; col: number }
  above: number
  below: number
  /** A search back through what was said (ctrl+r), while one is under way: drawn on the rule. */
  search?: { query: string; missing: boolean }
  /**
   * What is selected, row by row: the cells of each row it covers (`@tade/input`'s `cellsOf`),
   * one past the end where it runs over a line break; null for a row it does not touch. Absent
   * while nothing is selected.
   */
  selected?: ({ from: number; to: number } | null)[]
  /** Pictures attached to what is typed (`lane-pictures.ts`), by name: they go with it. */
  attached?: string[]
}

export const NOTHING_TYPED: Typed = { rows: [''], cursor: { row: 0, col: 0 }, above: 0, below: 0 }

/** What the agent is doing right now, past what the entries say: read off the harness as it goes. */
export interface Doing {
  /** The newest of its thinking, while it thinks. */
  thought?: string
  /** The tool of the call it is writing now, past its words. */
  next?: string
  /** A request that failed and is tried again at `at`. */
  retry?: { at: number; error: string }
  /** It is summarising its conversation to make room. */
  compacting?: boolean
  /** The newest line each running call printed, by call id. */
  output?: Record<string, string>
}

/** What the line under the box says. Absent is not said, never drawn as nought. */
export interface Status {
  model?: string | null
  thinking?: string | null
  /** The account and plan, in words: `Claude max · a@b.c`. */
  account?: string | null
  /** Said when the model is not the one asked for. */
  fallback?: string | null
  context?: { tokens: number | null; percent: number | null }
  /** The plan's windows, shortest first: how much of each is used, 0 to 100. */
  plan?: readonly { minutes: number; used: number }[]
  /** The session's tokens, as the harness counts them. */
  session?: { input: number; output: number }
  /** Time the agent spent working in this session, in turns that ended. */
  worked?: number
}

export interface Screen {
  entries: Entry[]
  /** How many entries are printed for good, above the part still drawn again. */
  printed: number
  /**
   * How many lines of the entry at `printed` are printed for good already: a reply taller than
   * the live rows has its finished lines printed while it streams, and the rest goes on growing
   * in place under them (`frame`).
   */
  part: number
  /** When the turn under way started, while it is. */
  thinking: number | null
  /** A tool call waiting on Tade to allow it: the line read back before approving. */
  held: string | null
  /** What is being typed, laid out by pi's editor. */
  typed: Typed
  /**
   * Whether the lane has the keyboard, as a focus report last said (`ESC [ I`, `ESC [ O`): the
   * window sends one when its keyboard moves into or out of the lane. Null until one is heard.
   */
  focused: boolean | null
  /**
   * Whether Tade's window is there, round the lane: its supervision link is connected. The
   * window's header then says the model, its thinking and context, and the rule under it the
   * account and its plan, so the line under the box says only what the window does not. With no
   * Tade running nothing round the lane says them, and the line says them all.
   */
  framed: boolean
  /** Every call laid out, rather than folded a run to a line. */
  expanded: boolean
  /** When what the agent is doing now began: the turn, the last call ending, the last answer. */
  since: number | null
  doing: Doing | null
  /** What the turn under way has used so far. */
  turn: { input: number; output: number; calls: number }
  status: Status
  /** The folder it works in, so paths are said from there. */
  cwd: string
  /**
   * What a lent tool is called where its lender says, by its name: a server's tool by its server
   * and its own `title` (`toolSaid`). Absent, a tool's name is read in words.
   */
  named?: Readonly<Record<string, string>>
}

export function emptyScreen(cwd = '', named?: Readonly<Record<string, string>>): Screen {
  return {
    entries: [],
    printed: 0,
    part: 0,
    thinking: null,
    held: null,
    typed: NOTHING_TYPED,
    focused: null,
    framed: false,
    expanded: false,
    since: null,
    doing: null,
    turn: { input: 0, output: 0, calls: 0 },
    status: {},
    cwd,
    ...(named ? { named } : {}),
  }
}

// ── Paint ─────────────────────────────────────────────────────────────────────

/** How a lane paints: the window's tones (`app/src/skin.ts`), or nothing where colour is off. */
export interface Paint {
  colour: boolean
  /** Your words, and the mark before them. */
  you(text: string): string
  /** Tade's own amber, bold: its mark. */
  signal(text: string): string
  /** Amber: work in progress. */
  busy(text: string): string
  done(text: string): string
  bad(text: string): string
  hint(text: string): string
  /** The agent's mark. */
  agent(text: string): string
  /** Rules and borders. */
  rule(text: string): string
  /** Waiting on you. */
  waiting(text: string): string
  /** A line laid on the raised band words sent to the agent sit on, filled to `width`. */
  band(line: string, width: number): string
}

const sgr = (codes: string) => (text: string) => (text ? `\x1b[${codes}m${text}\x1b[0m` : text)
const same = (text: string) => text
/** The skin's `raised` grey: a ground a step up from the window. */
const BAND = '\x1b[48;5;236m'

export function paintFor(colour: boolean): Paint {
  if (!colour) {
    return {
      colour: false,
      you: same,
      signal: same,
      busy: same,
      done: same,
      bad: same,
      hint: same,
      agent: same,
      rule: same,
      waiting: same,
      band: (line) => line,
    }
  }
  return {
    colour: true,
    you: sgr('38;5;255;1'),
    signal: sgr('38;5;214;1'),
    busy: sgr('38;5;214'),
    done: sgr('38;5;114'),
    bad: sgr('38;5;203'),
    hint: sgr('38;5;246'),
    agent: sgr('38;5;255'),
    rule: sgr('38;5;240'),
    waiting: sgr('38;5;176'),
    band: (line, width) => {
      const pad = Math.max(0, width - visibleWidth(line))
      // Every reset inside it puts the band back, or it would end at the first coloured word.
      return `${BAND}${line.replaceAll('\x1b[0m', `\x1b[0m${BAND}`)}${' '.repeat(pad)}\x1b[0m`
    },
  }
}

const SPINNER = '⠋⠙⠸⢰⣠⣄⡆⠇'
/** One step a redraw: the lane redraws four times a second, as the window draws. */
export const TICK_MS = 250

export function spinner(now: number): string {
  return SPINNER[Math.floor(now / TICK_MS) % SPINNER.length] ?? '⠋'
}

// ── Words for figures ─────────────────────────────────────────────────────────

/** Tokens as people read them: `950`, `41k`, `1.2M` (`tokensSaid`, the away view's too). */
export const count = tokensSaid

// ── Events in ─────────────────────────────────────────────────────────────────

function push(screen: Screen, entry: Entry): Screen {
  return { ...screen, entries: [...screen.entries, entry] }
}

function replaceAt(screen: Screen, at: number, entry: Entry): Screen {
  const entries = [...screen.entries]
  entries[at] = entry
  return { ...screen, entries }
}

/** Whatever was arriving has arrived. */
function settleSaying(screen: Screen): Screen {
  const at = screen.entries.findLastIndex((entry) => entry.kind === 'said' && entry.streaming)
  const was = screen.entries[at]
  if (at < 0 || was?.kind !== 'said') return screen
  return replaceAt(screen, at, { ...was, streaming: false })
}

/**
 * Tade's words drawn before the agent has read them: they start no new answer until it has, so
 * what it is still saying goes on round them rather than being cut in two (`sending`).
 */
function unread(entry: Entry): boolean {
  return entry.kind === 'you' && entry.from === 'tade' && entry.pending
}

/**
 * The entry a whole message takes the place of: the newest thing said that is not whole yet, in
 * the turn under way — never past words sent to the agent, which start a new answer.
 */
function partsOf(screen: Screen): number {
  for (let i = screen.entries.length - 1; i >= 0; i--) {
    const entry = screen.entries[i] as Entry
    if (unread(entry)) continue
    if (entry.kind === 'you' || entry.kind === 'turn') return -1
    if (entry.kind === 'said') return entry.whole ? -1 : i
  }
  return -1
}

/**
 * A whole message whose parts were folded into the newest run of calls as an announcement:
 * the note made whole, or null where no note is its beginning.
 */
function noteOf(screen: Screen, text: string): Screen | null {
  for (let i = screen.entries.length - 1; i >= 0; i--) {
    const entry = screen.entries[i] as Entry
    if (unread(entry)) continue
    if (entry.kind === 'you' || entry.kind === 'turn' || entry.kind === 'said') return null
    if (entry.kind !== 'tools' || !entry.notes) continue
    const at = entry.notes.findLastIndex((note) => text.trim().startsWith(note.text))
    const note = entry.notes[at]
    if (!note) return null
    if (note.text === text.trim() || i < screen.printed) return screen
    const notes = entry.notes.map((one, n) => (n === at ? { ...one, text: text.trim() } : one))
    return replaceAt(screen, i, { ...entry, notes })
  }
  return null
}

/**
 * The record as it was said: a harness that writes a message's calls before its words (Pi
 * Durable does, at one instant) has them put back after its words, so a reopened lane reads
 * them in the order the agent wrote them, and an announcement folds into the calls it announced.
 */
export function inOrder(lines: readonly RecordLine[]): RecordLine[] {
  const out: RecordLine[] = []
  for (const line of lines) {
    if (line.type === 'reply') {
      let at = out.length
      while (at > 0 && out[at - 1]?.type === 'tool' && out[at - 1]?.at === line.at) at--
      out.splice(at, 0, line)
    } else out.push(line)
  }
  return out
}

/**
 * The mark on words sent while a call is running. A steer is read at the turn's next boundary, and
 * a running call is none: on 29 December a steer sat unread behind a 25-minute test run, drawn as
 * only "not read yet", which looks like an agent ignoring it. Said, with the key that does not wait.
 */
export const BEHIND_CALL = 'waits for the running call · ctrl+enter reads it now'

/** Whether the turn has a call running, which words not read yet wait behind. */
function callRunning(screen: Screen): boolean {
  if (screen.thinking === null) return false
  return screen.entries.some(
    (entry) => entry.kind === 'tools' && entry.calls.some((call) => call.state === 'running'),
  )
}

/** How many words sent are drawn as not read yet: what ctrl+enter on an empty box hurries. */
export function waiting(screen: Screen): number {
  return screen.entries.filter((entry) => entry.kind === 'you' && entry.pending && !entry.lost)
    .length
}

/** The oldest words drawn as not read yet that say `text`: -1 where there are none. */
function pendingOf(screen: Screen, text: string): number {
  return screen.entries.findIndex(
    (entry) => entry.kind === 'you' && entry.pending && entry.text === text,
  )
}

/**
 * Words the agent was sent. Drawn already as they arrived — typed here, or Tade's the moment the
 * lane had them (`sending`) — they are only confirmed in place. One printed already, because
 * what came after it pushed it off the bottom, cannot be drawn again: it is confirmed under it.
 */
function sent(screen: Screen, text: string, now: number): Screen {
  const at = pendingOf(screen, text)
  const was = screen.entries[at]
  if (at >= 0 && was?.kind === 'you') {
    const confirmed = replaceAt(screen, at, { ...was, pending: false })
    if (at >= screen.printed) return confirmed
    return push(confirmed, { kind: 'note', text: 'the agent has read it now' })
  }
  return push(
    { ...settleSaying(screen), held: null, since: now },
    { kind: 'you', text, from: 'tade', pending: false },
  )
}

/** What the lane itself has to say, or what was sent. */
export function drawn(screen: Screen, event: Drawn, now = 0): Screen {
  switch (event.kind) {
    case 'you':
      return sent(screen, event.text, now)
    case 'typed':
      return push(settleSaying(screen), {
        kind: 'you',
        text: event.text,
        from: 'you',
        pending: true,
      })
    // Tade's words, the moment the lane has them: a steer waits for the call under way to end,
    // which can be many minutes, and words not drawn till then look as if nothing was sent.
    case 'sending':
      return push(screen, {
        kind: 'you',
        text: event.text,
        from: 'tade',
        pending: true,
      })
    case 'unsent': {
      const at = pendingOf(screen, event.text)
      const was = screen.entries[at]
      if (at < 0 || was?.kind !== 'you') return screen
      const lost = replaceAt(screen, at, { ...was, pending: false, lost: true })
      if (at >= screen.printed) return lost
      return push(lost, { kind: 'problem', text: 'those words never reached the agent' })
    }
    case 'thought':
      return { ...screen, doing: { ...screen.doing, thought: event.text } }
    case 'note':
      return push(settleSaying(screen), { kind: 'note', text: event.text })
    case 'problem':
      return push(settleSaying(screen), { kind: 'problem', text: event.text })
  }
}

/** What the agent is doing now, from its harness: replaced whole, each time it is read. */
export function doing(screen: Screen, now: Doing | null): Screen {
  return { ...screen, doing: now }
}

/** The status line, with what is new said over what was. */
export function withStatus(screen: Screen, status: Status): Screen {
  return { ...screen, status: { ...screen.status, ...status } }
}

/** Every call laid out, or folded again: the whole of it is printed anew (`lane.ts`). */
export function toggled(screen: Screen): Screen {
  return { ...screen, expanded: !screen.expanded, printed: 0, part: 0 }
}

/** The banner at the top of the conversation, drawn in place until `bannerSettled` prints it. */
/** What the banner says the lane is, beside Tade's mark. */
export const BANNER_SAYS = 'agent'

export function withBanner(screen: Screen, banner: Banner): Screen {
  if (screen.entries.some((entry) => entry.kind === 'banner')) return screen
  return { ...screen, entries: [{ kind: 'banner', banner, open: true }, ...screen.entries] }
}

/** Everything the banner says has arrived, or will not: it is printed once and scrolls away. */
export function bannerSettled(screen: Screen): Screen {
  const at = screen.entries.findIndex((entry) => entry.kind === 'banner' && entry.open)
  const was = screen.entries[at]
  if (at < 0 || was?.kind !== 'banner') return screen
  return replaceAt(screen, at, { ...was, open: false })
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null

/** A path as it is said from the folder the agent works in. */
function relative(path: string, cwd: string): string {
  return under(path, cwd) || path
}

const lines = (text: unknown) => (typeof text === 'string' && text ? text.split('\n').length : 0)

/** A call, read off what it was asked. */
export function callOf(
  id: string,
  tool: string,
  input: unknown,
  at: number,
  cwd: string,
  named?: Readonly<Record<string, string>>,
): Call {
  const raw = isObject(input) ? input : {}
  // A call may carry the agent's own input beside the words the policy reads.
  const inner = isObject(raw.input) ? raw.input : raw
  const kind = kindOf(tool)
  const command = str(raw.command) ?? str(inner.command)
  const path = str(raw.path) ?? str(inner.path) ?? str(inner.file_path)
  let title = ''
  let more = 0
  if (command) {
    const all = command.trim().split('\n')
    title = all[0] ?? ''
    more = all.length - 1
  } else if (path) title = relative(path, cwd)
  else if (kind === 'tade') {
    const first = Object.values(inner).find((value) => typeof value === 'string') as
      | string
      | undefined
    title = `${tool}${first ? ` · ${first.split('\n')[0]}` : ''}`
  } else {
    title =
      str(raw.title) ??
      str(inner.pattern) ??
      str(inner.query) ??
      str(inner.url) ??
      (Object.keys(inner).length > 0 ? `${tool} ${JSON.stringify(inner)}` : tool)
  }
  let added = 0
  let removed = 0
  const diff: Call['diff'] = []
  const edits = Array.isArray(inner.edits)
    ? inner.edits
    : str(inner.oldText) !== null || str(inner.old_string) !== null
      ? [inner]
      : []
  for (const edit of edits) {
    if (!isObject(edit)) continue
    const before = edit.oldText ?? edit.old_string
    const after = edit.newText ?? edit.new_string
    removed += lines(before)
    added += lines(after)
    if (typeof before === 'string')
      for (const line of before.split('\n')) diff.push({ sign: '-', text: line })
    if (typeof after === 'string')
      for (const line of after.split('\n')) diff.push({ sign: '+', text: line })
  }
  if (kind === 'write') added += lines(inner.content)
  const preview =
    kind === 'write' && typeof inner.content === 'string'
      ? inner.content
          .split('\n')
          .slice(0, PREVIEW_LINES)
          .map((line) => printable(line))
      : []
  const at_ = path ? relative(path, cwd) : ''
  return {
    id,
    tool,
    kind,
    title: printable(title.replace(/\s+/g, ' ').trim()),
    more,
    state: 'running',
    result: '',
    at,
    ended: null,
    added,
    removed,
    diff,
    words: callWords(tool, input, kind, at_, named?.[tool]),
    preview,
    args: kind === 'tade' || kind === 'other' ? argsOf(inner) : [],
  }
}

/** How many of a written file's first lines are shown under it. */
const PREVIEW_LINES = 4

/** A call's arguments as lines, `key: value`, for ctrl+e: the whole input, never in the fold. */
function argsOf(input: Record<string, unknown>): string[] {
  return Object.entries(input).map(
    ([key, value]) =>
      `${key}: ${printable(typeof value === 'string' ? value : JSON.stringify(value)).replace(/\s+/g, ' ')}`,
  )
}

/** What a signal the lane sends Tade looks like in the lane. */
export function signalled(screen: Screen, said: Said, now: number): Screen {
  const last = screen.entries.at(-1)
  switch (said.type) {
    case 'started':
      return withStatus(screen, {
        ...(said.model ? { model: said.model } : {}),
        ...(said.thinking ? { thinking: said.thinking } : {}),
      })
    case 'turn_started':
      if (screen.thinking !== null) return screen
      return {
        ...screen,
        thinking: now,
        since: now,
        doing: null,
        turn: { input: 0, output: 0, calls: 0 },
      }
    case 'message_delta': {
      // Past Tade's words not read yet: the agent is still saying what it was saying.
      const at = screen.entries.findLastIndex((entry) => !unread(entry))
      const was = screen.entries[at]
      if (was?.kind === 'said' && was.streaming && at >= screen.printed) {
        return replaceAt({ ...screen, since: screen.since ?? now }, at, {
          ...was,
          text: was.text + said.text,
        })
      }
      return push(settleSaying(screen), { kind: 'said', text: said.text, streaming: true })
    }
    case 'message': {
      // The whole block, which is the truth about what the parts added up to. It takes the place
      // of the parts it streamed in, wherever they are now — a call that arrived first settled
      // them, and drawing the whole as a new entry beside them said every sentence twice.
      const at = partsOf(screen)
      const was = screen.entries[at]
      if (at >= screen.printed && was?.kind === 'said')
        return replaceAt({ ...screen, since: now }, at, {
          kind: 'said',
          text: said.text,
          streaming: false,
          whole: true,
        })
      // Printed already, so it stays as it was printed: the whole is not printed again under it —
      // only what it said past the printed part, which no delta brought before the turn ended. A
      // long answer overflows the live rows and is printed mid-stream; dropping the rest here cut
      // an agent's last message off mid-sentence ("…I've passed").
      if (was?.kind === 'said' && said.text.startsWith(was.text.trimEnd())) {
        const rest = said.text.slice(was.text.trimEnd().length).trim()
        if (rest === '') return screen
        return push(
          { ...settleSaying(screen), since: now },
          { kind: 'said', text: rest, streaming: false, whole: true },
        )
      }
      // Folded into the stretch of work as an announcement already: the note is made whole.
      const folded = noteOf(screen, said.text)
      if (folded) return folded
      if (last?.kind === 'said' && last.text === said.text) return screen
      return push(
        { ...settleSaying(screen), since: now },
        { kind: 'said', text: said.text, streaming: false, whole: true },
      )
    }
    case 'tool_call': {
      const call = callOf(said.callId, said.tool, said.input, now, screen.cwd, screen.named)
      const settled = settleSaying(screen)
      const turn = { ...settled.turn, calls: settled.turn.calls + 1 }
      // What it only announced since the last call is part of this stretch, not an update.
      let end = settled.entries.length
      const announced: string[] = []
      // Never words partly printed already (`part`): what is on the terminal cannot be folded.
      const fixed = settled.printed + (settled.part > 0 ? 1 : 0)
      while (end - 1 >= fixed) {
        const one = settled.entries[end - 1]
        if (one?.kind !== 'said' || one.streaming || !chatter(one.text)) break
        announced.unshift(one.text.trim())
        end--
      }
      const tail = settled.entries[end - 1]
      const before = settled.entries.slice(0, end)
      if (tail?.kind === 'tools' && end - 1 >= settled.printed) {
        const notes = [
          ...(tail.notes ?? []),
          ...announced.map((text) => ({ at: tail.calls.length, text })),
        ]
        before[end - 1] = {
          kind: 'tools',
          calls: [...tail.calls, call],
          ...(notes.length > 0 ? { notes } : {}),
        }
        return { ...settled, turn, entries: before }
      }
      const notes = announced.map((text) => ({ at: 0, text }))
      return {
        ...settled,
        turn,
        entries: [
          ...before,
          { kind: 'tools', calls: [call], ...(notes.length > 0 ? { notes } : {}) },
        ],
      }
    }
    case 'tool_result': {
      const at = screen.entries.findLastIndex(
        (entry) => entry.kind === 'tools' && entry.calls.some((call) => call.id === said.callId),
      )
      const run = screen.entries[at]
      if (at < 0 || run?.kind !== 'tools') return screen
      const was = run.calls.find((call) => call.id === said.callId) as Call
      const done: Call = {
        ...was,
        state: said.ok ? 'ok' : 'failed',
        result: said.summary ?? '',
        ended: now,
      }
      const output = { ...screen.doing?.output }
      delete output[said.callId]
      const next = {
        ...screen,
        since: now,
        doing: screen.doing ? { ...screen.doing, output } : null,
      }
      // Printed already, so it cannot be drawn again: how it went is a run of its own.
      if (at < screen.printed) return push(next, { kind: 'tools', calls: [done] })
      return replaceAt(next, at, {
        ...run,
        calls: run.calls.map((call) => (call.id === said.callId ? done : call)),
      })
    }
    case 'usage': {
      const input = (said.input ?? 0) + (said.cacheRead ?? 0) + (said.cacheWrite ?? 0)
      const output = said.output ?? 0
      if (input + output === 0) return screen
      const session = screen.status.session ?? { input: 0, output: 0 }
      return {
        ...screen,
        turn: {
          ...screen.turn,
          input: screen.turn.input + input,
          output: screen.turn.output + output,
        },
        status: {
          ...screen.status,
          session: { input: session.input + input, output: session.output + output },
        },
      }
    }
    case 'context':
      return withStatus(screen, { context: { tokens: said.tokens, percent: said.percent } })
    case 'idle':
      return ended(settleSaying(screen), 'ok', now)
    case 'turn_done':
      return ended(settleSaying(screen), said.status, now, said.reason)
    case 'failed':
      return push(ended(settleSaying(screen), 'error', now), {
        kind: 'problem',
        text: said.error,
      })
    case 'exited':
      return push(ended(settleSaying(screen), 'error', now), {
        kind: 'problem',
        text: `the agent exited${said.code === null ? '' : ` (${said.code})`}`,
      })
    case 'problem':
      return push(settleSaying(screen), { kind: 'problem', text: said.text })
    case 'compacted':
      return push(settleSaying(screen), { kind: 'note', text: 'conversation compacted' })
    case 'permission_request':
      return { ...screen, held: said.summary }
    case 'permission_resolved':
      return { ...screen, held: null }
    default:
      return screen
  }
}

/** The turn is over: how long it took and what it used, said once on a line of its own. */
function ended(
  screen: Screen,
  status: 'ok' | 'error' | 'aborted',
  now: number,
  reason?: string,
): Screen {
  if (screen.thinking === null) return { ...screen, held: null, doing: null }
  const ms = Math.max(0, now - screen.thinking)
  const { input, output, calls } = screen.turn
  // A running call the turn left is not running any more.
  const entries = screen.entries.map((entry, i) =>
    i >= screen.printed && entry.kind === 'tools' && entry.calls.some((c) => c.state === 'running')
      ? {
          ...entry,
          calls: entry.calls.map((c) =>
            c.state === 'running' ? { ...c, state: 'failed' as const, ended: now } : c,
          ),
        }
      : entry,
  )
  return push(
    {
      ...screen,
      entries,
      thinking: null,
      held: null,
      doing: null,
      since: null,
      turn: { input: 0, output: 0, calls: 0 },
      status: { ...screen.status, worked: (screen.status.worked ?? 0) + ms },
    },
    { kind: 'turn', at: now, ms, status, ...(reason ? { reason } : {}), input, output, calls },
  )
}

/**
 * What was said before, from the record, so a lane opened again reads as it did: what was sent,
 * the calls and their answers, the replies, and how each turn ended. Whose the words were the
 * record does not say, so they are drawn as nobody's in particular rather than guessed.
 */
export function replayed(screen: Screen, lines: readonly RecordLine[]): Screen {
  let next = screen
  for (const line of inOrder(lines)) {
    switch (line.type) {
      case 'sent':
        next = push(settleSaying(next), {
          kind: 'you',
          text: line.text,
          from: null,
          pending: false,
        })
        next = signalled(next, { type: 'turn_started' }, line.at)
        break
      case 'reply':
        next = signalled(next, { type: 'message', text: line.text }, line.at)
        break
      case 'tool':
        next = signalled(
          next,
          { type: 'tool_call', callId: line.id, tool: line.tool, input: line.input },
          line.at,
        )
        break
      case 'tool_result':
        next = signalled(
          next,
          {
            type: 'tool_result',
            callId: line.id,
            ok: line.ok,
            summary: line.result.slice(0, 2000),
          },
          line.at,
        )
        break
      case 'turn':
        next = signalled(
          next,
          {
            type: 'turn_done',
            status:
              line.stop === 'cancelled' ? 'aborted' : line.stop === 'end_turn' ? 'ok' : 'error',
            ...(line.reason ? { reason: line.reason } : {}),
          },
          line.at,
        )
        break
      default:
        break
    }
  }
  // A turn the record has no end for is not drawn as running: whether it is, the harness says.
  return { ...next, thinking: null, since: null, doing: null }
}

// ── Lines out ─────────────────────────────────────────────────────────────────

/** Text wrapped to a width by the cells it takes, the first line led by `lead` and the rest indented. */
export function wrapped(text: string, width: number, lead: string, leadWidth: number): string[] {
  const room = Math.max(8, width - leadWidth)
  const indent = ' '.repeat(leadWidth)
  const out: string[] = []
  for (const paragraph of printableLines(text).split('\n')) {
    const pieces = paragraph === '' ? [''] : wrapTextWithAnsi(paragraph, room)
    for (const piece of pieces) out.push(`${out.length === 0 ? lead : indent}${piece}`)
  }
  return out
}

/** One line cut to a width by its cells, with `…` where it was cut. */
function cut(text: string, width: number): string {
  if (width <= 0) return ''
  if (visibleWidth(text) <= width) return text
  return truncateToWidth(text, width, '…')
}

/** What a command has past its first line, which its title does not show. */
function moreOf(call: Call): string {
  return call.more > 0 ? ` (+${call.more} ${call.more === 1 ? 'line' : 'lines'})` : ''
}

function changes(added: number, removed: number, paint: Paint): string {
  const out: string[] = []
  if (added > 0) out.push(paint.done(`+${added}`))
  if (removed > 0) out.push(paint.bad(`−${removed}`))
  return out.join(' ')
}

function markOf(state: Call['state'] | 'mixed', paint: Paint, now: number): string {
  if (state === 'running') return paint.busy(spinner(now))
  if (state === 'failed') return paint.bad('✗')
  return paint.done('✓')
}

/** The first lines of what a call said that say anything, made text. */
function said(result: string, most: number): { shown: string[]; left: number } {
  const all = printableLines(result.replace(/\t/g, '  '))
    .split('\n')
    .map((line) => line.trimEnd())
  while (all.length > 0 && all[0]?.trim() === '') all.shift()
  while (all.length > 0 && all.at(-1)?.trim() === '') all.pop()
  return { shown: all.slice(0, most), left: Math.max(0, all.length - most) }
}

/**
 * What a call answered, as the line under it: an error as the one sentence in it a person can act
 * on (`errorSaid`), a table as how many rows of which columns (`tableSaid`), and anything else as
 * its first line that says anything. The whole is ctrl+e's.
 */
function answerLine(call: Call): string {
  return failedLines(call, 1)[0] ?? ''
}

/**
 * The first lines of what a call answered, under it: a failure that carries an envelope as the
 * one sentence in it (`errorSaid`) — the rest is the passing on of it — any other failure as its
 * first `most` lines, which for a command are the ones that say what failed; a table as how many
 * rows of which columns (`tableSaid`); and anything else as its first line.
 */
function failedLines(call: Call, most: number): string[] {
  if (call.result.trim() === '') return []
  const lines = said(call.result, most).shown
  if (call.state === 'failed') {
    const sentence = printable(errorSaid(call.result))
    return sentence !== '' && sentence !== lines[0]?.trim() ? [sentence] : lines
  }
  const table = tableIn(call.result)
  if (table) return [printable(tableSaid(table.table, table.cut))]
  return lines.slice(0, 1)
}

/** Routine calls folded to one grey line, with what failed under it, never folded away. */
function foldLines(calls: readonly Call[], width: number, paint: Paint, now: number): string[] {
  const failed = calls.filter((call) => call.state === 'failed')
  const added = calls.reduce((sum, call) => sum + call.added, 0)
  const removed = calls.reduce((sum, call) => sum + call.removed, 0)
  const start = Math.min(...calls.map((call) => call.at))
  const end = Math.max(...calls.map((call) => call.ended ?? now))
  const tail = [
    changes(added, removed, paint),
    failed.length > 0 ? paint.bad(`${failed.length} failed`) : '',
    end - start >= 1000 ? paint.hint(took(end - start)) : '',
  ].filter(Boolean)
  const after = tail.length > 0 ? ` ${paint.hint('·')} ${tail.join(paint.hint(' · '))}` : ''
  const room = width - 2 - visibleWidth(after)
  const out = [`  ${paint.hint(cut(runSummary(calls), Math.max(10, room)))}${after}`]
  for (const call of failed) {
    if (calls.length > 1)
      out.push(`    ${paint.bad('✗')} ${paint.bad(cut(call.words.did, width - 6))}`)
    for (const line of failedLines(call, 2)) out.push(`      ${paint.bad(cut(line, width - 6))}`)
  }
  return out
}

/**
 * A call that stands alone, as Claude Code draws its own: `● Name(argument)`, and under it after
 * `⎿` what it came to in words — the first line of its answer, or what it did — and, for a file
 * written, its first lines numbered.
 */
function blockLines(call: Call, width: number, paint: Paint): string[] {
  const dot = call.state === 'failed' ? paint.bad('●') : paint.done('●')
  const arg = call.words.arg ? `(${call.words.arg})` : ''
  const head = `${dot} ${paint.agent(cut(`${call.words.name}${arg}`, width - 2))}`
  const answer = answerLine(call)
  const extra = changes(call.added, call.removed, paint)
  let what: string
  if (call.kind === 'write')
    what = `Wrote ${call.added} ${call.added === 1 ? 'line' : 'lines'} to ${call.words.arg}`
  else what = answer || call.words.did
  const tone = call.state === 'failed' ? paint.bad : paint.hint
  const room = width - 4 - (extra ? visibleWidth(extra) + 1 : 0)
  const out = [
    head,
    `  ${paint.rule('⎿')} ${tone(cut(what, Math.max(10, room)))}${extra && call.kind !== 'write' ? ` ${extra}` : ''}`,
  ]
  if (call.state === 'failed' && answer) {
    for (const line of failedLines(call, 3).slice(1))
      out.push(`    ${paint.bad(cut(line, width - 4))}`)
  }
  if (call.kind === 'write' && call.state !== 'failed') {
    const digits = `${call.preview.length}`.length
    call.preview.forEach((line, i) => {
      out.push(
        `    ${paint.rule(`${i + 1}`.padStart(digits))} ${paint.hint(cut(line, width - 6 - digits))}`,
      )
    })
    if (call.added > call.preview.length)
      out.push(`    ${paint.hint(`… ${call.added - call.preview.length} more lines`)}`)
  }
  return out
}

function runLines(
  entry: Extract<Entry, { kind: 'tools' }>,
  width: number,
  paint: Paint,
  now: number,
  expanded: boolean,
): string[] {
  if (expanded) {
    // Every call laid out, and what the agent said it was about to do, where it said it.
    const out: string[] = []
    entry.calls.forEach((call, i) => {
      for (const note of entry.notes ?? []) {
        if (note.at === i) out.push(...wrapped(note.text, width, '  · ', 4).map(paint.hint))
      }
      out.push(...callLines(call, width, paint, now))
    })
    return out
  }
  // What is still running is the live line's to say (`doingLines`): here, only what finished,
  // routine work gathered into grey lines and a call that matters as a block of its own, in order.
  const calls = entry.calls.filter((call) => call.state !== 'running')
  const out: string[][] = []
  let routine: Call[] = []
  const flush = () => {
    if (routine.length > 0) out.push(foldLines(routine, width, paint, now))
    routine = []
  }
  for (const call of calls) {
    if (!standsAlone(call)) {
      routine.push(call)
      continue
    }
    flush()
    out.push(blockLines(call, width, paint))
  }
  flush()
  // A blank line between each, as between entries.
  return out.flatMap((lines, i) => (i === 0 ? lines : ['', ...lines]))
}

/** One call laid out: what it was, how long it took, what it said and what it changed. */
function callLines(call: Call, width: number, paint: Paint, now: number): string[] {
  const mark = markOf(call.state, paint, now)
  const time = call.ended !== null && call.ended - call.at >= 1000 ? took(call.ended - call.at) : ''
  const lead = call.kind === 'run' ? '$ ' : call.args.length > 0 ? '' : `${didOf(call.kind)} `
  const extra = [
    changes(call.added, call.removed, paint),
    call.more > 0 ? paint.hint(moreOf(call).trim()) : '',
    time ? paint.hint(time) : '',
  ].filter(Boolean)
  const after = extra.length > 0 ? `  ${extra.join(paint.hint(' · '))}` : ''
  const room = width - 4 - visibleWidth(after)
  const title = cut(`${lead}${call.args.length > 0 ? call.tool : call.title}`, Math.max(10, room))
  const out = [
    `  ${mark} ${call.state === 'failed' ? paint.bad(title) : paint.hint(title)}${after}`,
  ]
  // A tool of Tade's or an extension's: its whole input, a key to a line.
  for (const arg of call.args) out.push(`    ${paint.rule('·')} ${paint.hint(cut(arg, width - 6))}`)
  const tone = call.state === 'failed' ? paint.bad : paint.hint
  if (call.diff.length > 0) {
    const most = 16
    for (const line of call.diff.slice(0, most)) {
      const text = cut(`${line.sign} ${printable(line.text)}`, width - 6)
      out.push(`    ${paint.rule('│')} ${line.sign === '+' ? paint.done(text) : paint.bad(text)}`)
    }
    if (call.diff.length > most)
      out.push(`    ${paint.rule('│')} ${paint.hint(`… ${call.diff.length - most} more lines`)}`)
  } else if (call.result) {
    // A table laid out in columns, a header and its first rows; anything else as it said it.
    const table = call.state === 'failed' ? null : tableIn(call.result)
    if (table) {
      for (const line of tableLines(table.table, table.cut))
        out.push(`    ${paint.rule('│')} ${tone(cut(printable(line), width - 6))}`)
      return out
    }
    const { shown, left } = said(call.result, 8)
    for (const line of shown) out.push(`    ${paint.rule('│')} ${tone(cut(line, width - 6))}`)
    if (left > 0) out.push(`    ${paint.rule('│')} ${paint.hint(`… ${left} more lines`)}`)
  }
  return out
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/**
 * When a turn ended, as a person says it: `12:30` today, `Friday 12:30` within the week, the
 * date past that. In this machine's own time; `now` is handed in, never read.
 */
export function doneAt(at: number, now: number): string {
  const when = new Date(at)
  const today = new Date(now)
  const time = `${when.getHours()}:${`${when.getMinutes()}`.padStart(2, '0')}`
  const sameDay = when.toDateString() === today.toDateString()
  if (sameDay) return time
  if (now - at < 6 * 24 * 3_600_000) return `${DAYS[when.getDay()]} ${time}`
  return `${when.getFullYear()}-${`${when.getMonth() + 1}`.padStart(2, '0')}-${`${when.getDate()}`.padStart(2, '0')} ${time}`
}

/** The lines one entry is drawn as. */
export function entryLines(
  entry: Entry,
  width: number,
  paint: Paint,
  now: number,
  expanded = false,
  status: Status = {},
  /** A call is running, so words not read yet wait for it to end (`behindCall`). */
  behind = false,
): string[] {
  switch (entry.kind) {
    case 'banner':
      return bannerLines(entry.banner, status, width, paint)
    case 'you': {
      const out: string[] = []
      if (entry.from === 'tade')
        out.push(paint.band(` ${paint.signal('◆')} ${paint.hint('from Tade')}`, width))
      const body = wrapped(entry.text, width - 1, '❯ ', 2).map((line, i) =>
        i === 0 ? ` ${paint.you('❯')} ${paint.you(line.slice(2))}` : ` ${paint.you(line)}`,
      )
      // Where it stands, after the words: on a line of its own where it would not fit beside them.
      // Behind a running call it is read only when that ends, and ctrl+enter is how not to wait.
      const mark = entry.pending
        ? paint.hint(behind ? BEHIND_CALL : 'not read yet')
        : entry.lost
          ? paint.bad('never reached the agent')
          : ''
      const end = body.at(-1)
      if (mark && end !== undefined) {
        if (visibleWidth(end) + 3 + visibleWidth(mark) <= width)
          body[body.length - 1] = `${end} · ${mark}`
        else body.push(`   ${mark}`)
      }
      return [...out, ...body.map((line) => paint.band(line, width))]
    }
    case 'said': {
      const text = entry.text.replace(/\n+$/, '')
      const lines = text.trim() === '' ? [''] : [...markdownLines(text, width - 2, paint.colour)]
      if (entry.streaming) {
        lines[lines.length - 1] = `${lines.at(-1) ?? ''}${paint.busy('▍')}`
      }
      return lines.map((line, i) =>
        i === 0 ? `${paint.agent('●')} ${line}` : line ? `  ${line}` : '',
      )
    }
    case 'tools':
      return runLines(entry, width, paint, now, expanded)
    case 'turn': {
      // How the turn went, as a person says it: how long it worked and when it was done.
      const parts = [
        entry.status === 'aborted'
          ? `Stopped after ${took(entry.ms)}`
          : entry.status === 'error'
            ? `Ended after ${took(entry.ms)}`
            : `Worked for ${took(entry.ms)}`,
        ...(entry.calls > 0 ? [`${entry.calls} tool ${entry.calls === 1 ? 'call' : 'calls'}`] : []),
        ...(entry.input + entry.output > 0
          ? [`↑ ${count(entry.input)} ↓ ${count(entry.output)} tokens`]
          : []),
        ...(entry.at ? [`done ${doneAt(entry.at, now)}`] : []),
      ]
      const mark = entry.status === 'error' ? paint.bad('✻') : paint.busy('✻')
      const line = `${mark} ${paint.hint(parts.join(' · '))}`
      if (entry.status !== 'error') return [line]
      const why = wrapped(
        `ended in error${entry.reason ? `: ${entry.reason}` : ''}`,
        width,
        '    ',
        4,
      )
      return [line, ...why.map(paint.bad)]
    }
    case 'look':
      return lookLines(entry, width, paint, now, expanded, spinner(now))
    case 'note':
      return wrapped(entry.text, width, '· ', 2).map((line, i) =>
        i === 0 ? `${paint.hint('·')} ${paint.hint(line.slice(2))}` : paint.hint(line),
      )
    case 'problem':
      return wrapped(entry.text, width, '✗ ', 2).map((line, i) =>
        i === 0 ? `${paint.bad('✗')} ${paint.bad(line.slice(2))}` : paint.bad(line),
      )
  }
}

/**
 * Tade's mark at rest, four pixels a side: two squares on a diagonal, as the away view's favicon
 * and the splash `tade` opens with draw it (`restingMark(4)` in the CLI's `splash.ts`, held to it
 * by a test). Four rows, one for each line beside it.
 */
export const BANNER_MARK = ['    ████', '    ████', '████    ', '████    '] as const
/** The splash's shades of amber, lightest at the top (`WORDMARK_SHADES` in the window's skin). */
const MARK_SHADES = [221, 214, 214, 208] as const
/** The mark, the gap after it, and the least the words beside it need: narrower drops the mark. */
const MARK_ROOM = BANNER_MARK[0].length + 3 + 16

/** A model's name as the status says it: `opus-5-5`, not `claude-code/claude-opus-5-5`. */
function modelName(model: string): string {
  return model.replace(/^[^/]+\//, '').replace(/^claude-/, '')
}

/**
 * The banner: Tade's mark in amber, and beside it the harness, the task, what it runs on and
 * where it works. What runs on it is read off the status as it arrives, so it says only what
 * is known by the time it is printed — never a placeholder that will not be filled in.
 */
function bannerLines(banner: Banner, status: Status, width: number, paint: Paint): string[] {
  const runs = [
    status.model
      ? `${modelName(status.model)}${status.thinking ? ` · ${status.thinking}` : ''}`
      : '',
    status.account ? printable(status.account) : '',
  ].filter(Boolean)
  const words = [
    `${paint.signal('Tade')} ${paint.hint('·')} ${paint.agent(printable(banner.harness))}`,
    banner.task ? paint.you(printable(banner.task)) : '',
    runs.length > 0 ? paint.hint(runs.join(' · ')) : '',
    paint.hint(printable(banner.where)),
  ]
  const markShown = width >= MARK_ROOM
  const lead = markShown ? BANNER_MARK[0].length + 3 : 2
  const out = words.map((line, i) => {
    const mark = markShown
      ? `  ${paint.colour ? `\x1b[38;5;${MARK_SHADES[i]}m${BANNER_MARK[i]}\x1b[0m` : BANNER_MARK[i]} `
      : '  '
    return `${mark}${cut(line, Math.max(4, width - lead - 1))}`
  })
  // A line with nothing to say is left out only where no mark is drawn beside it.
  return ['', ...(markShown ? out : out.filter((_, i) => words[i] !== ''))]
}

/**
 * One entry's lines with a blank line over them, as Claude Code leaves between a message, a call
 * and its result, a folded stretch and the next update: nothing sits cramped against the next.
 * The first entry, and one that draws nothing yet, have none.
 */
function spaced(screen: Screen, at: number, width: number, paint: Paint, now: number): string[] {
  const was = screen.entries[at] as Entry
  // Words it has gone on from to write a call are whole: no mark of more to come after them.
  const entry =
    was.kind === 'said' && was.streaming && screen.doing?.next ? { ...was, streaming: false } : was
  const behind = entry.kind === 'you' && entry.pending && callRunning(screen)
  const lines = entryLines(entry, width, paint, now, screen.expanded, screen.status, behind)
  if (lines.length === 0 || at === 0) return lines
  return ['', ...lines]
}

const isChatter = (entry: Entry) => entry.kind === 'said' && !entry.streaming && chatter(entry.text)

/** Whether an entry can still change, and so is drawn again rather than printed for good. */
function moving(entry: Entry, last: boolean, working: boolean): boolean {
  if (entry.kind === 'banner') return entry.open
  // Words that only announce the next call are kept in place while the turn goes on: the call
  // that follows folds them into its stretch of work (`tool_call`).
  if (entry.kind === 'said') return entry.streaming || (last && working && chatter(entry.text))
  if (entry.kind === 'you') return entry.pending
  if (entry.kind === 'tools') {
    // The last run of a turn under way may take another call.
    return entry.calls.some((call) => call.state === 'running') || (last && working)
  }
  return lookMoves(entry)
}

export interface Frame {
  /** Lines to print for good, above everything else. */
  print: string[]
  /** How many entries that prints, counted from the first. */
  printed: number
  /** How many lines of the entry after those are printed for good too (`Screen.part`). */
  part: number
  /** The lines drawn again in place at the bottom. */
  live: string[]
  /** Where the cursor goes: on the line you type on, after what is typed. */
  cursor: { row: number; col: number }
}

/**
 * What to put on the terminal now. Everything up to the first thing still moving is printed for
 * good; the rest is drawn at the bottom, and if that would be taller than `rows` allows, the
 * oldest of it is printed for good too — a call that finishes after its line has scrolled away
 * is said again, on a line of its own.
 */
export function frame(
  screen: Screen,
  width: number,
  rows: number,
  paint: Paint,
  now: number,
): Frame {
  const footer = footerLines(screen, width, paint, now)
  const room = Math.max(footer.lines.length + 1, rows - 1)
  const working = screen.thinking !== null
  const count = screen.entries.length
  // The last entry that is more than an announcement: a run of calls before words that only
  // announce the next call is still the last, and may still take that call.
  let tail = count - 1
  while (tail > 0 && working && isChatter(screen.entries[tail] as Entry)) tail--
  let printed = screen.printed
  while (printed < count && !moving(screen.entries[printed] as Entry, printed >= tail, working))
    printed++
  // The lines of entries `from` to `to`, past those of the entry at `screen.printed` that are
  // printed already (`part`).
  const linesOf = (from: number, to: number) =>
    screen.entries.slice(from, to).flatMap((_entry, i) => {
      const lines = spaced(screen, from + i, width, paint, now)
      return from + i === screen.printed ? lines.slice(screen.part) : lines
    })
  let part = printed === screen.printed ? screen.part : 0
  let live = linesOf(printed, count)
  while (live.length + footer.lines.length > room && printed < count) {
    // Words still arriving are never printed whole: the next part of them would have nothing to
    // join, and be drawn as a reply of its own under a cursor left behind for good (`- s▍`, then
    // `● essions.html`). Their finished lines are printed, and the rest goes on growing in place.
    const entry = screen.entries[printed] as Entry
    if (entry.kind === 'said' && entry.streaming) {
      const all = spaced(screen, printed, width, paint, now)
      const over = live.length + footer.lines.length - room
      // Never its last line, which is still growing and carries the cursor.
      const cut = Math.min(part + over, all.length - 1)
      if (cut > part) {
        part = cut
        live = [...all.slice(part), ...linesOf(printed + 1, count)]
      }
      break
    }
    printed++
    part = 0
    live = linesOf(printed, count)
  }
  const partOf = (from: number) =>
    part > from ? spaced(screen, printed, width, paint, now).slice(from, part) : []
  const print =
    printed === screen.printed
      ? partOf(screen.part)
      : [...linesOf(screen.printed, printed), ...partOf(0)]
  return {
    print,
    printed,
    part,
    live: [...live, ...footer.lines],
    cursor: { row: live.length + footer.cursor, col: footer.col },
  }
}

/** The line about what it is doing now: what, for how long, and the turn's time on the right. */
function doingLines(screen: Screen, width: number, paint: Paint, now: number): [string, string] {
  if (screen.held !== null) {
    return [
      `  ${paint.waiting('◇')} ${paint.waiting(cut(`waiting for Tade to allow: ${printable(screen.held)}`, width - 4))}`,
      '',
    ]
  }
  const started = screen.thinking ?? now
  const since = screen.since ?? started
  const running = screen.entries
    .slice(screen.printed)
    .flatMap((entry) => (entry.kind === 'tools' ? entry.calls : []))
    .filter((call) => call.state === 'running')
  const last = screen.entries.at(-1)
  let what: string
  let detail = ''
  const retry = screen.doing?.retry
  if (retry) {
    what = `Retrying in ${took(Math.max(0, retry.at - now))}`
    detail = retry.error
  } else if (screen.doing?.compacting) {
    what = `Compacting the conversation · ${took(now - since)}`
  } else if (running.length > 0) {
    const call = running[0] as Call
    const others = running.length > 1 ? ` and ${running.length - 1} more` : ''
    what = `${call.words.doing}${others} · ${took(now - call.at)}`
    detail = screen.doing?.output?.[call.id] ?? ''
  } else if (screen.doing?.next) {
    what = `${printable(nextCallLine(screen.doing.next))} · ${took(now - since)}`
  } else if (last?.kind === 'said' && last.streaming) {
    what = `Answering · ${took(now - since)}`
  } else {
    what = `Thinking · ${took(now - since)}`
    detail = screen.doing?.thought ?? ''
  }
  // Escape clears the box before it stops anything (`keysForms`): said here only while it would stop.
  const typed = screen.typed.rows.some((row) => row.trim() !== '')
  const right = `turn ${took(now - started)}${typed ? '' : ' · esc stops'}`
  const room = width - 4 - visibleWidth(right) - 2
  const head = `  ${paint.busy(spinner(now))} ${paint.busy(cut(what, Math.max(10, room)))}`
  const pad = Math.max(1, width - visibleWidth(head) - visibleWidth(right))
  const line = `${head}${' '.repeat(pad)}${paint.hint(right)}`
  const said = printable(
    detail
      .split('\n')
      .filter((one) => one.trim())
      .at(-1)
      ?.trim() ?? '',
  )
  return [line, said ? `    ${paint.hint(cut(said, width - 4))}` : '']
}

/**
 * What is under the box. Inside Tade's window (`framed`) it is one line, of only what the window
 * does not say: the header over the lane already names the harness, the model, its thinking and
 * how full the context is, and the rule under the header the account and what is left of its
 * plan — so here it is the time worked, the session's tokens, a fallback (which the header cannot
 * tell from the model asked for) and the key. Attached on its own, with nothing round it, nothing
 * else says the rest, so it is two lines: who it runs as, then its figures — one cut short lost
 * the figures off its end at a lane's width.
 */
function statusLines(screen: Screen, width: number, paint: Paint, now: number): string[] {
  const s = screen.status
  const who: string[] = []
  if (!screen.framed) {
    if (s.model)
      who.push(paint.agent(`${modelName(s.model)}${s.thinking ? ` · ${s.thinking}` : ''}`))
    if (s.account) who.push(paint.hint(printable(s.account)))
  }
  if (s.fallback) who.push(paint.busy(printable(s.fallback)))
  const figures: string[] = []
  const toned = (words: string, used: number) =>
    used >= 90 ? paint.bad(words) : used >= 70 ? paint.busy(words) : paint.hint(words)
  if (!screen.framed) {
    if (s.context && (s.context.percent !== null || s.context.tokens !== null)) {
      // The tokens it holds, and how much of its window that is: on a million-token model the
      // percent alone read `0%` for a conversation of thousands.
      const pct = s.context.percent
      const held = s.context.tokens !== null ? `context ${count(s.context.tokens)}` : 'context'
      figures.push(
        pct !== null
          ? toned(`${held} · ${pct < 1 && (s.context.tokens ?? 0) > 0 ? '<1' : pct}%`, pct)
          : paint.hint(held),
      )
    }
    for (const window of s.plan ?? []) {
      const name =
        window.minutes === 300
          ? '5h'
          : window.minutes === 10080
            ? 'week'
            : window.minutes > 0
              ? `${Math.round(window.minutes / 60)}h`
              : 'plan'
      figures.push(toned(`${name} ${Math.round(window.used)}%`, window.used))
    }
  }
  const worked = (s.worked ?? 0) + (screen.thinking !== null ? now - screen.thinking : 0)
  if (worked > 0) figures.push(paint.hint(`worked ${took(worked)}`))
  if (s.session && s.session.input + s.session.output > 0) {
    figures.push(paint.hint(`↑ ${count(s.session.input)} ↓ ${count(s.session.output)} tokens`))
  }
  const sep = paint.hint(' · ')
  const key = paint.hint(screen.expanded ? 'ctrl+e folds' : 'ctrl+e unfolds')
  const line = (parts: string[], right: string) => {
    const room = width - 2 - (right ? visibleWidth(right) + 2 : 0)
    const left = `  ${cut(parts.join(sep), Math.max(10, room))}`
    if (!right) return left
    return `${left}${' '.repeat(Math.max(2, width - visibleWidth(left) - visibleWidth(right)))}${right}`
  }
  if (screen.framed) return [line([...who, ...figures], key)]
  return [line(who, ''), line(figures, key)]
}

/**
 * The keys said on the rule over the box, as the orchestrator's line says them (`view/line.ts`):
 * the most that fits first, a stretch of rule left before them so the box still reads as one.
 * Empty, what was said before is a key away (↑ walks it, ctrl+r searches it: `input.ts`). Escape
 * means one thing at a time (`listen` in `terminal.ts`): with something typed it clears it, and
 * with the box empty it stops the turn — so it is said only while there is a turn to stop. While a
 * turn runs there is a key that sends what is typed now (`sendsNow` in `terminal.ts`), where Enter
 * waits for the turn's next boundary. With the box empty and words sent not read yet, that key
 * sends those now (`Keys.hurry`), and says so first.
 */
function keysForms(busy: boolean, typed: boolean, waits = 0): string[] {
  const history = typed ? [] : ['↑ ctrl+r history']
  const last = typed ? ['esc clears'] : busy ? ['esc stops'] : []
  const said = (...keys: string[]) => ['enter sends', ...keys, ...last].join(' · ')
  if (busy && !typed && waits > 0) {
    const what = waits === 1 ? 'the waiting message' : `the ${waits} waiting messages`
    return [
      `ctrl+enter sends ${what} now · ${last.join(' · ')}`,
      `ctrl+enter sends ${what} now`,
      'ctrl+enter sends them now',
    ]
  }
  if (!busy)
    return [said('shift+enter new line', ...history), ...(typed ? [] : [said(...history), said()])]
  return [
    said('ctrl+enter or ctrl+s now', 'shift+enter new line', ...history),
    said('ctrl+enter now', 'shift+enter new line', ...history),
    ...(typed ? [] : [said('ctrl+enter now', ...history)]),
    said('ctrl+enter now'),
  ]
}

/** The keys over the box, the longest form that fits the lane's width. */
function keysOver(busy: boolean, typed: boolean, width: number, waits = 0): string {
  const forms = keysForms(busy, typed, waits)
  return forms.find((form) => visibleWidth(form) + 12 <= width) ?? (forms.at(-1) as string)
}

/** A search back through what was said, on the rule over the box, as the orchestrator's line says it. */
function searchSaid(search: { query: string; missing: boolean }): string {
  const found = search.missing ? 'nothing said like that · ' : ''
  return `search: ${search.query}▏ · ${found}ctrl+r older · enter sends · → keeps · esc`
}

/**
 * A rule the width of the lane with words on its right — the keys over the box, `↓ 2 more` under
 * it — in the rule's own tone, or amber over the box while the lane has the keyboard.
 */
function ruleWith(
  words: string,
  width: number,
  tone: (text: string) => string,
  paint: Paint,
): string {
  const said = words && visibleWidth(words) + 4 <= width ? ` ${words} ` : ''
  const run = Math.max(0, width - visibleWidth(said) - 1)
  return said ? `${tone('─'.repeat(run))}${paint.hint(said)}${tone('─')}` : tone('─'.repeat(width))
}

/**
 * The box you type in, as the orchestrator's: a rule over it that turns amber while the lane has
 * the keyboard and says the keys, the lines pi's editor laid out (`input.ts`) — growing with what
 * is typed, then scrolling — and a rule under it. A lane that has not heard a focus report yet
 * draws it lit, as a terminal of its own would: it is the only thing there is to type into.
 */
function boxLines(
  screen: Screen,
  width: number,
  paint: Paint,
): { lines: string[]; cursor: { row: number; col: number } } {
  const typed = screen.typed
  const lit = screen.focused !== false
  const tone = lit ? paint.busy : paint.rule
  const something = typed.rows.some((row) => row.trim() !== '')
  const keys = typed.search
    ? searchSaid(typed.search)
    : typed.above > 0
      ? `↑ ${typed.above} more`
      : keysOver(screen.thinking !== null, something, width, waiting(screen))
  const lines = [ruleWith(lit ? keys : '', width, tone, paint)]
  typed.rows.forEach((row, i) => {
    const lead = i === 0 ? `${paint.you('❯')} ` : '  '
    lines.push(`${lead}${selectedIn(row, typed.selected?.[i] ?? null, paint)}`)
  })
  const attached = typed.attached?.length
    ? `${typed.attached.map((name) => `▣ ${name}`).join('  ')} · go with it · ctrl+c takes off`
    : ''
  lines.push(
    ruleWith(
      typed.below > 0 ? `↓ ${typed.below} more` : attached,
      width,
      attached && typed.below === 0 ? paint.busy : paint.rule,
      paint,
    ),
  )
  return { lines, cursor: { row: 1 + typed.cursor.row, col: 2 + typed.cursor.col } }
}

/**
 * A row of what is typed, with what is selected in it in reverse video — the terminal's own
 * selection look, so it reads on any ground and with no colour at all. A selection over the line
 * break at its end takes the cell after it, so an empty line inside one is visible.
 */
function selectedIn(row: string, cells: { from: number; to: number } | null, paint: Paint): string {
  if (!cells || cells.to <= cells.from) return paint.you(row)
  const width = visibleWidth(row)
  const padded = cells.to > width ? row + ' '.repeat(cells.to - width) : row
  const before = sliceByColumn(padded, 0, cells.from)
  const under = sliceByColumn(padded, cells.from, cells.to - cells.from)
  const after = sliceByColumn(padded, cells.to, visibleWidth(padded) - cells.to)
  return `${paint.you(before)}${REVERSE}${under}${UNREVERSE}${paint.you(after)}`
}

/** Reverse video on, and off again without touching any other attribute. */
const REVERSE = '\x1b[7m'
const UNREVERSE = '\x1b[27m'

function footerLines(
  screen: Screen,
  width: number,
  paint: Paint,
  now: number,
): { lines: string[]; cursor: number; col: number } {
  // A blank line between the conversation and what is under it.
  const lines: string[] = screen.entries.length > 0 ? [''] : []
  // While a turn runs it is always two lines, said or blank, so nothing under it moves.
  if (screen.thinking !== null || screen.held !== null)
    lines.push(...doingLines(screen, width, paint, now))
  const box = boxLines(screen, width, paint)
  const cursor = lines.length + box.cursor.row
  lines.push(...box.lines)
  lines.push(...statusLines(screen, width, paint, now))
  return { lines, cursor, col: box.cursor.col }
}

/** Whether anything on screen moves by itself, so the lane redraws on a timer only then. */
export function animating(screen: Screen): boolean {
  return (
    screen.thinking !== null ||
    screen.entries
      .slice(screen.printed)
      .some(
        (entry) =>
          lookMoves(entry) ||
          (entry.kind === 'tools' && entry.calls.some((call) => call.state === 'running')),
      )
  )
}

// ── Onto the terminal ─────────────────────────────────────────────────────────

/**
 * What a frame writes, given what the last one left: only the rows that changed, inside one
 * synchronized update (DEC 2026) so a terminal that knows it shows the frame whole, and nothing
 * at all where nothing changed. Clearing the live rows and drawing them all again — ten times a
 * second, while a turn ran — was what made the lane blink and its rows jump.
 *
 * The cursor is left on the line you type on; every move is counted from where it was left.
 */
export class Painter {
  private shown: string[] = []
  private row = 0
  private col = 0

  /** The terminal was cleared, or its width changed: nothing is known to be on it. */
  reset(): void {
    this.shown = []
    this.row = 0
    this.col = 0
  }

  paint(next: Pick<Frame, 'print' | 'live' | 'cursor'>): string {
    const { print, live, cursor } = next
    let out = ''
    if (print.length > 0 || this.shown.length === 0) {
      // Lines printed for good push everything up: the live rows are all drawn again under them.
      out += `${move(-this.row)}\r`
      for (const line of print) out += `\x1b[2K${line}\r\n`
      out += live.map((line) => `\x1b[2K${line}`).join('\r\n')
      if (this.shown.length > live.length) out += '\x1b[J'
      this.row = live.length - 1
      this.col = -1
    } else {
      // Each row that changed, and no other: a row the same as before is not touched.
      const common = Math.min(live.length, this.shown.length)
      for (let i = 0; i < common; i++) {
        const was = this.shown[i] ?? ''
        const now = live[i] ?? ''
        if (now === was) continue
        // From the first cell that changed, where what is before it is the same text in the same
        // paint: a spinner turning is its own cell, not the whole row.
        const from = sameUntil(was, now)
        out += `${move(i - this.row)}\r${from.col > 0 ? `\x1b[${from.col}C` : ''}${from.rest}${from.whole ? '\x1b[K' : ''}`
        this.row = i
        this.col = -1
      }
      if (live.length > this.shown.length) {
        // Rows added at the end: a move down stops at the terminal's last row, a new line scrolls.
        out += `${move(this.shown.length - 1 - this.row)}`
        for (const line of live.slice(this.shown.length)) out += `\r\n\x1b[2K${line}`
        this.row = live.length - 1
        this.col = -1
      } else if (live.length < this.shown.length) {
        out += `${move(live.length - 1 - this.row)}\r\x1b[2K${live.at(-1) ?? ''}\x1b[J`
        this.row = live.length - 1
        this.col = -1
      }
    }
    this.shown = [...live]
    if (out !== '' || cursor.row !== this.row || cursor.col !== this.col) {
      out += `${move(cursor.row - this.row)}\r${cursor.col > 0 ? `\x1b[${cursor.col}C` : ''}`
      this.row = cursor.row
      this.col = cursor.col
    }
    return out ? `\x1b[?2026h${out}\x1b[?2026l` : ''
  }
}

/**
 * Where two drawings of a row first differ: the column, and the new row from there on, opened
 * in the paint in force at that point. Compared a character at a time with escape sequences
 * kept whole, so a change of colour is a change.
 */
export function sameUntil(was: string, now: string): { col: number; rest: string; whole: boolean } {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences are what it steps over.
  const unit = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|[\s\S]/gu
  const a = was.match(unit) ?? []
  const b = now.match(unit) ?? []
  let i = 0
  let col = 0
  let open = ''
  while (i < a.length && i < b.length && a[i] === b[i]) {
    const one = b[i] as string
    if (one.startsWith('\x1b')) open = one === '\x1b[0m' ? '' : `${open}${one}`
    else col += visibleWidth(one)
    i++
  }
  // And where they agree again at the end, in the same columns: that part is left as it is, so
  // a clock ticking over writes its figures and not the row after them.
  let end = 0
  if (visibleWidth(was) === visibleWidth(now)) {
    while (
      end < a.length - i &&
      end < b.length - i &&
      a[a.length - 1 - end] === b[b.length - 1 - end]
    )
      end++
    // Never inside a run of paint: the part left must be drawn in what it was drawn in, so the
    // part written ends where the paint is reset, or where there is no paint at all.
    const painted = b.some((one) => one.startsWith('\x1b['))
    while (end > 0 && painted && !(b[b.length - end] as string).startsWith('\x1b')) end--
  }
  const middle = b.slice(i, b.length - end).join('')
  return end > 0
    ? { col, rest: `${open}${middle}\x1b[0m`, whole: false }
    : { col, rest: `${open}${middle}`, whole: true }
}

function move(rows: number): string {
  if (rows < 0) return `\x1b[${-rows}A`
  if (rows > 0) return `\x1b[${rows}B`
  return ''
}

/** The whole screen and its scrollback cleared, for a lane that prints everything anew. */
export const CLEARED = '\x1b[2J\x1b[3J\x1b[H'

/** Lines as plain text: what a test reads. */
export function plainOf(lines: readonly string[]): string[] {
  return lines.map((line) => stripTerminalSequences(line).trimEnd())
}
