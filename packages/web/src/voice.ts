import type { IncomingMessage } from 'node:http'
import { z } from 'zod'
import type { Did } from './acted.ts'
import type { From } from './acting.ts'
import type { Standing } from './acts.ts'
import { type Refusal, refuse } from './errors.ts'
import { readBody } from './request.ts'
import { trusted } from './surface.ts'

// Something said out loud on the Desk, turned into words by this machine's own
// transcriber and handed back to be read.
//
// **Hearing starts nothing.** The words go back into the box they were spoken
// into, and only sending that box says them to Tade. So this asks what handing
// a file over asks (`handed.ts`) — the setting now, a trusted origin, `ask` —
// and has no receipt: the same clip sent again is heard again, and no more.
//
// The clip is kept for as long as hearing it takes, and neither it nor its
// words are ever in a line: only how long it was.

/** The longest that is listened to, as at the machine's own keyboard. */
export const VOICE_MS = 120_000
/** A clip is mono, sixteen bits, at this rate: what every transcriber here reads. */
export const VOICE_RATE = 16_000
const HEADER = 44
const VOICE_BYTES = HEADER + (VOICE_MS / 1_000) * VOICE_RATE * 2
/** The most one body may be: a whole clip in base64. */
export const VOICE_BODY_MAX = Math.ceil((VOICE_BYTES * 4) / 3) + 4_096

const VoiceBody = z.strictObject({
  data: z
    .string()
    .min(1)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
})

/** Whether this machine can hear, and why not. */
export interface VoiceStanding {
  ready: boolean
  why: string
}

/** The window's half: its own transcriber. Absent, nothing is heard here. */
export interface WebVoice {
  standing(): Promise<VoiceStanding>
  /** The words of one clip, or why there are none. Never throws. */
  hear(
    clip: { bytes: Buffer; durationMs: number },
    from: From,
    signal: AbortSignal,
  ): Promise<{ words: string; why: string }>
}

export const NO_VOICE: VoiceStanding = {
  ready: false,
  why: 'This Tade does not listen to this page.',
}

/** How long a clip is, or null where it is not one of ours: mono, sixteen bits, our rate. */
export function clipLength(bytes: Buffer): number | null {
  if (bytes.length <= HEADER) return null
  const words = (at: number) => bytes.toString('latin1', at, at + 4)
  if (words(0) !== 'RIFF' || words(8) !== 'WAVE' || words(12) !== 'fmt ') return null
  if (words(36) !== 'data' || bytes.readUInt32LE(40) !== bytes.length - HEADER) return null
  const [format, channels] = [bytes.readUInt16LE(20), bytes.readUInt16LE(22)]
  const [rate, bits] = [bytes.readUInt32LE(24), bytes.readUInt16LE(34)]
  if (format !== 1 || channels !== 1 || rate !== VOICE_RATE || bits !== 16) return null
  return Math.round(((bytes.length - HEADER) / 2 / VOICE_RATE) * 1_000)
}

export interface Hearing extends Standing {
  voice: WebVoice
  device: string
  /** Whether it is another machine's link, which says nothing here. */
  owner: boolean
  request: string
}

/** What hearing one came to: the words, and the line it is written down as. */
export interface Heard {
  body: Record<string, unknown> | null
  refusal: Refusal | null
  did: Did
  warning: string | null
}

/** Read one clip off a request and hear it, or say why not. */
export async function carryVoice(
  req: IncomingMessage,
  ctx: Hearing,
  signal: AbortSignal,
): Promise<Heard> {
  // Before the body is read: five megabytes nobody may hand over are not worth reading.
  if (!ctx.unlocked || !ctx.surface.talking) return no(ctx, refuse('locked'))
  if (!trusted(ctx.origin, ctx.surface)) return no(ctx, refuse('locked'))
  if (ctx.owner) return no(ctx, refuse('out_of_scope'))
  const got = await readBody(req, VOICE_BODY_MAX)
  if (!got.read) return no(ctx, got.refusal)
  const read = VoiceBody.safeParse(got.body)
  if (!read.success) return no(ctx, refuse('malformed'))
  const bytes = Buffer.from(read.data.data, 'base64')
  if (bytes.length > VOICE_BYTES) return no(ctx, refuse('too_big'))
  const durationMs = clipLength(bytes)
  if (durationMs === null) return no(ctx, refuse('malformed'))
  const heard = await ctx.voice.hear(
    { bytes, durationMs },
    { how: 'remote', device: ctx.device },
    signal,
  )
  return {
    body: { ...heard },
    refusal: null,
    did: {
      device: ctx.device,
      tool: 'voice',
      task: '',
      state: `heard ${Math.round(durationMs / 1_000)} seconds`,
      why: heard.words === '' ? 'no words' : 'done',
    },
    warning: null,
  }
}

function no(ctx: Hearing, refusal: Refusal): Heard {
  return {
    body: null,
    refusal,
    did: { device: ctx.device, tool: 'voice', task: '', state: 'refused', why: refusal.error },
    warning: null,
  }
}
