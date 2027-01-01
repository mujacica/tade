import {
  type ChannelOwner,
  fromSlack,
  mentionsIn,
  ORCH_NAMES,
  printable,
  printableLines,
  TADE,
  type Thread,
  type ThreadLine,
} from '@tade/core/pure'
import type { Hit, Target } from '../hits.ts'
import { MACHINE_TONES, type Skin, TADE_TONE, YOU_TONE } from '../skin.ts'
import { type Pointer, Row } from '../ui.ts'
import { linkTint, markdownLines, markdownTints } from '../viewer.ts'
import { widthOf } from '../width.ts'
import { ownersMarked } from './owner-marks.ts'
import { shortened, wrapWords } from './text.ts'

// The parts a message is drawn from, the same in a channel and in a thread, as a chat client draws
// them: its speaker's mark, name, tag and time on a row of their own; its words with the links and
// the names in them coloured; and the heading a day begins with, NEW at its right.
//
// Pure, like every region: no `node:` import, no clock read.

type Drawn1 = { text: string; hits: Hit[] }

/** The columns before a message's words: its mark, and the room either side of it. */
export const UNDER_NAME = 5

/** Opens a file said with words in a thread (`THREADS_ACTIONS.file`): `threads.ts` imports this file. */
export const OPEN_FILE = 'threads-file:'

/** Somebody, as a mark: a letter on their colour, grey (`tone` null) for one that is gone. */
export interface Face {
  letter: string
  tone: number | null
}

/** Who said a line: their mark, their name, and what they are, where they are not the person. */
export interface Speaker extends Face {
  name: string
  tag: string | null
  /** Tade itself, whose name is its own amber and needs no tag. */
  tade?: true
}

/** Tade's own amber, where there is one orchestrator and it has no colour of its own. */
const TADES: Face = { letter: 'T', tone: TADE_TONE }

/** The same name, the same colour, on every screen: the away view's own sum (`faceTone`). */
function toneOf(name: string): number {
  let n = 0
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) >>> 0
  return MACHINE_TONES[n % MACHINE_TONES.length] as number
}

/** An agent's mark. A thread's own agent has no name of its own, so it is `A` everywhere. */
function agentFace(id: string, name: string): Face {
  const letter = id.startsWith('here/') ? 'A' : ([...name][0] ?? '?').toUpperCase()
  return { letter, tone: toneOf(id.startsWith('here/') ? id : name) }
}

/** The mark of whoever has an id: an orchestrator's own letter and colour, or an agent's. */
export function faceOf(id: string, name: string, owners: readonly ChannelOwner[] = []): Face {
  if (id.includes('/')) return agentFace(id, name)
  return ownersMarked(owners).find((one) => one.id === id) ?? TADES
}

/** What an agent with no name of its own is called: words that say already that it is an agent. */
const NAMELESS: ReadonlySet<string> = new Set(['its agent', 'an agent', 'agent'])

/** Who said a line, called `name`; `auto` where it is an automation's own message. */
export function speakerOf(
  line: Pick<ThreadLine, 'by' | 'owner' | 'from' | 'task'>,
  thread: Pick<Thread, 'key' | 'task' | 'kind'>,
  name: string,
  owners: readonly ChannelOwner[] = [],
  auto = line.by === 'watch',
): Speaker {
  if (line.by === 'you' || line.by === 'device')
    return { name: 'You', letter: 'Y', tone: YOU_TONE, tag: null }
  if (line.by === 'agent') {
    const own = thread.key.startsWith('topic:') ? `here/${thread.key.slice(6)}` : name
    const id = line.from ?? line.task ?? thread.task ?? own
    return { name, tag: NAMELESS.has(name) ? null : 'AGENT', ...agentFace(id, name) }
  }
  if (auto) return { name, tag: 'AUTOMATION', ...agentFace(name, name) }
  const id = line.owner ?? line.from ?? TADE
  const face = faceOf(id, name, owners)
  return id === TADE
    ? { name, tag: null, tade: true, letter: face.letter, tone: face.tone }
    : { name, tag: 'ORCHESTRATOR', letter: face.letter, tone: face.tone }
}

