import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { oneAtATime } from '@tade/workbench/one-at-a-time'

// Words on their way to the machine that owns the conversation, kept on disk at
// both ends so that none is lost and none is said twice:
//
// - **the outbox** (`hub-outbox.jsonl`), on the machine they were said on: each
//   message with its key, its files beside it, until the hub says it has it.
//   It holds only what has not arrived, and is empty otherwise.
// - **the inbox** (`hub-inbox.jsonl`), on the hub: each message before the hub
//   says it has it, and then that its turn began and that it was over. One that
//   had not begun when Tade closed is given to the orchestrator as it comes up;
//   one that had begun is asked after, since its answer may be cut off. After
//   it is over only its key is kept, so the same message again is known.
//
// Both are append-only lines, `0600`, written through to the disk before
// anything is answered, a half line skipped. A line too much is dropped when
// the file is read and has grown.

/** A message on its way. */
export interface Outgoing {
  key: string
  /** The hub it goes to, by its name here. */
  hub: string
  at: number
  what: 'said' | 'told'
  text: string
  above: string
  typed: boolean
  /** Its files as kept here, and what each is called. */
  files: { path: string; name: string }[]
  /** A try may have reached the hub, so only the hub can say whether it has it. */
  tried: boolean
}

/** A message the hub has and has not finished with. */
export interface Incoming {
  key: string
  /** The device it came as, and the machine that is, by its name here. */
  device: string
  machine: string
  at: number
  what: 'said' | 'told'
  text: string
  above: string
  typed: boolean
  /** Its files' ids, as they were handed over (`web-files.ts`). */
  files: string[]
  /** Its turn began here. */
  begun: boolean
}

export const OUTBOX_FILE = 'hub-outbox.jsonl'
export const INBOX_FILE = 'hub-inbox.jsonl'

/** How long the key of a message that is over is kept, and how many. */
const KEYS_KEPT_MS = 30 * 24 * 3_600_000
const KEYS_MOST = 20_000

/** Lines in order, one write at a time, each on the disk before its promise settles. */
class Lines {
  readonly path: string
  private writing: Promise<unknown> = Promise.resolve()

  constructor(path: string) {
    this.path = path
  }

  /** What is there, a line that is not one skipped. */
  async read(): Promise<Record<string, unknown>[]> {
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw err
    }
    return text.split('\n').flatMap((line) => {
      const one = lineOf(line)
      return one === null ? [] : [one]
    })
  }

  append(line: Record<string, unknown>): Promise<void> {
    return this.inTurn(async () => {
      await mkdir(dirname(this.path), { recursive: true })
      const file = await open(this.path, 'a', 0o600)
      try {
        // Begun on a line of its own, whatever a Tade killed mid-write left.
        const { size } = await file.stat()
        const ends = size === 0 || (await endsWell(this.path, size))
        await file.appendFile(`${ends ? '' : '\n'}${JSON.stringify(line)}\n`)
        await file.sync()
      } finally {
        await file.close()
      }
      await chmod(this.path, 0o600)
    })
  }

  /** The whole of it, again, as these lines. */
  rewrite(lines: readonly Record<string, unknown>[]): Promise<void> {
    return this.inTurn(async () => {
      const next = `${this.path}.next`
      await mkdir(dirname(this.path), { recursive: true })
      await writeFile(next, lines.map((line) => `${JSON.stringify(line)}\n`).join(''), {
        mode: 0o600,
      })
      await rename(next, this.path)
    })
  }

  private inTurn(write: () => Promise<void>): Promise<void> {
    const mine = this.writing.then(write)
    this.writing = Promise.allSettled([mine])
    return mine
  }
}

function lineOf(text: string): Record<string, unknown> | null {
  if (text.trim() === '') return null
  try {
    const one: unknown = JSON.parse(text)
    return typeof one === 'object' && one !== null ? (one as Record<string, unknown>) : null
  } catch (err) {
    // Half a line is what a Tade killed mid-write leaves.
    if (err instanceof SyntaxError) return null
    throw err
  }
}

