import { z } from 'zod'
import type { Did } from './acted.ts'
import { type From, Moved, NotOffered, NotThere, type Outcome, TooMuch } from './acting.ts'
import type { Admitted, Standing } from './acts.ts'
import { type Refusal, refuse } from './errors.ts'
import type { Claimed, Receipts } from './receipts.ts'
import { trusted } from './surface.ts'
import { KEY } from './verbs.ts'

// The terminals of this machine, on the Desk: a real shell in a project's
// folder or beside an agent, opened, typed into, resized, scrolled back, closed.
//
// **Real shells, and an agent's own screen.** A chat and a terminal to another
// machine are neither (`shell-lane.ts` says which lanes are): what another
// machine allows is asked of that machine. An agent's own lane is followed and
// typed into as a shell is — its Screen tab, decided 16 Dec, because a proven
// device is the terminal — and never closed from here: stopping one is `stop`.
//
// **The journal counts keys, never bytes**: a typing act's line says how many
// keys it was (`keysTyped`) and whether it was a paste, and nothing of what they
// were. Raw lane bytes are in no file, from a shell or an agent.
//
// **What a page is sent is the drawn screen, never the bytes**: the rows as the
// driver draws them, with every key and credential taken out before they leave
// (`screenWithoutCredentials`).
//
// **What a page may do is one act, asked what every act is**: built only where acting is on, `steer`, the setting read at
// the act, a trusted origin, the passkey at the public door, the key claimed
// before anything runs and a line written whatever came of it, which never has
// what was typed. It is narrower in two ways: a machine's own link is refused,
// and an act names the shell it was drawn from by when it started, so a name
// used again is never typed into by a page that still shows the one before.

/** How many bytes one act may type into a terminal: a paste, not a file. */
export const TYPE_BOUND = 16_384

/** The most one terminal may be. */
const COLS = z.int().min(20).max(500)
const ROWS = z.int().min(4).max(200)

/** How many lines further back one page may ask for. */
export const SHELL_PAGE = 200

/** A lane's name as a page sends it back: looked up among the shells, and never part of a path. */
const Id = z.string().min(1).max(300)
const Since = z.number().nonnegative()

const ShellAct = z.discriminatedUnion('do', [
  z.strictObject({
    do: z.literal('open'),
    project: z.string().min(1).max(200),
    /** The task whose work it starts in; empty is the project's own folder. The project's terminal either way. */
    task: z.string().max(300),
    cols: COLS,
    rows: ROWS,
  }),
  z.strictObject({
    do: z.literal('type'),
    id: Id,
    since: Since,
    data: z.string().min(1).max(TYPE_BOUND),
    pasted: z.boolean(),
  }),
  z.strictObject({ do: z.literal('resize'), id: Id, since: Since, cols: COLS, rows: ROWS }),
  z.strictObject({ do: z.literal('close'), id: Id, since: Since }),
  // What it is called, as the window's own Rename… calls it: a name, never a command.
  z.strictObject({
    do: z.literal('rename'),
    id: Id,
    since: Since,
    name: z
      .string()
      .max(80)
      .regex(/^[^\p{Cc}]*$/u)
      .refine((name) => name.trim() !== ''),
  }),
  // An agent's keyboard, taken from this device and given back: an agent's
  // screen is watched until somebody takes it, and the taking is a line of its own.
  z.strictObject({ do: z.literal('take'), id: Id, since: Since }),
  z.strictObject({ do: z.literal('let go'), id: Id, since: Since }),
])
export type ShellCall = z.infer<typeof ShellAct>

const ActBody = z.strictObject({ key: z.string().regex(KEY), act: ShellAct })

/** One shell, as a page lists it. */
export interface ShellRow {
  id: string
  /** When it started: an id is used again once its shell was closed. */
  since: number
  project: string
  /** The task it is beside; empty for a project's own. */
  task: string
  name: string
  /** It is that task's agent's own lane, its Screen: typed into once taken, never closed from here. */
  agent: boolean
  /** This device holds its keyboard (`take`): only ever on an agent's. */
  taken?: boolean
}

/**
 * How a device is shown a terminal: `full`, the lane's own bytes drawn by a VT
 * on the device — only at this machine's own door (`thisMachine`), never by what
 * a device says of itself — or `cleaned`, the drawn rows with keys taken out.
 */
export type ShellMode = 'full' | 'cleaned'

/** Why there is nothing to show, for somebody reading. */
export const SHELL_WHYS = {
  off: 'This Tade does not show its terminals here.',
  gone: 'This terminal is closed.',
  unread: 'This terminal could not be read.',
  'let go': 'Acting was turned off on this machine, so the keyboard you took was given back.',
} as const
export type ShellWhy = keyof typeof SHELL_WHYS