/** A message's head: mark, name, what the speaker is, and when. The tag goes first where there is no room. */
export function headOf(row: Row, who: Speaker, when: string, target?: Target): Row {
  const { skin } = row
  row.ownerMark(who.letter, who.tone, target).space()
  const left = row.width - row.used - widthOf(when) - 3
  const tag = who.tag !== null && left - widthOf(who.tag) - 3 >= 8 ? who.tag : null
  const room = Math.max(4, left - (tag === null ? 0 : widthOf(tag) + 3))
  row.text(shortened(who.name, room), who.tade ? skin.signal : skin.you, target)
  if (tag !== null) row.space().badge(tag, target)
  return row.space(2).text(when, skin.hint, target)
}

/** An agent's or Tade's words as markdown at a width: paragraphs, lists and their gaps kept. */
function markdownRows(text: string, width: number, skin: Skin): string[] {
  const lines = markdownLines(text, width, skin)
  while (lines.length > 0 && stripped(lines[0] ?? '') === '') lines.shift()
  while (lines.length > 0 && stripped(lines.at(-1) ?? '') === '') lines.pop()
  return lines
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: colour codes are what it steps past.
const CODES = /(\x1b\[[0-9;]*m|\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\))/
export const stripped = (text: string): string =>
  text
    .split(CODES)
    .filter((_, i) => i % 2 === 0)
    .join('')
    .trim()

/** The names in words that are somebody asked or answering there, for `litWords`. */
export function namesIn(
  line: Pick<ThreadLine, 'to' | 'from'>,
  thread: Partial<Pick<Thread, 'agents' | 'answered'>>,
  called: (id: string) => string,
): ReadonlySet<string> {
  const ids = [...(line.to ?? []), ...(thread.agents ?? []), ...(thread.answered ?? [])]
  return new Set(
    ids.flatMap((id) => [
      called(id).toLowerCase(),
      id.toLowerCase(),
      ...(id.includes('/') ? [] : ORCH_NAMES),
    ]),
  )
}

/**
 * A row of words with what can be followed coloured: a typed link, and an `@name` that is somebody
 * there — a name that is nobody's stays words. Only where the row has no colour of its own yet, so
 * code and a link's own words keep theirs.
 */
export function litWords(
  row: string,
  names: ReadonlySet<string>,
  skin: Skin,
  rest: (text: string) => string = (text) => text,
): string {
  if (!skin.colour) return row
  let styled = false
  return row
    .split(CODES)
    .map((part, i) => {
      if (i % 2 === 1) {
        // biome-ignore lint/suspicious/noControlCharactersInRegex: a reset, or a colour begun.
        if (part.startsWith('\x1b[')) styled = !/^\x1b\[0?m$/.test(part)
        return part
      }
      return styled || part === '' ? part : litPart(part, names, skin, rest)
    })
    .join('')
}

function litPart(
  text: string,
  names: ReadonlySet<string>,
  skin: Skin,
  rest: (text: string) => string,
): string {
  const link = linkTint(skin)
  const found = [
    ...[...text.matchAll(/https?:\/\/[^\s<>"'`)\]]+[^\s<>"'`)\].,;:!?]/g)].map((one) => ({
      from: one.index,
      to: one.index + one[0].length,
      paint: link,
    })),
    ...mentionsIn(text)
      .filter((one) => names.has(one.name.toLowerCase()))
      .map((one) => ({ from: one.from, to: one.from + one.length, paint: skin.where })),
  ].sort((a, b) => a.from - b.from)
  let out = ''
  let at = 0
  for (const one of found) {
    if (one.from < at) continue
    if (one.from > at) out += rest(text.slice(at, one.from))
    out += one.paint(text.slice(one.from, one.to))
    at = one.to
  }
  return at < text.length ? out + rest(text.slice(at)) : out
}

/** Laying out the same message at the same width again, every frame, is wasted work. */
const laidOut = new Map<string, string[]>()

/**
 * Somebody's words as rows: the person's as they typed them, line breaks kept, and anybody else's
 * as markdown, Slack's marks read as it means them.
 */
export function wordRows(
  says: string,
  typed: boolean,
  width: number,
  names: ReadonlySet<string>,
  skin: Skin,
  rest?: (text: string) => string,
): string[] {
  const key = [width, typed, rest !== undefined, markdownTints(skin), [...names], says].join('\0')
  const hit = laidOut.get(key)
  if (hit !== undefined) return hit
  const rows = typed
    ? wrapWords(printableLines(says), width)
    : markdownRows(fromSlack(says), width, skin)
  const lit = rows.map((row) => litWords(row, names, skin, rest))
  // More than a full channel beside a full thread, each laid at two widths where it scrolls.
  if (laidOut.size > 4_000) laidOut.clear()
  laidOut.set(key, lit)
  return lit
}

/** What was said with a line's words, each by its name on a row of its own; a press opens it. */
export function fileRows(
  files: ThreadLine['files'],
  indent: number,
  width: number,
  skin: Skin,
  pointer?: Pointer,
): Drawn1[] {
  return (files ?? []).map((one) =>
    new Row(width, skin, pointer)
      .space(indent)
      .text(shortened(`▣ ${printable(one.name)}`, width - indent - 1), skin.link, {
        kind: 'action',
        name: `${OPEN_FILE}${one.id}`,
      })
      .build(),
  )
}

/** Today, Yesterday, or the day: `Sun 13 Sep`. */
export function dayOf(at: number, now: number, date: (at: number) => string): string {
  const day = (moment: number) => date(moment).split(' ').slice(0, 3).join(' ')
  const said = day(at)
  if (said === day(now)) return 'Today'
  return said === day(now - 24 * 60 * 60_000) ? 'Yesterday' : said
}

/** A moment with its day: `Today at 12:32`; the time alone where nothing here can say the day. */
export function whenOf(
  at: number,
  now: number,
  clock: (at: number) => string,
  date: ((at: number) => string) | undefined,
): string {
  return date === undefined ? clock(at) : `${dayOf(at, now, date)} at ${clock(at)}`
}

/** How something ended, where a line says so: the colour of the bar at its left. */
export function resultOf(
  line: Pick<ThreadLine, 'type' | 'says' | 'milestone'>,
): 'done' | 'bad' | null {
  if (line.milestone === 'failed' || line.milestone === 'checks-failed') return 'bad'
  if (line.milestone === 'finished' || line.milestone === 'checks-passed') return 'done'
  if (line.type === 'task_done') return 'done'
  if (line.type === 'ci_settled') return line.says.startsWith('CI passed') ? 'done' : 'bad'
  if (line.type === 'check_ran') return line.says.endsWith('passes now') ? 'done' : 'bad'
  return ['failed', 'thread_trouble'].includes(line.type) ? 'bad' : null
}

/** What marks the first thing not yet seen. */
const NEW = 'NEW'

/**
 * Where a day begins: its name at the left over a thin line. NEW stands at its right and colours
 * that line; inside a day (`day` null) it stands there alone.
 */
export function dayRows(day: string | null, fresh: boolean, width: number, skin: Skin): Drawn1[] {
  const head = new Row(width, skin).space()
  if (day !== null) head.text(printable(day), skin.you)
  if (fresh) head.right((r) => r.text(NEW, skin.signal).space())
  const line = new Row(width, skin)
    .space()
    .text('─'.repeat(Math.max(0, width - 2)), fresh ? skin.signal : skin.chrome)
  return [head.build(), line.build()]
}
