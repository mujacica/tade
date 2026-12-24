import { createHash, randomBytes } from 'node:crypto'
import { appendFile, chmod, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type GuestComment,
  SHARE_COMMENTS_MOST,
  SHARES_MOST,
  type Share,
  type ShareLine,
  type ShareWhat,
  sharesFrom,
  shareUntil,
} from '@tade/core/pure'

// Where shares are kept: `<home>/shares.jsonl`, `0600`, one line a thing that
// happened to one (`ShareLine`), folded by `@tade/core`'s `sharesFrom`.
//
// **The token is never kept.** A link carries it in its fragment, which no
// browser sends anywhere, and the reader's page hands it over in a header a
// form cannot set (`SHARE_HEADER`); this file holds its sha256, so a copy of
// Tade's home opens no share.
//
// **Read once, then held**: the window is the one process that writes it, so
// what it appended is what it holds, and a reader's request reads no file.
// Expired and revoked shares are swept out when it is opened and whenever one
// is made, by writing the live ones' lines whole beside it and renaming over
// it — never in place, so a crash leaves the old file or the new.

/** The file, in Tade's home and never a project's. */
export const SHARES_FILE = 'shares.jsonl'

/** The digest a token is kept and looked up by. */
export function shareDigest(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Why a share was not made. */
export type MadeOrNot =
  { made: true; share: Share; token: string } | { made: false; why: 'full' | 'off' }

export interface ShareStoreOptions {
  home: string
  now?: () => number
  /** Something went wrong writing or reading: said once as a warning. Never throws. */
  warn?: (message: string) => void
}

export class ShareStore {
  private lines: ShareLine[] = []
  private opened: Promise<void> | null = null
  private readonly listeners = new Set<() => void>()
  private readonly path: string
  private readonly now: () => number
  private readonly warn: (message: string) => void

  constructor(opts: ShareStoreOptions) {
    this.path = join(opts.home, SHARES_FILE)
    this.now = opts.now ?? (() => Date.now())
    this.warn = opts.warn ?? (() => {})
  }

  /** Read the file once, and sweep what no longer opens anything. Safe to call again. */
  open(): Promise<void> {
    this.opened ??= this.read()
    return this.opened
  }

  /** The live shares, oldest first. */
  live(): Share[] {
    return sharesFrom(this.lines, this.now())
  }

  /** The live share a token opens, or null: expired, revoked or never made are all nothing. */
  byToken(token: string | null): Share | null {
    if (token === null || !/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null
    const digest = shareDigest(token)
    return this.live().find((one) => one.digest === digest) ?? null
  }

  byId(id: string): Share | null {
    return this.live().find((one) => one.id === id) ?? null
  }

  /** Told whenever a line is written: the Inbox and the Shares list draw again. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Make one: refused past `SHARES_MOST` live ones, once the expired have been swept. */
  async make(ask: {
    what: ShareWhat
    comments: boolean
    days: number
    by: string
  }): Promise<MadeOrNot> {
    await this.open()
    await this.sweep()
    if (this.live().length >= SHARES_MOST) return { made: false, why: 'full' }
    const at = this.now()
    const token = randomBytes(24).toString('base64url')
    const line: ShareLine = {
      kind: 'made',
      id: randomBytes(8).toString('hex'),
      digest: shareDigest(token),
      what: { ...ask.what },
      comments: ask.comments,
      at,
      until: shareUntil(at, ask.days),
      by: ask.by,
    }
    await this.append(line)
    const share = this.byId(line.id)
    return share === null ? { made: false, why: 'off' } : { made: true, share, token }
  }

  /** Read-only or not, on a live one. False where there is no such share. */
  async set(id: string, comments: boolean): Promise<boolean> {
    await this.open()
    if (this.byId(id) === null) return false
    await this.append({ kind: 'set', id, at: this.now(), comments })
    return true
  }

  /** Revoked: its readers are out at their next request. False where there is no such share. */
  async revoke(id: string, by: string): Promise<boolean> {
    await this.open()
    if (this.byId(id) === null) return false
    await this.append({ kind: 'revoked', id, at: this.now(), by })
    return true
  }

  /** A reader's comment, kept for the person. Null where none may be left now. */
  async comment(
    id: string,
    said: { name: string; passage: string; words: string },
  ): Promise<GuestComment | null> {
    await this.open()
    const share = this.byId(id)
    if (share === null || !share.comments || share.waiting.length >= SHARE_COMMENTS_MOST) {
      return null
    }
    const comment: GuestComment = {
      id: randomBytes(8).toString('hex'),
      at: this.now(),
      name: said.name,
      passage: said.passage,
      words: said.words,
    }
    await this.append({ kind: 'commented', id, comment })
    return comment
  }

  /** The comments up to and including `upTo` taken out of waiting: sent on, or dismissed. */
  async settle(id: string, upTo: string, how: 'sent' | 'dismissed'): Promise<boolean> {
    await this.open()
    const share = this.byId(id)
    if (share === null || !share.waiting.some((one) => one.id === upTo)) return false
    await this.append({ kind: 'settled', id, at: this.now(), upTo, how })
    return true
  }

  private async read(): Promise<void> {
    let text = ''
    try {
      text = await readFile(this.path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.warn(`could not read ${SHARES_FILE}: ${String(error).slice(0, 200)}`)
      }
      return
    }
    for (const row of text.split('\n')) {
      if (row.trim() === '') continue
      const line = lineOf(row)
      if (line !== null) this.lines.push(line)
    }
    await this.sweep()
  }

  /** Every line about a share that opens nothing any more, gone from the file. */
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
      this.warn(`could not sweep ${SHARES_FILE}: ${String(error).slice(0, 200)}`)
    }
  }

  private async append(line: ShareLine): Promise<void> {
    await appendFile(this.path, `${JSON.stringify(line)}\n`, { mode: 0o600 })
    // A file somebody made by hand keeps its mode on append: narrowed every write, as the config is.
    await chmod(this.path, 0o600).catch((error) =>
      this.warn(`could not narrow ${SHARES_FILE} to 0600: ${String(error).slice(0, 200)}`),
    )
    this.lines.push(line)
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        // Whoever draws again is not a reason a share was not written: said, and carried on.
        this.warn(`drawing again after a share was written failed: ${String(error).slice(0, 200)}`)
      }
    }
  }
}

