import { createHash } from 'node:crypto'
import { appendFile, chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

// What other machines asked this one to do, and what came of each:
// `<home>/acts.jsonl`, append-only, `0600`, a bad line skipped.
//
// **Two lines an act, in this order**: `asked` before it runs and `came` after.
// So a Tade that closed in between leaves an `asked` with nothing after it, and
// that key asked again is answered *cannot tell* rather than done again — the
// rule `web-acts.jsonl` keeps for a device's presses (`@tade/web`'s
// `receipts.ts`), for an act that names no task and may take minutes.
//
// **Why on disk.** The machine that asked keeps the key of an act it never got
// an answer to and asks again with it. That is worth nothing if the Tade here
// restarted meanwhile and forgot — which is the likeliest reason there was no
// answer. Kept a day: longer than any machine asks again for, and short enough
// that the file stays small.

/** The file, in this machine's own home. */
export const ACTS_FILE = 'acts.jsonl'

/** How long what came of an act is kept, and how many at most. */
export const RECEIPTS_KEPT_MS = 24 * 3_600_000
const RECEIPTS_MOST = 2_000

/** How much of one answer is kept; the rest is said to be left out. */
const ANSWER_KEPT = 64_000

/** What came of one act here. */
export interface ActCame {
  ok: boolean
  text: string
}

/** One key: what it was minted for, and what came of it — null while that is not known. */
export interface ActReceipt {
  bound: string
  at: number
  came: ActCame | null
}

/** The canonical form of what an act asks for, which its key stands for and nothing else. */
export function boundOf(method: string, params: unknown): string {
  return createHash('sha256')
    .update(`${method}\n${stable(params)}`)
    .digest('hex')
}

/** JSON with its keys in order, so one thing asked twice reads the same. */
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const fields = Object.entries(value)
      .filter(([, field]) => field !== undefined)
      .sort(([one], [other]) => (one < other ? -1 : 1))
      .map(([name, field]) => `${JSON.stringify(name)}:${stable(field)}`)
    return `{${fields.join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export class ActReceipts {
  private readonly path: string
  private readonly now: () => number
  private kept: Promise<Map<string, ActReceipt>> | null = null
  /** One write at a time, so an `asked` is never behind its `came`. */
  private writing: Promise<unknown> = Promise.resolve()
  private narrowed = false

  constructor(home: string, now: () => number = Date.now) {
    this.path = join(home, ACTS_FILE)
    this.now = now
  }

  async find(key: string): Promise<ActReceipt | null> {
    return (await this.load()).get(key) ?? null
  }

  /** Written down before it runs: a throw here is an act that must not. */
  async asked(key: string, bound: string): Promise<void> {
    const kept = await this.load()
    const at = this.now()
    await this.append({ kind: 'asked', key, bound, at })
    kept.set(key, { bound, at, came: null })
  }

  async came(key: string, came: ActCame): Promise<void> {
    const kept = await this.load()
    const text =
      came.text.length <= ANSWER_KEPT
        ? came.text
        : `${came.text.slice(0, ANSWER_KEPT)}\n… (${came.text.length - ANSWER_KEPT} more characters, not kept)`
    const was = kept.get(key)
    // Held whatever the disk says: this Tade knows what came of it either way.
    if (was) kept.set(key, { ...was, came: { ok: came.ok, text } })
    await this.append({ kind: 'came', key, ok: came.ok, text, at: this.now() })
  }

  private load(): Promise<Map<string, ActReceipt>> {
    this.kept ??= this.read().catch((err: unknown) => {
      // Not a record of nothing: read again at the next act, which is refused meanwhile.
      this.kept = null
      throw err
    })
    return this.kept
  }

  private async read(): Promise<Map<string, ActReceipt>> {
    let text = ''
    try {
      text = await readFile(this.path, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    const found = new Map<string, ActReceipt>()
    const lines = text.split('\n').filter((line) => line !== '')
    for (const line of lines) {
      const one = lineOf(line)
      if (one === null) continue
      if (one.kind === 'asked') found.set(one.key, { bound: one.bound, at: one.at, came: null })
      else {
        const was = found.get(one.key)
        if (was) found.set(one.key, { ...was, came: { ok: one.ok, text: one.text } })
      }
    }
    const since = this.now() - RECEIPTS_KEPT_MS
    const kept = new Map([...found].filter(([, one]) => one.at >= since).slice(-RECEIPTS_MOST))
    // Written again only once it holds as much that has aged out as it keeps.
    if (lines.length > 200 && lines.length > kept.size * 4) await this.rewrite(kept)
    return kept
  }

  private async rewrite(kept: ReadonlyMap<string, ActReceipt>): Promise<void> {
    const lines = [...kept].flatMap(([key, one]) => [
      JSON.stringify({ kind: 'asked', key, bound: one.bound, at: one.at }),
      ...(one.came ? [JSON.stringify({ kind: 'came', key, ...one.came, at: one.at })] : []),
    ])
    const next = `${this.path}.next`
    await writeFile(next, lines.length === 0 ? '' : `${lines.join('\n')}\n`, { mode: 0o600 })
    await rename(next, this.path)
  }

  private append(line: Record<string, unknown>): Promise<void> {
    const write = this.writing.then(async () => {
      if (!this.narrowed) await mkdir(dirname(this.path), { recursive: true })
      await appendFile(this.path, `${JSON.stringify(line)}\n`, { mode: 0o600 })
      // Once each time Tade opens: a file made wider by something else is narrowed again.
      if (!this.narrowed) await chmod(this.path, 0o600)
      this.narrowed = true
    })
    // The next write goes whatever came of this one; who asked for it hears.
    this.writing = Promise.allSettled([write])
    return write
  }
}

type Line =
  | { kind: 'asked'; key: string; bound: string; at: number }
  | { kind: 'came'; key: string; ok: boolean; text: string; at: number }

/** One line, or null where it is not one: half a line is what a Tade killed mid-write leaves. */
function lineOf(text: string): Line | null {
  let one: Record<string, unknown>
  try {
    one = JSON.parse(text) as Record<string, unknown>
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
  if (typeof one !== 'object' || one === null) return null
  const { kind, key, at } = one
  if (typeof key !== 'string' || typeof at !== 'number') return null
  if (kind === 'asked' && typeof one.bound === 'string') return { kind, key, bound: one.bound, at }
  if (kind === 'came' && typeof one.ok === 'boolean' && typeof one.text === 'string') {
    return { kind, key, ok: one.ok, text: one.text, at }
  }
  return null
}
