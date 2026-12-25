import { randomBytes } from 'node:crypto'
import { appendFile, chmod, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SHARES_MOST, shareUntil } from '@tade/core/pure'

// A share handed to a person on this server (roam P6, its server half): the
// owner of a linked laptop picks somebody who uses the server, and one of that
// laptop's shares (`hub.ts`'s `sharesPut`) shows in their Shared with you.
//
// **A pick is a person, never a link.** It carries no token: the person reads
// it through their own signed-in desk, and only while they use the server, the
// pick is live and the laptop still shares the thing — revoked or expired
// there, it opens nothing here either. It is the owner's own act on their own
// server, made with their session; nobody else's laptop can be picked from.
//
// **The window's limits hold here too**: a pick lasts `SHARE_DAYS` unless the
// press said otherwise, `SHARE_DAYS_MOST` at the most, never past the share's
// own end, and one person has at most `SHARES_MOST` live picks.
//
// Kept in `share-picks.jsonl` in the server's home, `0600`, one line a thing
// that happened; read once, then held, and swept of what opens nothing when it
// is opened — written whole beside it and renamed over it, never in place.

/** The file, in the server's home. */
export const PICKS_FILE = 'share-picks.jsonl'

/** One person a laptop's share was handed to. */
export interface SharePick {
  id: string
  /** Whose laptop it is: the only one who may pick, or take a pick back. */
  owner: string
  /** The laptop, as the link server names its device. */
  device: string
  /** The share's id on that laptop. */
  share: string
  /** Who it was handed to. */
  to: string
  /** Whether they may comment: never where the share itself is read-only. */
  comments: boolean
  at: number
  until: number
}

type PickLine =
  ({ kind: 'picked' } & SharePick) | { kind: 'unpicked'; id: string; at: number; by: string }

/** Why a pick was not made, in Tade's words. */
export const PICK_CANNOT = {
  full: `There are ${SHARES_MOST} live shares with people already: stop one first.`,
  self: 'That is you: a share is handed to somebody else.',
  nobody: 'That person does not use this server now.',
  twice: 'It is shared with them already.',
  gone: 'That share has expired or was revoked.',
} as const

export interface SharePicksOptions {
  home: string
  clock?: () => number
  /** Something could not be written or read: said once as a warning. Never throws. */
  warn?: (message: string) => void
}

export class SharePicks {
  private lines: PickLine[] = []
  private opened: Promise<void> | null = null
  private readonly path: string
  private readonly clock: () => number
  private readonly warn: (message: string) => void

  constructor(opts: SharePicksOptions) {
    this.path = join(opts.home, PICKS_FILE)
    this.clock = opts.clock ?? Date.now
    this.warn = opts.warn ?? (() => {})
  }

  /** Read the file once, and sweep what opens nothing. Safe to call again. */
  open(): Promise<void> {
    this.opened ??= this.read()
    return this.opened
  }

  /** The live picks, oldest first. */
  live(): SharePick[] {
    const held = new Map<string, SharePick>()
    for (const line of this.lines) {
      if (line.kind === 'picked') {
        const { kind: _kind, ...pick } = line
        held.set(line.id, pick)
      } else held.delete(line.id)
    }
    const now = this.clock()
    return [...held.values()].filter((pick) => pick.until > now)
  }

  byId(id: string): SharePick | null {
    return this.live().find((pick) => pick.id === id) ?? null
  }

