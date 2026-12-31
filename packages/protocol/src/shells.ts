import { z } from 'zod'

// A machine's terminals over `tade/1`, two ways (decided 30 Dec):
//
// - **`terminal`, on a local connection only**: a lane's raw bytes on a
//   binary channel (`open` → `opened`, `frames.ts`), drawn by the device's own
//   VT renderer, exactly as the window draws it. Local is the machine's to
//   decide — its own door, never what a device says of itself — and a machine
//   offers it to no socket from anywhere else.
// - **`shells`, from anywhere**: the drawn rows, every key and credential taken
//   out at the machine (`@tade/web`'s `screenWithoutCredentials`), followed a
//   look at a time (`follow` → `shell`, `over`), with the reads `shells` and
//   `shell lines` (`place.ts`) and one act, `shell` (`ShellAct`), through the
//   same carry, receipts and journal line as the away page's `/api/shell/act`.
//
// Creating, renaming, resizing and closing a terminal are `shell` acts under
// either: `terminal` is only how its screen travels. **The journal counts keys,
// never bytes**: a `web_did` line per act, `tool` `shell <do>`, with `keys` and
// `pasted` on typing — the line a Tade Server writes for its own terminals.
// Taking an agent's keyboard is its own act and line (`shell take`): from a
// device, an agent's screen is watched until somebody takes it, and turning
// acting off on the machine lets go of every take and ends the follows that
// held one (`over` `let go`).

/** How many bytes one act may type into a terminal: a paste, not a file (`TYPE_BOUND`). */
export const SHELL_TYPE_MOST = 16_384

/** The most one terminal may be, from a device: wider ones are drawn at this. */
export const SHELL_COLS = { least: 20, most: 500 } as const
export const SHELL_ROWS = { least: 4, most: 200 } as const

/** How many lines further back one `shell lines` read answers (`SHELL_PAGE`). */
export const SHELL_PAGE_MOST = 200

/** The most follows one socket holds at once: a split is two. */
export const SHELL_FOLLOWS_MOST = 8

const Cols = z.int().min(SHELL_COLS.least).max(SHELL_COLS.most)
const Rows = z.int().min(SHELL_ROWS.least).max(SHELL_ROWS.most)
/** A lane's name, as the machine lists it: looked up among its shells, never part of a path. */
export const ShellId = z.string().min(1).max(300)
/** When it started: an id is used again once its shell was closed. */
export const ShellSince = z.number().nonnegative()

/** One act on a terminal: the away page's own body, under `key` (`ShellActBody`). */
export const ShellAct = z.discriminatedUnion('do', [
  z.strictObject({
    do: z.literal('open'),
    project: z.string().min(1).max(200),
    /**
     * The task whose work it is opened in; empty is the project's own folder. Either way it is one
     * of the project's terminals (`<project>/terminals/<n>`), as the window's and its orchestrator's.
     */
    task: z.string().max(300),
    cols: Cols,
    rows: Rows,
  }),
  z.strictObject({
    do: z.literal('type'),
    id: ShellId,
    since: ShellSince,
    data: z.string().min(1).max(SHELL_TYPE_MOST),
    pasted: z.boolean(),
  }),
  z.strictObject({
    do: z.literal('resize'),
    id: ShellId,
    since: ShellSince,
    cols: Cols,
    rows: Rows,
  }),
  z.strictObject({ do: z.literal('close'), id: ShellId, since: ShellSince }),
  z.strictObject({
    do: z.literal('rename'),
    id: ShellId,
    since: ShellSince,
    name: z
      .string()
      .max(80)
      .regex(/^[^\p{Cc}]*$/u)
      .refine((name) => name.trim() !== ''),
  }),
  /** Take an agent's keyboard: typed into from here from now on, and written down as taken. */
  z.strictObject({ do: z.literal('take'), id: ShellId, since: ShellSince }),
  /** Give it back: watched again. */
  z.strictObject({ do: z.literal('let go'), id: ShellId, since: ShellSince }),
])
export type ShellAct = z.infer<typeof ShellAct>

/** The `shell` verb's body, as `act` carries it: the idempotency key and the act. */
export const ShellActBody = z.strictObject({
  key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  act: ShellAct,
})
export type ShellActBody = z.infer<typeof ShellActBody>

/** The verb a `shell` act goes by on `act`. */
export const SHELL_VERB = 'shell'

/** One terminal, as the `shells` read lists it (`@tade/web`'s `ShellRow`). */
export const ShellRow = z.strictObject({
  id: ShellId,
  since: ShellSince,
  project: z.string().min(1).max(200),
  /** The task it is beside; empty for a project's own. */
  task: z.string().max(300),
  name: z.string().max(300),
  /** That task's agent's own lane, its Screen: watched, typed into once taken, never closed. */
  agent: z.boolean(),
  /** Whether this device holds its keyboard now (`take`): only ever on an agent's. */
  taken: z.boolean().optional(),
})
export type ShellRow = z.infer<typeof ShellRow>

