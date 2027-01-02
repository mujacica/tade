import {
  byOf,
  COULD_NOT_ANSWER,
  errorSaid,
  type LastWords,
  printable,
  resultTable,
  tableLines,
  threadKind,
  toolSaid,
  wentQuiet,
} from '@tade/core/pure'
import type { HistoryItem } from '@tade/harnesses-core'
import type { Turn } from './grammar.ts'
import { unwrapped } from './headings.ts'

// What a tool answered, in its one line (`@tade/core`'s `tool-preview.ts`, which the away view's page is sent too).
export { failurePreview, PREVIEW_MAX, resultPreview } from '@tade/core/pure'

// The conversation with the orchestrator, as it happens.
//
// It used to show only finished exchanges, so for as long as the orchestrator
// was working there was nothing to see: not what you had said, not which tool
// it reached for, and — worst — not that it had failed or why. This keeps every
// step as it arrives, and `transcriptLines` lays it out like a terminal you
// can read: your words, what it did, what it answered.
//
// Pure: events in, entries out. The view wraps them to a width.

/**
 * How a tool call went. `unknown` is one that answered in a record that does
 * not say whether it worked (`HistoryItem.ok`): never drawn as ok.
 */
export type ToolState = 'running' | 'ok' | 'failed' | 'unknown'

/** Who is speaking: the model you talk to, or Tade answering from its own grammar and its own work. */
export type Speaker = 'orchestrator' | 'tade'

/** The thread a question was asked in, as the conversation of the orchestrator it went to says it. */
export interface InThread {
  /** The thread's key: what a press opens. */
  key: string
  /** Its channel as somebody reads it (`#releases`); null where that is not known, or not this orchestrator's to know. */
  channel: string | null
  /** What it is called; null where it has no name yet. */
  title: string | null
  /** The question is the one it began with. */
  fresh: boolean
}

/** What the person said in a thread, as the journal has it (`wire/thread-asked.ts`). */
export interface AskedLine {
  at: number
  text: string
  from: string
  in: InThread
}

export type Entry = EntryOf & {
  /**
   * Read back out of the harness's record (`withEarlier`) rather
   * than said here as it happened: it may have been said on any machine, so
   * another machine folding this one's lines in leaves it out.
   */
  read?: true
}

type EntryOf =
  /**
   * What was said *to* Tade, with the pictures that went along.
   *
   * `from` is who said it, as `byOf` writes it: `you` at the machine, or
   * `device <id>` from a paired device. **Never absent and never guessed**: a
   * request from a phone that read as something the person typed is the `said`
   * confusion one layer up, in the one place somebody actually reads the
   * words, and it is also what the window needs in order to say why its own
   * tools were narrowed for a few seconds.
   *
   * `waits` is a line said from away while another turn is in flight: its own
   * turn has not begun, so nothing below it answers it. It is moved to the end
   * as its turn begins (`deviceTurn`), right above what answers it.
   */
  | {
      kind: 'you'
      text: string
      images: string[]
      at: number
      from: string
      /**
       * The key of the press a device said it with (`@tade/web`'s `AskCall`),
       * so the page that sent it knows its own message when it comes back.
       */
      key?: string
      waits?: true
      /**
       * Asked in a thread, and put here as its turn began (`threadAsked`): so only what an
       * orchestrator was really asked is here, and only in the conversation of the one asked.
       */
      thread?: InThread
    }
  /** Where Tade's own grammar sent it, and why: `start · checkout/refunds`. */
  | { kind: 'routed'; text: string; at: number }
  /** Words back: the orchestrator's (markdown), or a reply from Tade itself. */
  | { kind: 'said'; text: string; streaming: boolean; by: Speaker; at: number }
  /** Something Tade itself did or noticed: opened an agent, copied a path, a warning. */
  | {
      kind: 'tade'
      text: string
      at: number
      /** How often it was said, past once (`saidAgain`). */
      times?: number
      /** The whole of what was told, where `text` is its first line: the away view's to unfold. */
      whole?: string
    }
  /** A tool it reached for, and how that went. */
  | {
      kind: 'tool'
      id: string
      tool: string
      /**
       * What it is called where whoever lent it says (`toolSaid` with its server and its
       * `title`): `tracker · Search issues`. Absent, its name is read in words.
       */
      named?: string
      /** Opened to show the whole of its answer: a table laid out, an error's full text. */
      open?: true
      /** The arguments that tell you which one: a project, a command. */
      detail: string
      /**
       * Everything it was handed, as the harness gave it — kept so the away
       * view can show a device granted an agent's bytes the call itself
       * (`@tade/web`'s `callOf` cleans it there). Absent on a line made
       * before anything kept it.
       */
      input?: unknown
      /**
       * Something you ran yourself (`ran`): its answer is the window's alone and
       * in no harness's record, so the away view carries it with the row
       * rather than asking a record for it by `id`.
       */
      yours?: true
      state: ToolState
      /** What it answered: the reason, when it failed. */
      result: string
      /** The latest thing it said while working, for tools that report progress. */
      progress: string | null
      at: number
      /**
       * When it answered, where that was seen here (`tool_done`): what its
       * duration is read from. Absent while it runs, and on a call read back out
       * of the record, which keeps no such time — never drawn as no time at all.
       */
      done?: number
    }
  /** Something went wrong, in words you can act on. */
  | {
      kind: 'problem'
      text: string
      at: number
      /** How often it was said, past once (`saidAgain`). */
      times?: number
    }
  /** Something worth asking, offered with the words to ask it: click to send. */
  | { kind: 'suggestion'; text: string; ask: string; at: number }