/** One look at a shell: what of it changed since the revision the page holds. */
export interface ShellFrame {
  why: null
  record: string
  rev: number
  /** How many lines there are, and which is the first this look is of. */
  all: number
  top: number
  /** What was above the screen is not what it was: what a page kept of it goes. */
  reset: boolean
  cols: number
  rows: number
  /** Where typing appears. */
  cursor: { line: number; column: number }
  /** Its program took the whole screen, so there is nothing further back. */
  own: boolean
  lines: [number, string][]
}

/** Lines further back, oldest first, the first of them the `from`th kept. */
export interface ShellLines {
  why: ShellWhy | null
  from: number
  lines: string[]
}

/** Where a page got to: which reading of the shell, and which revision of it. */
export interface ShellCursor {
  record: string
  rev: number
}

/**
 * A terminal's own bytes, for a device at this machine's own door: the screen as
 * it is drawn now, to start a VT from, then every byte after. Never sent anywhere
 * else, and never written down.
 */
export interface ShellRaw {
  /** The rows as they are drawn, with their colour, oldest first. */
  rows: string[]
  cols: number
  /** How tall it is, and where typing appears on its last `rows` lines. */
  height: number
  cursor: { line: number; column: number }
  stop(): void
}

/** The window's half of reading them. Nothing here throws: what went wrong is a `why`. */
export interface WebShells {
  /**
   * Which there are, including agents' screens marked `agent: true`; `device` is asked whether
   * it holds an agent's keyboard. Away filters agent rows out of Terminals lists and counts.
   */
  list(device?: string): readonly ShellRow[]
  /**
   * What changed since `cursor`, once something has; the whole of it for no cursor.
   * A follow by a device that took an agent's keyboard ends `let go` once acting
   * is turned off, and the keyboard with it.
   */
  follow(
    id: string,
    since: number,
    cursor: ShellCursor | null,
    signal: AbortSignal,
    device?: string,
  ): Promise<ShellFrame | { why: ShellWhy }>
  /** The lines that end before one, and a few after it for the page to meet its own by. */
  older(id: string, since: number, before: number): Promise<ShellLines>
  /** Its own bytes, for this machine's own door alone (`ShellMode` `full`); absent, none are. */
  raw?(
    id: string,
    since: number,
    bytes: (data: Uint8Array) => void,
    ended: (why: ShellWhy) => void,
  ): Promise<ShellRaw | { why: ShellWhy }>
}

/** The window's half of acting on one. Absent, there is no route. */
export interface WebShellActing {
  unlocked(): boolean
  /** Whether this machine opens a new project terminal for a device at all. */
  opens(): boolean
  /**
   * `here` is a page at this machine's own door, which is the window's own
   * keyboard: it types into an agent's screen as the window does. From anywhere
   * else an agent's keyboard is taken first (`take`), and the taking written down.
   */
  act(call: ShellCall, from: From, here?: boolean): Promise<Outcome>
}

const RECORD = /^[\w-]{1,64}$/
const NUMBER = /^\d{1,16}$/

/** Which shell a query names, or null for one that names none. */
export function shellNamed(query: URLSearchParams): { id: string; since: number } | null {
  const id = Id.safeParse(query.get('id'))
  const since = query.get('since') ?? ''
  if (!id.success || !NUMBER.test(since)) return null
  return { id: id.data, since: Number(since) }
}

/** The line a page asks for what is before, or null for what is not one. */
export function shellBefore(query: URLSearchParams): number | null {
  const said = query.get('before') ?? ''
  return NUMBER.test(said) ? Number(said) : null
}

export const shellId = (cursor: ShellCursor): string => `${cursor.record}:${cursor.rev}`

export function shellCursor(said: string | null | undefined): ShellCursor | null {
  const [record = '', rev = '', more] = (said ?? '').split(':')
  if (more !== undefined || !RECORD.test(record) || !NUMBER.test(rev)) return null
  return { record, rev: Number(rev) }
}

/** Everything one act is decided against. */
export interface Shelling extends Standing {
  shells: WebShellActing
  /** At this machine's own door (`thisMachine`): decided by the guard, never by the device. */
  here?: boolean
  receipts: Receipts
  device: string
  now: number
  request: string
}

/** What this act came to: what the device is told, and what is written down. */
export interface Shelled {
  body: Record<string, unknown> | null
  refusal: Refusal | null
  did: Did
  warning: string | null
}

