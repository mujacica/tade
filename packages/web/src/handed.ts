import type { IncomingMessage } from 'node:http'
import { z } from 'zod'
import type { Did } from './acted.ts'
import { NotThere, OutOfScope, TooMuch } from './acting.ts'
import type { Standing } from './acts.ts'
import { FILE_BYTES, FILE_ID, type WebAsking } from './asking.ts'
import { DevicesUnread } from './devices.ts'
import { type Refusal, refuse, refuseUnread } from './errors.ts'
import { readBody } from './request.ts'
import { trusted } from './surface.ts'

// A picture or a file a device hands Tade, for the message that will name it
// (`AskCall.files`) — and a picture said earlier, handed back to be drawn.
//
// **Handing one over starts nothing.** It is kept (`WebAsking.keep`) and
// answered with an id; the words that go with it are a message like any other,
// through the same gate, and no file is read by anything until one names it.
//
// The same layers as a message: the setting read now and the origin asked
// again. No receipt, because an id is the file's own content (`web-files.ts`):
// the same one sent again after a lost signal is the same id and one file.

/** The most one body may be: a whole file in base64, and its name. */
export const FILE_BODY_MAX = Math.ceil((FILE_BYTES * 4) / 3) + 4_096

const FileBody = z.strictObject({
  name: z.string().min(1).max(200),
  /** The bytes, as base64 with no line breaks in it. */
  data: z
    .string()
    .min(1)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
})

/** A picture as the window reads it back: its kind, and the bytes. */
export interface SaidPicture {
  type: string
  bytes: Buffer
}

/** What a picture may be sent as: what a page draws, and nothing a browser could run. */
export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const

/** The window's half of handing one back: by the id on its row, looked up in the conversation. */
export type WebSaidPicture = (id: string) => Promise<SaidPicture | null>

/** A file said with words in a thread that is no picture, by its id: its name, and the bytes. */
export type WebSaidFile = (id: string) => Promise<{ name: string; bytes: Buffer } | null>

export interface Handing extends Standing {
  asking: WebAsking
  device: string
  request: string
}

/** What handing one over came to: the answer, and the line it is written down as. */
export interface Handed {
  body: Record<string, unknown> | null
  refusal: Refusal | null
  did: Did
  warning: string | null
}

/** Read one file off a request and keep it, or say why not. */
export async function carryFile(req: IncomingMessage, ctx: Handing): Promise<Handed> {
  const asking = ctx.asking
  if (asking.keep === undefined) return no(ctx, refuse('no_such'))
  // Before the body is read: ten megabytes nobody may hand over are not worth reading.
  if (!ctx.unlocked || !ctx.surface.talking) return no(ctx, refuse('locked'))
  if (!trusted(ctx.origin, ctx.surface)) return no(ctx, refuse('locked'))
  const got = await readBody(req, FILE_BODY_MAX)
  if (!got.read) return no(ctx, got.refusal)
  const read = FileBody.safeParse(got.body)
  if (!read.success) return no(ctx, refuse('malformed'))
  const bytes = Buffer.from(read.data.data, 'base64')
  if (bytes.length > FILE_BYTES) return no(ctx, refuse('too_big'))
  try {
    const id = await asking.keep(
      { name: read.data.name, bytes },
      { how: 'remote', device: ctx.device },
    )
    // Its size and never its name, which is the person's own words.
    return {
      body: { id },
      refusal: null,
      did: {
        device: ctx.device,
        tool: 'file',
        task: '',
        state: `handed over ${bytes.length} bytes`,
        why: 'done',
      },
      warning: null,
    }
  } catch (error) {
    if (error instanceof TooMuch) return no(ctx, refuse('too_big'))
    if (error instanceof OutOfScope) return no(ctx, refuse('out_of_scope'))
    if (error instanceof DevicesUnread) return no(ctx, refuseUnread())
    if (error instanceof NotThere) return no(ctx, refuse('no_such'))
    return {
      ...no(ctx, refuse('broke', { request: ctx.request })),
      warning: `the away view could not keep a file a device handed over: ${String(error).slice(0, 200)}`,
    }
  }
}

function no(ctx: Handing, refusal: Refusal): Handed {
  return {
    body: null,
    refusal,
    did: { device: ctx.device, tool: 'file', task: '', state: 'refused', why: refusal.error },
    warning: null,
  }
}

/** The picture an id names, or null where there is none to draw. */
export async function pictureHere(
  id: string,
  said: WebSaidPicture | undefined,
): Promise<SaidPicture | null> {
  // The shape a row's id has, or a thread's file, so a path is never even asked about.
  if (said === undefined || !(/^\d{1,15}-\d{1,6}-\d{1,4}$/.test(id) || FILE_ID.test(id)))
    return null
  const found = await said(id)
  if (found === null || !(PICTURE_TYPES as readonly string[]).includes(found.type)) return null
  return found
}

/** The file an id names, to be saved and never drawn, or null where there is none. */
export async function fileHere(
  id: string,
  said: WebSaidFile | undefined,
): Promise<{ name: string; bytes: Buffer } | null> {
  return said === undefined || !FILE_ID.test(id) ? null : said(id)
}