/** What the orchestrator did, in the terms a surface draws. */
export type ThinkerEvent =
  | { type: 'delta'; text: string }
  | { type: 'message'; text: string }
  /** It is writing a call to this tool, its words before it whole; null where it began again. */
  | { type: 'writing'; tool: string | null; named?: string }
  | { type: 'tool'; id: string; tool: string; input: unknown; named?: string }
  | { type: 'progress'; id: string; text: string }
  | { type: 'tool_done'; id: string; ok: boolean; text: string }
  /** The turn ended on this tool having said nothing after it. */
  | { type: 'quiet'; tool: string }
  | { type: 'idle' }
  /** Its conversation was summarised: nothing drawn, and what waits on it is said again. */
  | { type: 'compacted' }
  | { type: 'failed'; reason: string }
  | { type: 'error'; reason: string }
  /** Something wrong with it that is not a turn's, said whole: tools it started without. */
  | { type: 'problem'; text: string }
  | { type: 'exited'; code: number | null }

export interface Transcript {
  entries: Entry[]
  /** When the orchestrator started on what you asked, while it is still on it. */
  thinking: number | null
  /**
   * The call it is writing now, past its words: the tool, and what its lender calls it. While
   * this stands the words above are whole, though they stay `streaming` until the harness says
   * them whole — settled here, that whole was a second line, and a second reply written down.
   */
  writing?: { tool: string; named?: string } | null
  /**
   * You stopped the turn it was on, rather than it finishing.
   *
   * Kept because a stopped turn and a silent one look identical from here —
   * both end with nothing said — and only one of them is the failure this
   * conversation exists to report. Cleared the moment the next turn starts,
   * so it is never read against a turn it was not about.
   */
  stopped: boolean
  /**
   * When each of Tade's own lines was last said, kept or not, for as long as
   * saying it again would be dropped (`tadeDid`).
   */
  heard: Record<string, number>
  /**
   * How long each finished turn took, in ms, by the last line it left
   * (`turnEnded`, `turnOf`): from the moment the orchestrator was handed
   * something to the moment it went idle again. **Beside the lines, never in
   * them**: a line is known again by being the same object (`saidSince`, the
   * replies a device was told), and one remade to carry its turn would be said
   * twice. Never guessed: a turn you stopped, or one read back out of the
   * record, has none.
   */
  turns?: ReadonlyMap<Entry, number>
  /**
   * More of the conversation than is shown, in its harness's own record:
   * where to read the page before the first entry from, and whether that is
   * being read. Null when there is nothing earlier. Once an entry has fallen
   * off the top no cursor joins up, so it is `READ_FROM_END`.
   */
  earlier: { cursor: string; asking: boolean } | null
}

/** What a file a device handed over is kept under, before its own name (`wire/web-files.ts`). */
export const KEPT_AS = /^[0-9a-f]{24}-/

/** Enough to scroll back through a morning; older entries fall off the top. */
export const TRANSCRIPT_MAX = 300

/**
 * Whether the orchestrator is on a turn right now.
 *
 * Derived like an agent's own mark and remembered nowhere: it was handed
 * something and has not gone idle again, which is the whole of what its run
 * state is. There is no lane to read it off — the thing you talk to runs
 * headlessly in another process — and the entries are not it either: a tool
 * line left running is something *you* started (`ran`), and an answer still
 * on screen is a turn that ended.
 *
 * One rule because five surfaces draw it — the window's own title
 * (`titleMark`), its tab at the foot (`bottomTabs`), the room the
 * conversation is given (`conversing`), whether a frame is worth drawing
 * (`turning`) and what escape means (`escapeMeans`) — and five
 * readings of one fact drift apart.
 */
export function onATurn(transcript: Transcript): boolean {
  return transcript.thinking !== null
}

