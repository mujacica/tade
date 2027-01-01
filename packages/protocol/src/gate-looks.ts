import { z } from 'zod'
import { ATTACHMENT_PIECE } from './attachments.ts'

// What a gate is doing on a finished task, and what each of its looks came to
// (capability `gateLooks`): the `gate looks` and `gate picture` reads, and the
// answers the away view's page draws an agent from (`/api/agent/…/looks`).
//
// **The words are the machine's.** A device draws `head`, `step`, `holds` and the
// points as they come, so every surface says the same; it counts `at` up to now
// by itself, and only while `state` is `going`.
//
// **A list is light and one look is whole.** `gate looks` with no query answers
// every look kept (`GATE_LOOKS_MOST`), oldest first, each a few lines. With
// `at=<its at>` it answers that one alone with `open`: what was asked, the
// pictures so far, and each point with its verdict. Asked when somebody opens it,
// and again while it goes on.
//
// **Where it stands is a rule.** A look belongs after the turn it began in and
// before the next one, and stays there. At the end while there is no next turn.
//
// **A look lost to a restart is not `going`**: its `head` says it was stopped.
//
// Nothing here is a command, and no path is in it: a picture is asked for by its
// look and its file name, and looked up where that look's pictures are kept.

/** The looks one task keeps (`LOOKS_MOST`). */
export const GATE_LOOKS_MOST = 20

const Words = (most: number) => z.string().max(most)

/** One look: what it is doing, or its result in a line. */
export const GateLookSaid = z.strictObject({
  /** When it was asked for, in milliseconds: its name in a read, its place in the conversation, and what its time is counted from. */
  at: z.int().nonnegative(),
  /** The gate's own name: `done-gate`. */
  gate: Words(60),
  /**
   * How it is marked, never by colour alone: `going`; `clear`, every point done; `found`, something
   * is wrong; `none`, everything else: it could not look, could not tell, or was stopped.
   */
  state: z.enum(['going', 'clear', 'found', 'none']),
  /** Its first line, always there: `Done-gate is checking this work`, or what it came to and who decides. */
  head: Words(700),
  /** The step it is on, with a count only where there is one; empty once it is over. Its time goes after it. */
  step: Words(120),
  /** What it means for the task while it goes on; empty otherwise. */
  holds: Words(200),
  /** When it ended, in milliseconds; null while it goes on and where it was stopped. */
  ended: z.int().nonnegative().nullable(),
})
export type GateLookSaid = z.infer<typeof GateLookSaid>

/** One thing asked, and what the look made of it. */
export const GatePointSaid = z.strictObject({
  point: Words(400),
  /** `done`, `not done`, `looks wrong` or `can't tell`. */
  grade: Words(20),
  evidence: Words(600),
  /** The picture it is about, one of `shots`; empty for none. */
  shot: Words(200),
})

/** One look opened. */
export const GateLookOpen = z.strictObject({
  /** What it checks against, in the person's words; empty where nothing was kept. */
  asked: Words(4_000),
  /** The pictures so far, by file name, in the order they were taken: what a `gate picture` read takes. */
  shots: z.array(Words(200)).max(60),
  /** Each point with its verdict; none until it ends. */
  points: z.array(GatePointSaid).max(12),
  /** Whether some of its words did not fit one answer. */
  cut: z.boolean(),
})
export type GateLookOpen = z.infer<typeof GateLookOpen>

/** A `gate looks` answer. A task no gate looked at answers no looks, never an error. */
export const GateLooksSaid = z.strictObject({
  /** Oldest first; the one asked for alone, where one was. */
  looks: z.array(GateLookSaid).max(GATE_LOOKS_MOST),
  /** The one asked for, whole; null where none was, or none of that `at` is kept. */
  open: GateLookOpen.nullable(),
})
export type GateLooksSaid = z.infer<typeof GateLooksSaid>

interface Ask {
  task: string
  query: string
  n: number | null
}

const TASK = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/
const AT = /^\d{1,15}$/

/** An ask's query, where it says each of `known` at most once and nothing else. */
function fields(ask: Ask, known: readonly string[]): URLSearchParams | null {
  if (ask.n !== null || !TASK.test(ask.task)) return null
  const query = new URLSearchParams(ask.query)
  const keys = [...query.keys()]
  return new Set(keys).size === keys.length && keys.every((key) => known.includes(key))
    ? query
    : null
}

/** What a `gate looks` read asks: `task` the task, the query empty or `at=…`. */
export function gateLooksAsked(ask: Ask): { task: string; at: number | null } | null {
  const query = fields(ask, ['at'])
  if (query === null) return null
  const at = query.get('at')
  if (at === null) return { task: ask.task, at: null }
  return AT.test(at) ? { task: ask.task, at: Number(at) } : null
}

/** What a `gate picture` read asks. */
export interface GatePictureWanted {
  task: string
  at: number
  file: string
  size: 'thumb' | 'whole'
  from: number
}

/** `at=…&file=…`, with `size=thumb` (the default) or `size=whole&from=N`, as an `attachment` read's. */
export function gatePictureAsked(ask: Ask): GatePictureWanted | null {
  const query = fields(ask, ['at', 'file', 'size', 'from'])
  if (query === null) return null
  const at = query.get('at') ?? ''
  const file = query.get('file') ?? ''
  const size = query.get('size') ?? 'thumb'
  const from = query.get('from') ?? '0'
  if (!AT.test(at) || file === '' || file.length > 200 || /[/\\]|\.\./.test(file)) return null
  if ((size !== 'thumb' && size !== 'whole') || !/^\d{1,12}$/.test(from)) return null
  if (size === 'thumb' && from !== '0') return null
  return { task: ask.task, at: Number(at), file, size, from: Number(from) }
}

/** A `gate picture` answer: a piece of the picture as base64, or why there is none. */
export const GatePictureSaid = z.strictObject({
  at: z.int().nonnegative(),
  file: Words(200),
  size: z.enum(['thumb', 'whole']),
  /** `image/png`, `image/jpeg` or `image/webp`; null where there is none. */
  type: Words(40).nullable(),
  /** Where this piece begins in the picture's bytes; always 0 for a small one. */
  from: z.int().nonnegative(),
  /** How many bytes the picture is: ask again from `from` and this piece's length until there. */
  bytes: z.int().nonnegative(),
  data: z.string().max(Math.ceil((ATTACHMENT_PIECE * 4) / 3) + 4),
  /** Its pixels, where the machine knows them. */
  width: z.int().positive().nullable(),
  height: z.int().positive().nullable(),
  /** `gone`: not kept, or never one of that look's. `unread`: it could not be read now. */
  why: z.enum(['gone', 'unread']).nullable(),
})
export type GatePictureSaid = z.infer<typeof GatePictureSaid>

/** The answer for a picture, or for none. */
export function gatePictureOf(
  wanted: GatePictureWanted,
  picture: {
    type: string
    bytes: Uint8Array
    width?: number | null
    height?: number | null
  } | null,
  why: 'gone' | 'unread' = 'gone',
): GatePictureSaid {
  const { at, file, size, from } = wanted
  if (picture === null)
    return { at, file, size, type: null, from, bytes: 0, data: '', width: null, height: null, why }
  const piece = picture.bytes.subarray(from, from + ATTACHMENT_PIECE)
  return {
    at,
    file,
    size,
    type: picture.type,
    from: Math.min(from, picture.bytes.length),
    bytes: picture.bytes.length,
    data: Buffer.from(piece).toString('base64'),
    width: picture.width ?? null,
    height: picture.height ?? null,
    why: null,
  }
}