/** Why a terminal has nothing to show, for somebody reading (`SHELL_WHYS`). */
export const SHELL_WHY = ['off', 'gone', 'unread', 'let go', 'too_many'] as const
export type ShellWhyName = (typeof SHELL_WHY)[number]

/** What the `shells` read answers: the list, why there is none, and whether this device may act on them. */
export const ShellsSaid = z.strictObject({
  shells: z.array(ShellRow).max(500),
  why: z.enum(SHELL_WHY).nullable(),
  /** Acting is on at the machine, so `shell` acts are taken. */
  acts: z.boolean(),
  /** A new project terminal may be opened from this device; a Tade Server says no. */
  opens: z.boolean(),
  /**
   * How this device is shown them: `full` — a local connection, the lane's own
   * bytes on a `terminal` channel — or `cleaned`, the drawn rows with keys taken
   * out. What a device says, quietly, beside the screen.
   */
  mode: z.enum(['full', 'cleaned']),
})
export type ShellsSaid = z.infer<typeof ShellsSaid>

/** What the `shell lines` read answers: lines further back, oldest first, the first the `from`th kept. */
export const ShellLinesSaid = z.strictObject({
  why: z.enum(SHELL_WHY).nullable(),
  from: z.int().nonnegative(),
  lines: z.array(z.string()).max(SHELL_PAGE_MOST + 8),
})
export type ShellLinesSaid = z.infer<typeof ShellLinesSaid>

/**
 * One look at a terminal: what changed since the revision the device holds
 * (`@tade/web`'s `ShellFrame`). A look too large for one frame comes as several
 * of the same `rev`, all but the last with `more`; the cursor to carry on from
 * (`record:rev`) is the last one's.
 */
export const ShellLook = z.strictObject({
  record: z.string().regex(/^[\w-]{1,64}$/),
  rev: z.int().nonnegative(),
  /** How many lines there are, and which is the first this look is of. */
  all: z.int().nonnegative(),
  top: z.int().nonnegative(),
  /** What was above the screen is not what it was: what the device kept of it goes. */
  reset: z.boolean(),
  cols: z.int().positive(),
  rows: z.int().positive(),
  /** Where typing appears, as a line number and a column. */
  cursor: z.strictObject({ line: z.int(), column: z.int() }),
  /** Its program took the whole screen, so there is nothing further back. */
  own: z.boolean(),
  /** `[line, text]`: text with SGR colour, never a cursor move. */
  lines: z.array(z.tuple([z.int().nonnegative(), z.string()])),
})
export type ShellLook = z.infer<typeof ShellLook>

/** The words for each `why`, for a device that has none of its own. */
export const SHELL_WHY_SAID: Record<ShellWhyName, string> = {
  off: 'This Tade does not show its terminals here.',
  gone: 'This terminal is closed.',
  unread: 'This terminal could not be read.',
  'let go': 'Acting was turned off on the machine, so the keyboard you took was given back.',
  too_many: 'This device follows too many terminals. Close one.',
}

/** Why a server shows no terminals as rows, where it says nothing of its own. */
export const NO_SHELLS_HERE = 'this machine shows its terminals only on its own screen'

/**
 * A look as frames that each fit `room` bytes: one where it fits, otherwise
 * its lines across several of one `rev`, the screen's own fields on each. A line
 * longer than a frame on its own is cut at `room`, never dropped, so a device
 * holds every line number it was told of.
 */
export function shellParts(look: ShellLook, room: number): ShellLook[] {
  const size = (one: unknown) => new TextEncoder().encode(JSON.stringify(one)).length
  if (size(look) <= room) return [look]
  const empty = size({ ...look, lines: [] })
  const parts: ShellLook[] = []
  let lines: [number, string][] = []
  let used = empty
  for (const [at, text] of look.lines) {
    let line: [number, string] = [at, text]
    let bytes = size(line) + 1
    if (empty + bytes > room) {
      // Cut by characters until it fits: a row is SGR and text, and what is cut is its end.
      let keep = text.length
      while (keep > 0 && empty + size([at, text.slice(0, keep)]) + 1 > room)
        keep = Math.floor(keep * 0.8)
      line = [at, text.slice(0, keep)]
      bytes = size(line) + 1
    }
    if (used + bytes > room && lines.length > 0) {
      parts.push({ ...look, lines })
      lines = []
      used = empty
    }
    lines.push(line)
    used += bytes
  }
  parts.push({ ...look, lines })
  // Only the first says what was above is gone: the rest add to what it began.
  return parts.map((part, n) => (n === 0 ? part : { ...part, reset: false }))
}