async function endsWell(path: string, size: number): Promise<boolean> {
  const file = await open(path, 'r')
  try {
    const { buffer } = await file.read(Buffer.alloc(1), 0, 1, size - 1)
    return buffer[0] === 0x0a
  } finally {
    await file.close()
  }
}

/** What is said on this machine and has not arrived at the hub yet, in the order it was said. */
export class HubOutbox {
  private readonly home: string
  private readonly lines: Lines
  private kept: Outgoing[] = []
  private opened: Promise<void> | null = null

  constructor(home: string) {
    this.home = home
    this.lines = new Lines(join(home, OUTBOX_FILE))
  }

  /** What an earlier Tade here left to send, read once. */
  open(): Promise<void> {
    this.opened ??= (async () => {
      const found = new Map<string, Outgoing>()
      for (const line of await this.lines.read()) {
        const key = typeof line.key === 'string' ? line.key : ''
        if (line.kind === 'put') found.set(key, line.message as Outgoing)
        else if (line.kind === 'tried') {
          const one = found.get(key)
          if (one) found.set(key, { ...one, tried: true })
        } else if (line.kind === 'gone') found.delete(key)
      }
      this.kept = [...found.values(), ...this.kept]
    })().catch((err: unknown) => {
      this.opened = null
      throw err
    })
    return this.opened
  }

  /** Everything that waits, oldest first. */
  waiting(): readonly Outgoing[] {
    return this.kept
  }

  /**
   * Keep one, its files copied beside it: what was attached is a picture the
   * window forgets after a week. Throws what could not be kept, which is then
   * not said to be.
   */
  put(message: Omit<Outgoing, 'files' | 'tried'>, files: readonly string[]): Promise<void> {
    return this.alone(() => this.putNow(message, files))
  }

  private async putNow(
    message: Omit<Outgoing, 'files' | 'tried'>,
    files: readonly string[],
  ): Promise<void> {
    await this.open()
    const copied: Outgoing['files'] = []
    for (const [at, path] of files.entries()) {
      const dir = this.dirOf(message.key)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const name = basename(path)
      const to = join(dir, `${at}`)
      await copyFile(path, to)
      copied.push({ path: to, name })
    }
    const whole: Outgoing = { ...message, files: copied, tried: false }
    await this.lines.append({ kind: 'put', key: message.key, message: whole })
    this.kept = [...this.kept, whole]
  }

  /** It is being sent: from here on only the hub knows whether it has it. */
  tried(key: string): Promise<void> {
    return this.alone(() => this.triedNow(key))
  }

  private async triedNow(key: string): Promise<void> {
    const one = this.kept.find((each) => each.key === key)
    if (!one || one.tried) return
    await this.lines.append({ kind: 'tried', key })
    this.kept = this.kept.map((each) => (each.key === key ? { ...each, tried: true } : each))
  }

  /** It has arrived, or it is not sent any more: nothing of it is kept here. */
  gone(key: string): Promise<void> {
    return this.alone(() => this.goneNow(key))
  }

  /**
   * One change at a time: one that writes the file again while another is added
   * to it would leave that one out.
   */
  private alone(change: () => Promise<void>): Promise<void> {
    return oneAtATime(this, 'change', change)
  }

  private async goneNow(key: string): Promise<void> {
    if (!this.kept.some((each) => each.key === key)) return
    const left = this.kept.filter((each) => each.key !== key)
    // Its words go with it: what is left is the whole of the file.
    await this.lines.rewrite(left.map((one) => ({ kind: 'put', key: one.key, message: one })))
    this.kept = this.kept.filter((each) => each.key !== key)
    await rm(this.dirOf(key), { recursive: true, force: true })
  }

  private dirOf(key: string): string {
    return join(this.home, 'hub-outbox', key)
  }
}

/** What this machine, as the hub, has taken and has not finished with. */
export class HubInbox {
  private readonly lines: Lines
  private readonly now: () => number
  private kept: Incoming[] = []
  /** Every message taken, by its key: what it was, so a key is never two messages. */
  private readonly keys = new Map<string, { bound: string; at: number }>()
  private opened: Promise<void> | null = null

