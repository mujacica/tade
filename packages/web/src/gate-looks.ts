import {
  type GateLook,
  isShotName,
  lookHead,
  lookHolds,
  looking,
  lookMark,
  lookStep,
} from '@tade/core/gate-look'
import { PICTURE_TYPES, type SaidPicture } from './handed.ts'
import { cleanText } from './screen.ts'

// What a gate is doing on a task and what each of its looks came to, as a page
// and a device are both told it (`GET /api/agent/…/looks`, `tade/1`'s `gate
// looks`): every look in a few lines, and one whole where somebody opened it.
//
// **The words are the window's own** (`@tade/core`'s `gate-look.ts`), cleaned
// here once for both: what was asked is a person's, and a point's evidence is a
// checker's, which may have read anything on a screen. A picture is named by its
// look and its file name, never by a path, and never read but where that look's
// pictures are kept (`packages/app/src/wire/gate-looks.ts`).

/** One look in a few lines: `@tade/protocol`'s `GateLookSaid`, said again as this package imports none of it. */
export interface GateLookOut {
  at: number
  gate: string
  state: 'going' | 'clear' | 'found' | 'none'
  head: string
  step: string
  holds: string
  ended: number | null
}

/** One look whole (`GateLookOpen`). */
export interface GateLookOpenOut {
  asked: string
  shots: string[]
  points: { point: string; grade: string; evidence: string; shot: string }[]
  cut: boolean
}

export interface GateLooksOut {
  looks: GateLookOut[]
  open: GateLookOpenOut | null
}

/** The window's half. */
export interface WebGateLooks {
  read(task: string, at: number | null): Promise<GateLooksOut>
  /** One of a look's pictures, or null for none. */
  picture(task: string, at: number, file: string): Promise<SaidPicture | null>
}

/** Nothing looked, or nothing here can say. */
export const noGateLooks = (): GateLooksOut => ({ looks: [], open: null })

/** Which look a page opened, or null for none; undefined where the query is not one. */
export function gateLookWanted(query: URLSearchParams): number | null | undefined {
  const keys = [...query.keys()]
  if (keys.length === 0) return null
  const at = query.get('at') ?? ''
  return keys.length === 1 && /^\d{1,15}$/.test(at) ? Number(at) : undefined
}

/** Which picture of which look a page draws, or null where it is not the shape of one. */
export function gatePictureWanted(
  at: string,
  query: URLSearchParams,
): { at: number; file: string } | null {
  const file = query.get('file') ?? ''
  return /^\d{1,15}$/.test(at) && isShotName(file) ? { at: Number(at), file } : null
}

/** The looks as they are said, and the one asked for whole, which then is said alone. */
export function gateLooksOut(
  looks: readonly GateLook[],
  at: number | null,
  known: readonly string[],
): GateLooksOut {
  const clean = (text: string, most: number) => cleanText(text, known).text.slice(0, most)
  const said = (one: GateLook): GateLookOut => ({
    at: one.at,
    gate: one.gate,
    state: lookMark(one),
    head: clean(lookHead(one), 700),
    step: looking(one) ? lookStep(one) : '',
    holds: lookHolds(one),
    ended: one.ended?.at ?? null,
  })
  if (at === null) return { looks: looks.map(said), open: null }
  const one = looks.find((each) => each.at === at)
  if (one === undefined) return noGateLooks()
  return {
    looks: [said(one)],
    open: {
      asked: clean(one.asked, 4_000),
      shots: [...one.shots],
      points: (one.ended?.points ?? []).map((point) => ({
        point: clean(point.point, 400),
        grade: point.grade,
        evidence: clean(point.evidence, 600),
        shot: point.shot,
      })),
      cut: false,
    },
  }
}

/** The picture, where it is one a page may draw. */
export const gatePicture = (picture: SaidPicture | null): SaidPicture | null =>
  picture !== null && (PICTURE_TYPES as readonly string[]).includes(picture.type) ? picture : null

/** What a page is answered: nothing where this Tade holds no half of it. */
export const gateLooksHere = async (
  task: string,
  at: number | null,
  half: WebGateLooks | undefined,
): Promise<GateLooksOut> => (await half?.read(task, at)) ?? noGateLooks()

/** The most bytes of one picture read from another machine. */
export const LOOK_PICTURE_MOST = 20 * 1024 * 1024

/** A piece of a picture as another machine said it (`GatePictureSaid`), or null for none. */
export function gatePieceIn(body: string): { type: string; bytes: number; data: Buffer } | null {
  const said = JSON.parse(body) as { type?: unknown; bytes?: unknown; data?: unknown } | null
  if (typeof said?.type !== 'string' || typeof said.data !== 'string') return null
  if (typeof said.bytes !== 'number' || !Number.isSafeInteger(said.bytes)) return null
  return { type: said.type, bytes: said.bytes, data: Buffer.from(said.data, 'base64') }
}
