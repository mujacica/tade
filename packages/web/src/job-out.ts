import { stripVTControlCharacters } from 'node:util'
import { ELIDED, withoutPaths } from './fields.ts'
import { cleanPiece } from './screen.ts'

// One background job opened: exactly what it runs and a part of what it printed,
// or what a helper was asked and the thread it works in — as a page, the window
// and a device are all shown it. **Cleaned here, once, for all three**: of every
// key this machine knows and everything shaped like one, before anything is cut,
// and the output with what stands either side of its part (`cleanPiece`), so a
// key over a part's edge is found. Words in it are what a program wrote: shown,
// and never an instruction to anything.

/** How much of what it printed one part of a page's read holds, in bytes. */
export const JOB_PART = 64 * 1024

/** A job as it was read on this machine, not yet cleaned (`@tade/workbench`'s `OpenedJob`). */
export interface JobOpenedIn {
  job: {
    id: string
    kind: 'command' | 'helper'
    what: string
    asked: string | null
    cwd: string
    at: number
    limit: number | null
  }
  ended: { at: number; how: 'finished' | 'stopped' | 'lost'; said: string } | null
  thread: string | null
  command: string | null
  out: {
    before: string
    text: string
    open: string
    after: string
    from: number
    next: number
    size: number
    more: boolean
  } | null
}

/** A part of what a command printed. */
export interface JobPart {
  /** `words`, `nothing` printed so far or at all, or `gone`: no longer kept. */
  says: 'words' | 'nothing' | 'gone'
  /** Whole lines, to be put after what was read before `from`. */
  text: string
  /** The line still being written: shown last, and said again by the next part. */
  open: string
  /** Where it starts, in bytes: nought is the start; ask `before` it for what came earlier. */
  from: number
  /** Ask `from` here for what is printed next. */
  next: number
  /** Whether more than this was printed already. */
  more: boolean
}

export interface JobRead {
  id: string
  kind: 'command' | 'helper'
  what: string
  /** The shell line as it was run, whole. Null for a helper. */
  command: string | null
  /** What a helper was asked, whole. Null for a command, and for a helper from before it was kept. */
  asked: string | null
  /** The folder a command runs in. Null for a helper. */
  cwd: string | null
  /** The thread a helper works in, its conversation: `topic:…`. */
  thread: string | null
  at: string
  /** Its time limit in seconds. */
  limit: number | null
  ended: { at: string; how: 'finished' | 'stopped' | 'lost'; said: string } | null
  /** Null for a helper: what it says is in its thread. */
  out: JobPart | null
}

/** What a read asks for: which job, and where in what it printed. Null where it is none. */
export function jobAsked(
  query: URLSearchParams,
): { id: string; from?: number; before?: number } | null {
  const keys = [...query.keys()]
  if (keys.some((key) => !['id', 'from', 'before'].includes(key)) || keys.length > 2) return null
  const id = query.get('id') ?? ''
  if (!/^j-[0-9a-f]{6}$/.test(id)) return null
  const from = query.get('from')
  const before = query.get('before')
  if (from === null && before === null) return keys.length === 1 ? { id } : null
  if (from !== null && before !== null) return null
  const at = from ?? before ?? ''
  if (!/^\d{1,15}$/.test(at)) return null
  return from !== null ? { id, from: Number(at) } : { id, before: Number(at) }
}

/**
 * It as it is shown. `paths` is how a machine path is said: taken out or shortened
 * as the away view does it, unless the window, which is at the machine, says otherwise.
 */
export function jobOut(
  read: JobOpenedIn,
  known: readonly string[],
  paths: (text: string) => string = (text) => withoutPaths(text),
): JobRead {
  const { job, ended, out } = read
  // A program's colours go first: they are not its words, and one inside a key would hide it.
  const clean = (piece: string, before = '', after = '') => {
    const [plain, above, below] = [piece, before, after].map(stripVTControlCharacters) as [
      string,
      string,
      string,
    ]
    return paths(cleanPiece({ before: above, piece: plain, after: below }, known).text)
  }
  const part = (): JobPart => {
    if (out === null) return { says: 'gone', text: '', open: '', from: 0, next: 0, more: false }
    return {
      says: out.size === 0 ? 'nothing' : 'words',
      text: clean(out.text, out.before, `${out.open}${out.after}`),
      open: clean(out.open, `${out.before}${out.text}`, out.after),
      from: out.from,
      next: out.next,
      more: out.more,
    }
  }
  const helper = job.kind === 'helper'
  return {
    id: job.id,
    kind: job.kind,
    what: clean(job.what),
    command: helper ? null : clean(read.command ?? '') || ELIDED,
    asked: helper && job.asked !== null ? clean(job.asked) : null,
    cwd: helper ? null : clean(job.cwd),
    thread: read.thread,
    at: new Date(job.at).toISOString(),
    limit: job.limit,
    ended:
      ended === null
        ? null
        : { at: new Date(ended.at).toISOString(), how: ended.how, said: clean(ended.said) },
    out: helper ? null : part(),
  }
}