  /**
   * One of the owner's laptop's shares handed to `to`, for `days` (the
   * window's rule: `SHARE_DAYS` where none is said, `SHARE_DAYS_MOST` at the
   * most) and never past `ends`, the share's own end. Why not, in words.
   */
  async pick(ask: {
    owner: string
    device: string
    share: string
    to: string
    comments: boolean
    days: number
    ends: number
  }): Promise<{ pick: SharePick } | { cannot: string }> {
    await this.open()
    const now = this.clock()
    if (ask.to === ask.owner) return { cannot: PICK_CANNOT.self }
    if (ask.ends <= now) return { cannot: PICK_CANNOT.gone }
    const live = this.live()
    if (
      live.some((one) => one.device === ask.device && one.share === ask.share && one.to === ask.to)
    )
      return { cannot: PICK_CANNOT.twice }
    if (live.filter((one) => one.owner === ask.owner).length >= SHARES_MOST)
      return { cannot: PICK_CANNOT.full }
    await this.sweep()
    const pick: SharePick = {
      id: randomBytes(8).toString('hex'),
      owner: ask.owner,
      device: ask.device,
      share: ask.share,
      to: ask.to,
      comments: ask.comments,
      at: now,
      until: Math.min(shareUntil(now, ask.days), ask.ends),
    }
    await this.append({ kind: 'picked', ...pick })
    return { pick }
  }

  /** A pick taken back by its owner: they read nothing from their next request. */
  async unpick(id: string, by: string): Promise<boolean> {
    await this.open()
    const pick = this.byId(id)
    if (pick === null || pick.owner !== by) return false
    await this.append({ kind: 'unpicked', id, at: this.clock(), by })
    return true
  }

  private async read(): Promise<void> {
    let text = ''
    try {
      text = await readFile(this.path, 'utf8')
      if (((await stat(this.path)).mode & 0o777) !== 0o600) await chmod(this.path, 0o600)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        this.warn(`could not read ${PICKS_FILE}: ${String(error).slice(0, 200)}`)
      return
    }
    for (const row of text.split('\n')) {
      if (row.trim() === '') continue
      const line = lineOf(row)
      if (line !== null) this.lines.push(line)
    }
    await this.sweep()
  }

  /** Every line about a pick that opens nothing any more, gone from the file. */
  private async sweep(): Promise<void> {
    const live = new Set(this.live().map((one) => one.id))
    const kept = this.lines.filter((line) => live.has(line.id))
    if (kept.length === this.lines.length) return
    const next = `${this.path}.${process.pid}.next`
    try {
      await writeFile(next, kept.map((line) => `${JSON.stringify(line)}\n`).join(''), {
        mode: 0o600,
      })
      await rename(next, this.path)
      this.lines = kept
    } catch (error) {
      this.warn(`could not sweep ${PICKS_FILE}: ${String(error).slice(0, 200)}`)
    }
  }

  private async append(line: PickLine): Promise<void> {
    await appendFile(this.path, `${JSON.stringify(line)}\n`, { mode: 0o600 })
    this.lines.push(line)
  }
}

const USER = /^u_[a-z0-9]{1,32}$/
const HEX16 = /^[0-9a-f]{16}$/

/** One line, or null for anything that is not one of ours: skipped, never thrown over. */
function lineOf(row: string): PickLine | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(row)
  } catch (error) {
    // A torn write or a hand edit: skipped, as a journal's bad line is. Anything else is ours.
    if (error instanceof SyntaxError) return null
    throw error
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const one = parsed as Record<string, unknown>
  if (typeof one.id !== 'string' || !HEX16.test(one.id) || typeof one.at !== 'number') return null
  if (one.kind === 'unpicked')
    return typeof one.by === 'string'
      ? { kind: 'unpicked', id: one.id, at: one.at, by: one.by }
      : null
  if (
    one.kind !== 'picked' ||
    typeof one.owner !== 'string' ||
    !USER.test(one.owner) ||
    typeof one.to !== 'string' ||
    !USER.test(one.to) ||
    typeof one.device !== 'string' ||
    typeof one.share !== 'string' ||
    !HEX16.test(one.share) ||
    typeof one.comments !== 'boolean' ||
    typeof one.until !== 'number'
  )
    return null
  return {
    kind: 'picked',
    id: one.id,
    owner: one.owner,
    device: one.device,
    share: one.share,
    to: one.to,
    comments: one.comments,
    at: one.at,
    until: one.until,
  }
}