export function emptyTranscript(): Transcript {
  return { entries: [], thinking: null, stopped: false, heard: {}, earlier: null, turns: new Map() }
}

/**
 * The cursor that reads the record from its end (`Earlier`), passing over what
 * is newer than the first line shown: lines fell off the top, so no cursor the
 * record gave joins up with what is shown any more.
 */
export const READ_FROM_END = ''

function push(transcript: Transcript, entry: Entry): Transcript {
  const entries = [...transcript.entries, entry]
  // What somebody scrolled back for is kept while they are reading it: only
  // what is said now makes the oldest fall off.
  const room = Math.max(TRANSCRIPT_MAX, transcript.entries.length)
  if (entries.length <= room) return { ...transcript, entries }
  // **What fell off is still there to read**, in the record: offered again,
  // read from its end past what is still shown, so nothing said is only gone.
  return {
    ...transcript,
    entries: entries.slice(-room),
    earlier: { cursor: READ_FROM_END, asking: false },
  }
}

/**
 * The conversation as it went before what is shown, put above it.
 *
 * What was sent is taken apart again (`unwrapped`): the news that went with it
 * is said as the line Tade drew when it told it, the person's words as theirs,
 * a paired device's as the device's, and what Tade told it on its own as
 * Tade's. A message under no heading was sent as it was typed, or as Tade
 * composed it; `theirs` says which, from what the person is recorded as having
 * said, so a sentence of Tade's is never drawn as somebody's.
 *
 * A tool whose answer was never recorded is drawn as one that did not answer,
 * which is the one thing about it that is known; one whose record does not say
 * whether it worked is `unknown`, never ok.
 */
export function withEarlier(
  transcript: Transcript,
  items: readonly HistoryItem[],
  cursor: string | null,
  theirs: (text: string) => boolean,
  /** What was said in threads, which a question asked in one is told apart by. */
  asked: readonly AskedLine[] = [],
): Transcript {
  const entries: Entry[] = []
  for (const item of items) {
    if (item.kind === 'reply') {
      entries.push({
        kind: 'said',
        text: item.text,
        streaming: false,
        by: 'orchestrator',
        at: item.at,
      })
    } else if (item.kind === 'tool') {
      entries.push({
        kind: 'tool',
        id: item.id,
        tool: item.tool,
        detail: toolDetail(item.input),
        input: item.input,
        state:
          item.result === null
            ? 'failed'
            : item.ok === null
              ? 'unknown'
              : item.ok
                ? 'ok'
                : 'failed',
        // A page of history holds the start of a long answer: the window marks
        // where it stops, and the away view reads the whole when it is opened.
        result:
          item.result === null
            ? 'no answer to it was recorded'
            : item.cut
              ? `${item.result}\n…`
              : item.result,
        progress: null,
        at: item.at,
      })
    } else {
      const { news, heading, words, above } = unwrapped(item.text)
      const at = item.at
      if (news.length > 0) {
        entries.push({ kind: 'tade', text: `told the orchestrator: ${news.join('; ')}`, at })
      }
      const mine = heading === 'them' || (heading === null && theirs(words))
      const inThread = heading === 'them' ? askedAmong(asked, above, words, at) : null
      if (inThread !== null) {
        const { from, in: thread } = inThread
        entries.push({ kind: 'you', text: words, images: item.images, at, from, thread })
      } else if (mine || heading === 'away') {
        const from = mine ? 'you' : 'a paired device'
        entries.push({ kind: 'you', text: words, images: item.images, at, from })
      } else if (words.trim() !== '') {
        const first = words.trim().split('\n')[0] ?? ''
        const told = first.length > 160 ? `${first.slice(0, 159)}…` : first
        const whole = `told the orchestrator: ${words.trim()}`
        const text = `told the orchestrator: ${told}`
        entries.push({ kind: 'tade', text, at, ...(whole === text ? {} : { whole }) })
      }
    }
  }
  return {
    ...transcript,
    // Read, not said here: another machine folding this one's lines leaves these out.
    entries: [...entries.map((entry): Entry => ({ ...entry, read: true })), ...transcript.entries],
    earlier: cursor ? { cursor, asking: false } : null,
  }
}

/** Whether what was sent was said in a thread: a thread's key is over the words. */
export function saidInThread(item: HistoryItem): boolean {
  if (item.kind !== 'sent') return false
  const keys = unwrapped(item.text).above.matchAll(/\(([a-z]+:[^()\s]+)\)/g)
  return [...keys].some(([, key]) => threadKind(key ?? '') !== null)
}

/**
 * The line in a thread these words were, or null: the newest by then that said them in a thread
 * whose key Tade put over them. The key alone is looked for, never the sentence around it, and
 * words the journal has in no such thread are drawn as they always were.
 */
