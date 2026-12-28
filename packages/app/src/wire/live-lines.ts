import { git } from '@tade/status'

// How many lines a followed agent's tree has added and removed, for the Live
// Activity that follows it (`@tade/web`'s `live-out.ts`, `added` and
// `removed`): the mockup's `+212 −38` on the Lock Screen card.
//
// The window already holds how many files each tree has changed — status's
// dirty paths — but not how many lines, and a `git diff --numstat` per task on
// every beat is a process per agent every two seconds for a card few phones
// show. So a count is taken:
//
// - **only for a task some device follows** with a Live Activity,
// - **only when its tree moved** — its HEAD or its dirty set (status's paths
//   and their codes) reads differently from when it was last counted,
// - **one at a time**, with a short timeout, never awaited by the beat: a
//   count that lands is what the next beat pushes.
//
// A count that is being taken again leaves the last one standing, so a card
// does not blink to nothing and back. One git could not give says nothing
// (null); one that threw says nothing too, and says why where it is told.

/** How long one count may take before it is given up. */
export const LINES_MS = 3_000

/** Where one task's tree is, and what it read as: its HEAD and its dirty set. */
export interface LinesTree {
  root: string
  head: string | null
  /** Status's dirty paths and their codes (`GitSnapshot.xy`). */
  xy: Readonly<Record<string, string>>
}

/** What one count came to: lines added and removed, against HEAD. */
export interface Lines {
  added: number
  removed: number
}

/** What runs one `git diff --numstat`: git itself, unless a test hands in another. */
export type Numstat = (root: string) => Promise<string | null>

const numstatOf: Numstat = async (root) => {
  const out = await git(root, ['diff', '--numstat', '-z', 'HEAD'], LINES_MS)
  return out.ok ? out.stdout : null
}

/** The sums of what `git diff --numstat -z` said; a binary file (`-`) counts nothing. */
export function linesFrom(numstat: string): Lines {
  let added = 0
  let removed = 0
  const fields = numstat.split('\0')
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i]
    if (!entry) continue
    const [plus, minus, path] = entry.split('\t')
    added += Number(plus) || 0
    removed += Number(minus) || 0
    // A rename: its old and new paths follow as fields of their own.
    if (path === '') i += 2
  }
  return { added, removed }
}

/** What a tree read as, in one string: the same string is the same tree. */
const signatureOf = (tree: LinesTree): string =>
  JSON.stringify([tree.head, Object.entries(tree.xy).sort(([a], [b]) => (a < b ? -1 : 1))])

export class LiveLines {
  private readonly numstat: Numstat
  private readonly note: (err: unknown) => void
  /** The last count of each tree, by root, and the signature it was taken at. */
  private readonly counted = new Map<string, { at: string; lines: Lines | null }>()
  /** Whether a count is running: only ever one. */
  private counting = false

  /** `note` hears a count that threw, which `git` never does: it answers in a result. */
  constructor(note: (err: unknown) => void, numstat: Numstat = numstatOf) {
    this.note = note
    this.numstat = numstat
  }

  /**
   * One beat: the trees of the followed tasks, and their counts as they
   * stand. Starts at most one count, of the first tree that moved since it was
   * last counted, and never waits for it.
   */
  beat(followed: ReadonlyMap<string, LinesTree>): Map<string, Lines> {
    const out = new Map<string, Lines>()
    const roots = new Set<string>()
    let next: LinesTree | null = null
    for (const [task, tree] of followed) {
      roots.add(tree.root)
      const kept = this.counted.get(tree.root)
      if (kept?.lines) out.set(task, kept.lines)
      if (next === null && kept?.at !== signatureOf(tree)) next = tree
    }
    // A tree nobody follows any more is forgotten.
    for (const root of this.counted.keys()) if (!roots.has(root)) this.counted.delete(root)
    if (next !== null && !this.counting) this.count(next)
    return out
  }

  private count(tree: LinesTree): void {
    this.counting = true
    const at = signatureOf(tree)
    void this.numstat(tree.root)
      .catch((err: unknown) => {
        this.note(err)
        return null
      })
      .then((said) => {
        this.counted.set(tree.root, { at, lines: said === null ? null : linesFrom(said) })
      })
      .finally(() => {
        this.counting = false
      })
  }
}