const TEXT = (most: number) => (value: unknown) => typeof value === 'string' && value.length <= most

/** One line, or null for anything that is not one of ours: skipped, never thrown over. */
function lineOf(row: string): ShareLine | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(row)
  } catch (error) {
    // A line that is not JSON is not one of ours, and is skipped; anything else is thrown.
    if (error instanceof SyntaxError) return null
    throw error
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const one = parsed as Record<string, unknown>
  const id = one.id
  if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id)) return null
  const at = typeof one.at === 'number' ? one.at : 0
  switch (one.kind) {
    case 'made': {
      const what = one.what as Record<string, unknown> | undefined
      if (
        what === undefined ||
        typeof what.project !== 'string' ||
        typeof what.task !== 'string' ||
        !(what.document === null || typeof what.document === 'string') ||
        typeof what.changes !== 'boolean' ||
        typeof one.digest !== 'string' ||
        typeof one.until !== 'number' ||
        typeof one.comments !== 'boolean'
      ) {
        return null
      }
      return {
        kind: 'made',
        id,
        digest: one.digest,
        what: {
          project: what.project,
          task: what.task,
          document: what.document,
          changes: what.changes,
        },
        comments: one.comments,
        at,
        until: one.until,
        by: typeof one.by === 'string' ? one.by : '',
      }
    }
    case 'set':
      return typeof one.comments === 'boolean'
        ? { kind: 'set', id, at, comments: one.comments }
        : null
    case 'revoked':
      return { kind: 'revoked', id, at, by: typeof one.by === 'string' ? one.by : '' }
    case 'commented': {
      const comment = one.comment as Record<string, unknown> | undefined
      if (
        comment === undefined ||
        typeof comment.id !== 'string' ||
        typeof comment.at !== 'number' ||
        !TEXT(200)(comment.name) ||
        !TEXT(20_000)(comment.passage) ||
        !TEXT(20_000)(comment.words)
      ) {
        return null
      }
      return {
        kind: 'commented',
        id,
        comment: {
          id: comment.id,
          at: comment.at,
          name: comment.name as string,
          passage: comment.passage as string,
          words: comment.words as string,
        },
      }
    }
    case 'settled':
      return typeof one.upTo === 'string' && (one.how === 'sent' || one.how === 'dismissed')
        ? { kind: 'settled', id, at, upTo: one.upTo, how: one.how }
        : null
    default:
      return null
  }
}