function askedAmong(
  asked: readonly AskedLine[],
  above: string,
  words: string,
  at: number,
): AskedLine | null {
  if (above === '') return null
  const said = words.trim()
  return (
    asked.findLast(
      (one) =>
        one.at <= at &&
        above.includes(`(${one.in.key})`) &&
        // A mention it began with said who it was for, and never went to them (`withoutMentions`).
        (one.text.trim() === said ||
          (one.text.trimStart().startsWith('@') && one.text.trim().endsWith(said))),
    ) ?? null
  )
}

/** The page before what is shown is being read. */
export function askingEarlier(transcript: Transcript): Transcript {
  return transcript.earlier
    ? { ...transcript, earlier: { ...transcript.earlier, asking: true } }
    : transcript
}

/**
 * What the orchestrator last said, as far as a yes is concerned: when, and
 * whether it asked something nobody has answered since. Null when it has said
 * nothing.
 *
 * An answer is a line of the person's that went to it. One Tade's own grammar
 * took (a `routed` line follows it) is not, and neither is the line at the very
 * end, which is the one being answered now. A reply from another machine is
 * dated when it began, and one still arriving is being said now.
 *
 * A question is a question mark that ends a word: read generously, because
 * what it decides is only whether a bare yes is held back.
 */
export function lastWords(transcript: Transcript, now: number): LastWords | null {
  const { entries } = transcript
  let at: number | null = null
  let asked = false
  let answered = false
  for (let n = entries.length - 1; n >= 0; n -= 1) {
    const entry = entries[n]
    if (entry?.kind === 'said' && entry.by === 'orchestrator') {
      at = Math.max(at ?? 0, entry.streaming ? now : entry.at)
      if (!answered && /\?(?=[\s"')\]*_`]|$)/.test(entry.text)) asked = true
    } else if (entry?.kind === 'you' && !entry.thread && n < entries.length - 1) {
      const next = entries.slice(n + 1).find((one) => one.kind !== 'tade')
      if (next?.kind !== 'routed') answered = true
    }
    if (answered && at !== null) break
  }
  return at === null ? null : { at, asked }
}

/** You said something: shown at once, before anything has answered. */
export function youSaid(
  transcript: Transcript,
  text: string,
  at: number,
  images: readonly string[] = [],
): Transcript {
  return push(
    { ...transcript, stopped: false },
    { kind: 'you', text, images: [...images], at, from: 'you' },
  )
}

/** A question asked in a thread, as the turn that hears it begins. */
export function threadAsked(
  transcript: Transcript,
  asked: Pick<AskedLine, 'text' | 'from' | 'in'>,
  at: number,
  images: readonly string[] = [],
): Transcript {
  return push(
    { ...transcript, stopped: false },
    {
      kind: 'you',
      text: asked.text,
      images: [...images],
      at,
      from: asked.from,
      thread: asked.in,
    },
  )
}

/**
 * A paired device said something: shown the same way, marked as theirs.
 *
 * **Its own function rather than a parameter on `youSaid`**, because the two
 * have different defaults and the wrong one is silent: a `from` that could be
 * left out would be left out, and the line would read as the person's. Here a
 * caller has to say which of the two doors it is.
 *
 * `byOf` writes the word, so the transcript, the journal and the projection
 * all name a device the same way — and none of them ever names it `you`.
 *
 * `sent` is the key it was pressed with and the files that went along.
 */
export function deviceSaid(
  transcript: Transcript,
  text: string,
  at: number,
  device: string,
  sent: { key?: string; images?: readonly string[] } = {},
): Transcript {
  return push(
    { ...transcript, stopped: false },
    {
      kind: 'you',
      text,
      images: [...(sent.images ?? [])],
      at,
      from: byOf({ how: 'remote', device }),
      ...(sent.key === undefined ? {} : { key: sent.key }),
      waits: true,
    },
  )
}

/**
 * A device's words are a turn now: their line goes to the end, where what
 * answers them will be, at the moment it began. One already there is left
 * where it is; one that fell off the top stays gone.
 */
export function deviceTurn(
  transcript: Transcript,
  text: string,
  at: number,
  device: string,
): Transcript {
  const from = byOf({ how: 'remote', device })
  const found = transcript.entries.findIndex(
    (entry) => entry.kind === 'you' && entry.waits && entry.from === from && entry.text === text,
  )
  const line = transcript.entries[found]
  if (line?.kind !== 'you') return transcript
  const { waits: _waits, ...begun } = line
  if (found === transcript.entries.length - 1) {
    return { ...transcript, entries: [...transcript.entries.slice(0, found), begun] }
  }
  return push(
    { ...transcript, entries: transcript.entries.filter((_, n) => n !== found) },
    { ...begun, at },
  )
}

/** The orchestrator has been handed something, and is working until it is idle again. */
export function thinking(transcript: Transcript, at: number): Transcript {
  return { ...transcript, thinking: transcript.thinking ?? at, stopped: false }
}

/**
 * You stopped the turn it was on.
 *
 * Everything it said and did up to here stays — it is what you were reading
 * when you decided to stop it — and the conversation is not ended: the next
 * thing you say carries on from exactly this point. A tool that was still
 * running never answered, and saying it is still running is the one thing
 * that would now be untrue.
 *
 * Words it was still writing are left arriving: the harness says what was
 * written of them, whole, a moment after the stop, and then goes idle. Settled
 * here, that whole was a second line. `writing` stays with them for the same moment: a sentence
 * already shown whole does not lose its last word again because you stopped what came after it.
 */
export function interrupted(transcript: Transcript): Transcript {
  return {
    ...transcript,
    thinking: null,
    stopped: true,
    entries: transcript.entries.map((entry) =>
      entry.kind === 'tool' && entry.state === 'running'
        ? { ...entry, state: 'failed', result: 'you stopped it before it answered', progress: null }
        : entry,
    ),
  }
}

/**
 * An exchange Tade finished. Its own grammar says where it sent what you said
 * and answers; free text was the orchestrator's, whose words are already here
 * as they arrived — unless it never got that far, and the reply says why.
 *
 * `busy` is whether the orchestrator's turn is still in flight. Waiting for an
 * answer gives up after a while (`askFor`'s two minutes) while the turn goes
 * on; settling it then took the spinner away mid-turn, so a long batch of tool
 * calls with no words streamed looked like a turn that had stopped. Still
 * busy, nothing is settled: its own `idle` ends it.
 */
export function fromTurn(transcript: Transcript, turn: Turn, busy = false): Transcript {
  // The brief writes itself into the conversation as it is composed, with
  // what to ask about it; its reply is the same words again.
  if (turn.intent === 'brief') {
    const since = lastYou(transcript.entries)
    if (transcript.entries.slice(since + 1).some((entry) => entry.kind === 'said'))
      return transcript
  }
  if (turn.intent === 'free') {
    if (busy) return transcript
    const since = lastYou(transcript.entries)
    // A tool line is working, not answering. Counting one as an answer is
    // exactly how a turn that ended on a tool call got through here looking
    // finished: there was something on screen, so nothing said the turn had
    // gone quiet, and a tool that worked is the most convincing possible
    // picture of a model still thinking.
    const answered = transcript.entries
      .slice(since + 1)
      .some((entry) => entry.kind === 'said' || entry.kind === 'problem')
    // Settled after whatever it adds, so the turn's length is on its last line.
    const ended = (next: Transcript) => turnEnded(movedTurn(transcript, next), turn.at)
    if (answered) return ended(transcript)
    // Handed on to the machine that owns the conversation, and answered there.
    const asked = transcript.entries[since]
    if (asked?.kind === 'you' && asked.from === 'you' && asked.key !== undefined)
      return ended(transcript)
    // You stopped it, so it saying nothing is the answer you asked for rather
    // than the silence below.
    if (transcript.stopped) return ended(transcript)
    // Nothing shown and nothing said is the silence this conversation exists
    // to prevent: say that much, at least.
    if (turn.reply.trim() === '') {
      return ended(
        push(transcript, {
          kind: 'problem',
          text: 'The orchestrator finished without saying anything.',
          at: turn.at,
        }),
      )
    }
    return ended(
      push(transcript, {
        kind: 'said',
        text: turn.reply,
        streaming: false,
        by: 'tade',
        at: turn.at,
      }),
    )
  }
  const parts: string[] = [turn.intent === 'either' ? 'yes or no' : turn.intent]
  if (turn.task) parts.push(turn.task)
  if (turn.why) parts.push(`"${turn.why}"`)
  let next = push(transcript, { kind: 'routed', text: parts.join(' · '), at: turn.at })
  if (turn.reply)
    next = push(next, {
      kind: 'said',
      text: turn.reply,
      streaming: false,
      by: 'tade',
      at: turn.at,
    })
  return next
}

/**
 * The orchestrator went idle: its turn is over, and how long it took is kept
 * against the last line it left (`turns`) — the one record of it, since the
 * moment it began (`thinking`) is let go here. Nothing is kept where nothing
 * began, where you stopped it (it did not finish; it was stopped), or where the
 * last line was read back out of the record rather than said in this turn.
 */
export function turnEnded(transcript: Transcript, at: number): Transcript {
  const began = transcript.thinking
  const settled: Transcript = { ...transcript, thinking: null, writing: null }
  if (began === null || transcript.stopped) return settled
  const last = settled.entries.at(-1)
  if (last === undefined || last.read === true || last.at < began) return settled
  return { ...settled, turns: keptTurns(settled, [[last, Math.max(0, at - began)]]) }
}

/** How long the turn that ended on this line took, in ms, where it was kept (`turnEnded`). */
export function turnOf(transcript: Transcript, entry: Entry): number | undefined {
  return transcript.turns?.get(entry)
}

/**
 * Its `idle` came first and kept the turn's length against what was then its
 * last line; a line added after it, as the same turn settles, carries it
 * instead, so the length is drawn under the whole of the turn and never above
 * its end. The line it leaves keeps nought, which no surface draws.
 */
function movedTurn(before: Transcript, after: Transcript): Transcript {
  const was = before.entries.at(-1)
  const turn = was === undefined ? undefined : turnOf(before, was)
  const last = after.entries.at(-1)
  if (after.entries.length <= before.entries.length || turn === undefined || !was || !last)
    return after
  return {
    ...after,
    turns: keptTurns(after, [
      [was, 0],
      [last, turn],
    ]),
  }
}

/** The turns kept, with these added, and none of a line no longer shown: bounded as the lines are. */
function keptTurns(transcript: Transcript, add: readonly [Entry, number][]): Map<Entry, number> {
  const shown = new Set(transcript.entries)
  const out = new Map<Entry, number>()
  for (const [entry, ms] of transcript.turns ?? []) if (shown.has(entry)) out.set(entry, ms)
  for (const [entry, ms] of add) out.set(entry, ms)
  return out
}

/** What may arrive while it writes a call and says nothing about the writing. */
const ASIDE: ReadonlySet<ThinkerEvent['type']> = new Set([
  'progress',
  'tool_done',
  'compacted',
  'problem',
])

/** One thing the orchestrator did, folded into what is shown. */
export function fromThinker(was: Transcript, event: ThinkerEvent, at: number): Transcript {
  // Whatever it does next, it is no longer writing that call; what is not its doing leaves it.
  const transcript = was.writing && !ASIDE.has(event.type) ? { ...was, writing: null } : was
  const entries = transcript.entries
  const last = entries.at(-1)
  switch (event.type) {
    case 'delta': {
      const { at: where, entry } = arriving(transcript)
      if (entry) return replaceAt(transcript, where, { ...entry, text: entry.text + event.text })
      return push(thinking(transcript, at), {
        kind: 'said',
        text: event.text,
        streaming: true,
        by: 'orchestrator',
        at,
      })
    }
    case 'message': {
      // The whole block, which is the truth about what the parts added up to.
      const { at: where, entry } = arriving(transcript)
      if (entry)
        return replaceAt(transcript, where, { ...entry, text: event.text, streaming: false })
      return push(transcript, {
        kind: 'said',
        text: event.text,
        streaming: false,
        by: 'orchestrator',
        at,
      })
    }
    case 'writing': {
      // Stopped already: what was on its way when you did is not a turn beginning.
      const { tool, named } = event
      if (was.stopped) return was
      if (tool === null) return transcript
      return { ...thinking(transcript, at), writing: { tool, ...(named ? { named } : {}) } }
    }
    case 'tool':
      return push(thinking(settleStreaming(transcript), at), {
        kind: 'tool',
        id: event.id,
        tool: event.tool,
        ...(event.named ? { named: event.named } : {}),
        detail: toolDetail(event.input),
        input: event.input,
        state: 'running',
        result: '',
        progress: null,
        at,
      })
    case 'progress':
      return updateTool(transcript, event.id, (entry) => ({ ...entry, progress: event.text }))
    case 'tool_done':
      return updateTool(transcript, event.id, (entry) => ({
        ...entry,
        state: event.ok ? 'ok' : 'failed',
        // A tool that answered with its own name said nothing worth repeating.
        result: event.text === entry.tool ? '' : event.text,
        progress: null,
        done: at,
      }))
    case 'quiet': {
      // The turn ended on a tool call and said nothing after it, which is the
      // silence this whole conversation exists to prevent: without this line
      // the spinner simply stops and the last thing on screen is a tool that
      // worked, so the person waits a while and then asks again for something
      // that already happened.
      //
      // Reported rather than answered, because only the turn that called the
      // tool knows what it said — Tade putting a "done" here would be making
      // one up, and a sentence nobody can trust is worse than silence. What
      // it can do is put the words that ask for the answer one click away,
      // rather than leaving the person to retype the question.
      const tool = toolName(event.tool)
      return suggest(
        push(settleStreaming(transcript), { kind: 'problem', text: wentQuiet(tool), at }),
        'ask it what it found',
        `you ran ${tool} and then said nothing: what did it answer, and what did you decide?`,
        at,
      )
    }
    case 'idle':
      return turnEnded(settleStreaming(transcript), at)
    case 'failed':
      return turnEnded(
        push(settleStreaming(transcript), {
          kind: 'problem',
          text: `The orchestrator stopped: ${event.reason}`,
          at,
        }),
        at,
      )
    case 'error': {
      const text = `${COULD_NOT_ANSWER}${event.reason}`
      // pi reports a refused request and then its retry of it; the same words
      // twice in a row are one problem.
      if (last?.kind === 'problem' && last.text === text) return transcript
      // Still thinking: pi may be retrying, and `idle` says when it is not.
      return push(settleStreaming(transcript), { kind: 'problem', text, at })
    }
    case 'compacted':
      return transcript
    case 'problem':
      // Its own sentence, and not "could not answer": the turn may well have
      // answered — without the tools it would have answered with. What it is
      // writing goes on above it.
      return push(transcript, { kind: 'problem', text: event.text, at })
    case 'exited': {
      const running = entries.some((entry) => entry.kind === 'tool' && entry.state === 'running')
      let next: Transcript = { ...settleStreaming(transcript), thinking: null }
      if (running) {
        next = {
          ...next,
          entries: next.entries.map((entry) =>
            entry.kind === 'tool' && entry.state === 'running'
              ? { ...entry, state: 'failed', result: 'the orchestrator stopped before it answered' }
              : entry,
          ),
        }
      }
      return next
    }
  }
}

/** Words from Tade itself, not the orchestrator: a brief, an extension's answer. */
export function said(transcript: Transcript, text: string, at: number): Transcript {
  return push(transcript, { kind: 'said', text, streaming: false, by: 'tade', at })
}

/**
 * How long a line of Tade's own has to have gone unsaid before saying it again
 * is a second line: past a status beat or two, short of anybody pressing the
 * same thing again to see whether it worked.
 */
export const REPEAT_MS = 5_000

/**
 * Something Tade did or noticed, as a line of its own.
 *
 * The same line said again soon after — a warning every poll — is not said
 * twice, and *soon* is counted from the last time it was said, kept or not, so
 * a warning that goes on is one line for as long as it goes on. It used to be
 * any of the last twelve lines, however old: the second click on something
 * that failed the same way a minute later said nothing at all, and a click
 * with no answer reads as one that did not land.
 */
export function tadeDid(transcript: Transcript, text: string, at: number): Transcript {
  const last = transcript.heard[text]
  const heard: Record<string, number> = { [text]: at }
  for (const [said, when] of Object.entries(transcript.heard)) {
    if (said !== text && at - when < REPEAT_MS) heard[said] = when
  }
  if (last !== undefined && at - last < REPEAT_MS) return { ...transcript, heard }
  return push({ ...transcript, heard }, { kind: 'tade', text, at })
}

/**
 * Something you ran yourself — an extension's action — shown as a tool line
 * like the orchestrator's, without claiming the orchestrator is thinking.
 */
export function ran(
  transcript: Transcript,
  run: { id: string; tool: string; input: unknown },
  at: number,
): Transcript {
  return push(transcript, {
    kind: 'tool',
    id: run.id,
    tool: run.tool,
    detail: toolDetail(run.input),
    input: run.input,
    yours: true,
    state: 'running',
    result: '',
    progress: null,
    at,
  })
}

/** Something went wrong outside the orchestrator: shown where you were looking for the answer. */
export function problem(transcript: Transcript, text: string, at: number): Transcript {
  return saidAgain({ ...transcript, thinking: null, writing: null }, { kind: 'problem', text, at })
}

/** How long after it was last said the same trouble is still the same one, going on. */
export const SAME_TROUBLE_MS = 60 * 60_000

/** `tadeDid` for what went wrong: said again past `REPEAT_MS`, it is counted on its one line. */
export function tadeTrouble(transcript: Transcript, text: string, at: number): Transcript {
  const after = tadeDid(transcript, text, at)
  return after.entries === transcript.entries
    ? after
    : saidAgain({ ...transcript, heard: after.heard }, { kind: 'tade', text, at })
}

/**
 * Trouble, as one line however often it comes back: the line goes to the end, where it is seen,
 * with how often it was said. Something you said since starts it over, since the line above
 * belongs to what you asked then.
 */
function saidAgain(
  transcript: Transcript,
  entry: Extract<Entry, { kind: 'tade' | 'problem' }>,
): Transcript {
  const found = transcript.entries.findLastIndex(
    (one) => one.kind === entry.kind && one.text === entry.text,
  )
  const was = transcript.entries[found]
  if (
    (was?.kind !== 'problem' && was?.kind !== 'tade') ||
    was.read === true ||
    entry.at - was.at >= SAME_TROUBLE_MS ||
    found < lastYou(transcript.entries) ||
    // The turn that ended on it is told by that line.
    turnOf(transcript, was) !== undefined
  )
    return push(transcript, entry)
  return push(
    { ...transcript, entries: transcript.entries.filter((_, n) => n !== found) },
    { ...entry, times: (was.times ?? 1) + 1 },
  )
}

/** A line of Tade's own in words, with how often it was said where that is more than once. */
export function timesSaid(entry: Extract<Entry, { kind: 'tade' | 'problem' }>): string {
  return entry.times === undefined ? entry.text : `${entry.text} (${entry.times} times)`
}

/** Offer something worth asking, with the words that ask it. */
export function suggest(transcript: Transcript, text: string, ask: string, at: number): Transcript {
  return push(transcript, { kind: 'suggestion', text, ask, at })
}

/**
 * The few arguments that say which thing a tool was used on, as a short line:
 * `tade · "pnpm test"`. Long values are cut, and structure is not repeated.
 */
export function toolDetail(input: unknown): string {
  if (!input || typeof input !== 'object') return ''
  const parts: string[] = []
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (parts.length >= 3) break
    if (typeof value === 'string' && value.trim() !== '') {
      // Made text before it is measured, or a cut lands inside an escape.
      const flat = printable(value).replace(/\s+/g, ' ').trim()
      const cut = flat.length > 48 ? `${flat.slice(0, 47)}…` : flat
      parts.push(/\s/.test(cut) || key === 'command' ? `"${cut}"` : cut)
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      parts.push(`${key} ${value}`)
    }
  }
  return parts.join(' · ')
}

/**
 * A tool's name the way it reads: `tade_terminal_run` is "terminal run", and a
 * server's tool says whose it is, `mcp_tracker_search_issues` "tracker · search
 * issues" (`toolSaid`).
 */
export function toolName(tool: string): string {
  return toolSaid(tool)
}

/** A tool line's name as drawn: what its lender calls it, or its name in words. */
export function toolNamed(entry: { tool: string; named?: string }): string {
  return entry.named ?? toolName(entry.tool)
}

/** A tool line opened or closed, by its id: what pressing its `more` does. */
export function toolOpened(transcript: Transcript, id: string): Transcript {
  return updateTool(transcript, id, (entry) => {
    const { open: _open, ...closed } = entry
    return entry.open ? closed : { ...entry, open: true }
  })
}

/**
 * What a tool line shows opened, past its one line: a table laid out, or the
 * whole of an error whose line is only the sentence in it. Empty where the line
 * already says all there is.
 */
export function toolMore(entry: { tool: string; state: ToolState; result: string }): string[] {
  if (entry.result.trim() === '') return []
  if (entry.state === 'failed') {
    const whole = entry.result.trim()
    return errorSaid(whole) === whole ? [] : whole.split('\n')
  }
  if (entry.state === 'running') return []
  const found = resultTable(entry.result, entry.tool)
  return found ? tableLines(found.table, found.cut) : []
}

function lastYou(entries: readonly Entry[]): number {
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i]?.kind === 'you') return i
  return -1
}

function replaceAt(transcript: Transcript, at: number, entry: Entry): Transcript {
  const entries = [...transcript.entries]
  entries[at] = entry
  return { ...transcript, entries }
}

/**
 * The words still being written, wherever they are: not always the last line, since you, a device
 * or Tade may say something under them meanwhile, and that neither cuts them in two nor ends them.
 */
function arriving(transcript: Transcript): {
  at: number
  entry: Extract<Entry, { kind: 'said' }> | null
} {
  const at = transcript.entries.findLastIndex((entry) => entry.kind === 'said' && entry.streaming)
  const entry = transcript.entries[at]
  return { at, entry: entry?.kind === 'said' ? entry : null }
}

function settleStreaming(transcript: Transcript): Transcript {
  const { at, entry } = arriving(transcript)
  return entry ? replaceAt(transcript, at, { ...entry, streaming: false }) : transcript
}

function updateTool(
  transcript: Transcript,
  id: string,
  change: (entry: Extract<Entry, { kind: 'tool' }>) => Entry,
): Transcript {
  let found = false
  const entries = transcript.entries.map((entry) => {
    if (found || entry.kind !== 'tool' || entry.id !== id) return entry
    found = true
    return change(entry)
  })
  return found ? { ...transcript, entries } : transcript
}