  constructor(home: string, now: () => number = Date.now) {
    this.lines = new Lines(join(home, INBOX_FILE))
    this.now = now
  }

  open(): Promise<void> {
    this.opened ??= this.load().catch((err: unknown) => {
      this.opened = null
      throw err
    })
    return this.opened
  }

  private async load(): Promise<void> {
    const found = new Map<string, Incoming>()
    const lines = await this.lines.read()
    for (const line of lines) {
      const key = typeof line.key === 'string' ? line.key : ''
      const at = typeof line.at === 'number' ? line.at : 0
      if (line.kind === 'taken') {
        found.set(key, line.message as Incoming)
        this.keys.set(key, { bound: String(line.bound), at })
      } else if (line.kind === 'begun') {
        const one = found.get(key)
        if (one) found.set(key, { ...one, begun: true })
      } else if (line.kind === 'over') found.delete(key)
      else if (line.kind === 'key') this.keys.set(key, { bound: String(line.bound), at })
    }
    const since = this.now() - KEYS_KEPT_MS
    for (const [key, one] of this.keys) {
      if (one.at < since && !found.has(key)) this.keys.delete(key)
    }
    for (const key of this.keys.keys()) {
      if (this.keys.size <= KEYS_MOST) break
      if (!found.has(key)) this.keys.delete(key)
    }
    this.kept = [...found.values()]
    // Written again as what it holds now: the words of what is over go.
    if (lines.length > this.keys.size + this.kept.length) {
      await this.lines.rewrite([
        ...[...this.keys].flatMap(([key, one]) =>
          found.has(key) ? [] : [{ kind: 'key', key, bound: one.bound, at: one.at }],
        ),
        ...this.kept.flatMap((message) => [
          {
            kind: 'taken',
            key: message.key,
            bound: this.keys.get(message.key)?.bound ?? '',
            at: message.at,
            message: { ...message, begun: false },
          },
          ...(message.begun ? [{ kind: 'begun', key: message.key }] : []),
        ]),
      ])
    }
  }

  /** What is not over, in the order it was taken. */
  waiting(): readonly Incoming[] {
    return this.kept
  }

  /** Take one, on the disk before this settles: `had` where it was taken before, `other` where its key was another's. */
  async take(message: Omit<Incoming, 'begun'>): Promise<'taken' | 'had' | 'other'> {
    await this.open()
    const bound = boundOf(message)
    const was = this.keys.get(message.key)
    if (was) {
      if (was.bound !== bound) return 'other'
      await this.taking.get(message.key)
      return 'had'
    }
    // Marked before the write is waited for, so the same one sent twice at once is one.
    this.keys.set(message.key, { bound, at: message.at })
    const whole: Incoming = { ...message, begun: false }
    const write = this.lines
      .append({ kind: 'taken', key: message.key, bound, at: message.at, message: whole })
      .then(() => {
        this.kept = [...this.kept, whole]
      })
    this.taking.set(message.key, write)
    try {
      await write
    } catch (err) {
      this.keys.delete(message.key)
      throw err
    } finally {
      this.taking.delete(message.key)
    }
    return 'taken'
  }

  /** The ones being written, which the same one sent again waits for. */
  private readonly taking = new Map<string, Promise<void>>()

  async begun(keys: readonly string[]): Promise<void> {
    for (const key of keys) await this.lines.append({ kind: 'begun', key })
    this.kept = this.kept.map((one) => (keys.includes(one.key) ? { ...one, begun: true } : one))
  }

  async over(keys: readonly string[]): Promise<void> {
    for (const key of keys) await this.lines.append({ kind: 'over', key })
    this.kept = this.kept.filter((one) => !keys.includes(one.key))
  }
}

function boundOf(message: Omit<Incoming, 'begun'>): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        message.machine,
        message.what,
        message.typed,
        message.text,
        message.above,
        message.files,
      ]),
    )
    .digest('hex')
}