/** Whether this act may go through: the setting now, and a trusted origin. */
export function admitShell(standing: Standing): Admitted {
  if (!standing.unlocked || !standing.surface.acting) {
    return { ok: false, refusal: refuse('locked'), why: 'shell act while acting is turned off' }
  }
  if (!trusted(standing.origin, standing.surface)) {
    return {
      ok: false,
      refusal: refuse('locked'),
      why: `shell act from ${standing.origin.scheme}://${standing.origin.host}, which is not a trusted origin`,
    }
  }
  return { ok: true }
}

/** Carry one act out, or say why not. `body` is whatever `readBody` produced. */
export async function carryShell(body: unknown, ctx: Shelling): Promise<Shelled> {
  const parsed = ActBody.safeParse(body)
  if (!parsed.success) return answered(ctx, 'shell', '', null, refuse('malformed'))
  const { key, act } = parsed.data
  const tool = `shell ${act.do}`
  const on = act.do === 'open' ? act.task || act.project : act.id
  const counted = act.do === 'type' ? { keys: keysTyped(act.data), pasted: act.pasted } : {}
  const said = (outcome: Outcome | null, refusal: Refusal | null, why?: string) => {
    const out = answered(ctx, tool, on, outcome, refusal, why)
    return { ...out, did: { ...out.did, ...counted } }
  }

  const allowed = admitShell(ctx)
  if (!allowed.ok) return said(null, allowed.refusal)

  // The device, the word and the whole act: kept as a digest, so what was typed is in no file.
  const bound = [ctx.device, 'shell', JSON.stringify(act)].join('\n')
  let claim: Claimed
  try {
    claim = await ctx.receipts.claim({
      key,
      bound,
      device: ctx.device,
      verb: tool,
      task: '',
      now: ctx.now,
    })
  } catch (error) {
    // Nothing ran, because the record of being about to could not be written.
    return {
      ...said(null, refuse('broke', { request: ctx.request })),
      warning: `the away view could not write down that ${tool} was asked for: ${String(error).slice(0, 200)}`,
    }
  }
  if (claim.kind === 'reused') return said(null, refuse('reused'))
  if (claim.kind === 'unsure') return said(null, refuse('unsure'))
  if (claim.kind === 'again') return said(claim.outcome, null, 'already done')
  if (claim.kind === 'running') {
    try {
      return said(await claim.outcome, null, 'already going')
    } catch (error) {
      return {
        ...said(null, refuse('unsure')),
        warning: `the away view does not know whether ${tool} was done: ${String(error).slice(0, 200)}`,
      }
    }
  }

  let outcome: Outcome
  try {
    outcome = await ctx.receipts.while(key, () =>
      ctx.shells.act(act, { how: 'remote', device: ctx.device }, ctx.here === true),
    )
  } catch (error) {
    if (error instanceof Moved) return said(null, refuse('gone', { rev: error.rev }))
    if (error instanceof NotThere) return said(null, refuse('no_such'))
    if (error instanceof NotOffered) return said(null, refuse('not_offered'))
    if (error instanceof TooMuch) return said(null, refuse('too_big'))
    return {
      ...said(null, refuse('broke', { request: ctx.request })),
      warning: `the away view could not carry out ${tool}: ${String(error).slice(0, 200)}`,
    }
  }
  await ctx.receipts.came(key, bound, outcome, ctx.now)
  return said(outcome, null, outcome.did ? 'done' : 'nothing to do')
}

// A key a terminal is sent as more than one character: CSI (`ESC [`, its
// numbers, one final byte), SS3 (`ESC O` and one), or Alt and one character.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the escape a key begins with
const ONE_KEY = /\x1b\[[0-?]*[ -/]*[@-~]|\x1bO.|\x1b[^[O]|[\s\S]/gu

/**
 * How many keys some typing was: a character each, and an arrow, a function
 * key or an Alt-letter one. A paste is counted the same way, by its characters.
 * A count and nothing else, so the journal can say how much without saying what.
 */
export function keysTyped(data: string): number {
  return data.match(ONE_KEY)?.length ?? 0
}

/** What came of it, or why not, and the line that says so: names and Tade's words alone. */
function answered(
  ctx: Shelling,
  tool: string,
  on: string,
  outcome: Outcome | null,
  refusal: Refusal | null,
  why = refusal?.error ?? '',
): Shelled {
  return {
    body: outcome ? { did: outcome.did, rev: outcome.rev, said: outcome.said } : null,
    refusal,
    did: {
      device: ctx.device,
      tool,
      task: '',
      ...(on === '' ? {} : { about: on }),
      state: outcome ? outcome.said : 'refused',
      why,
    },
    warning: null,
  }
}
