import { createHash } from 'node:crypto'

// Two-way sync with a private GitHub repository (design §6.5), **the rules**:
// what each folder means, what an edit on GitHub becomes, and what happens
// where both sides changed. Pure: commits and file texts in, actions out — no
// git, no clock, no store — so every rule is a test on text, and `sync.ts`
// (which does the fetching, the writing and the pushing) holds none of them.
//
// | Folder             | Synced | An edit on GitHub becomes        | A conflict                      |
// |--------------------|--------|----------------------------------|---------------------------------|
// | `knowledge/`       | yes    | a **note**, verbatim, on the project | told beats derived: the edit wins, the page is regenerated on top |
// | `notes/`           | yes    | a note appended, or retired      | none: both sides are a union    |
// | `personas/`, `templates/` | yes | a **draft**, published when merged to `main` | a pull request with the server's side; yours is never overwritten |
// | schedules, watches | not yet | — a push would start work, which makes write access a grant | — |
// | journal, tasks, conversations | no | — a record, not something to edit | — |
// | `config.yaml`, keys, `people.yaml` | **never** | — | — |

export type NoteTarget =
  | { kind: 'organisation' }
  | { kind: 'project'; project: string }
  | { kind: 'personal'; owner: string }

/** What a path in the repository is. */
export type Place =
  | { folder: 'knowledge'; project: string }
  | { folder: 'notes'; target: NoteTarget }
  | { folder: 'personas'; name: string }
  | { folder: 'templates'; name: string }
  | { folder: 'never'; why: string }
  | { folder: 'later'; why: string }
  | { folder: 'record'; why: string }
  | { folder: 'other' }

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

const NEVER_FILE =
  /(^|\/)(config\.ya?ml|people\.ya?ml|\.env[^/]*|[^/]*\.(?:key|pem|p12|pfx)|id_(?:rsa|ed25519)[^/]*)$/
const NEVER_FOLDER = /^(keys|secrets|\.ssh)\//

export function placeOf(path: string): Place {
  if (NEVER_FILE.test(path) || NEVER_FOLDER.test(path)) {
    return { folder: 'never', why: 'keys and personal data are never put in git' }
  }
  const parts = path.split('/')
  const [top, second, third] = parts
  if (top === 'knowledge' && parts.length >= 3 && parts[parts.length - 1]?.endsWith('.md')) {
    return NAME.test(second ?? '')
      ? { folder: 'knowledge', project: second as string }
      : { folder: 'other' }
  }
  if (top === 'notes') {
    const file = parts.slice(1).join('/')
    if (file === 'organisation.md') return { folder: 'notes', target: { kind: 'organisation' } }
    const name = third?.replace(/\.md$/, '')
    if (parts.length === 3 && third?.endsWith('.md') && name && NAME.test(name)) {
      if (second === 'projects')
        return { folder: 'notes', target: { kind: 'project', project: name } }
      if (second === 'personal')
        return { folder: 'notes', target: { kind: 'personal', owner: name } }
    }
    return { folder: 'other' }
  }
  if (top === 'personas' && parts.length === 2 && second?.endsWith('.md')) {
    const name = second.slice(0, -3)
    return /^[a-z0-9][a-z0-9-]{0,63}$/.test(name)
      ? { folder: 'personas', name }
      : { folder: 'other' }
  }
  if (top === 'templates' && parts.length === 2 && /\.ya?ml$/.test(second ?? '')) {
    const name = (second as string).replace(/\.ya?ml$/, '')
    return NAME.test(name) ? { folder: 'templates', name } : { folder: 'other' }
  }
  if (top === 'schedules' || top === 'watches') {
    return {
      folder: 'later',
      why: 'a push could start work, which makes write access to the repository a grant; that has its own design',
    }
  }
  if (top === 'journal' || top === 'tasks' || top === 'conversations' || top === 'transcripts') {
    return {
      folder: 'record',
      why: 'a record is not something to edit, and conversations hold other people’s words',
    }
  }
  return { folder: 'other' }
}

/** The path a note file lives at. */
export function notesPath(target: NoteTarget): string {
  if (target.kind === 'organisation') return 'notes/organisation.md'
  if (target.kind === 'project') return `notes/projects/${target.project}.md`
  return `notes/personal/${target.owner}.md`
}

// ---- notes files -----------------------------------------------------------

/**
 * The notes in a file: one per bullet, a bullet's later lines indented two
 * spaces. Anything that is not a bullet (a heading, a blank line) is not a
 * note. Verbatim: a note's text is never trimmed of anything but the ends.
 */
export function parseNotesFile(text: string): string[] {
  const notes: string[] = []
  let current: string[] | null = null
  const close = () => {
    if (current) notes.push(current.join('\n').trim())
    current = null
  }
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('- ')) {
      close()
      current = [line.slice(2)]
    } else if (current && line.startsWith('  ')) {
      current.push(line.slice(2))
    } else close()
  }
  close()
  return notes.filter((note) => note !== '')
}

/** A notes file from its notes, in the order given. */
export function renderNotesFile(title: string, notes: readonly string[]): string {
  const bullets = notes.map((text) => `- ${text.replace(/\n/g, '\n  ')}`)
  return `# ${title}\n\n${bullets.join('\n')}${bullets.length > 0 ? '\n' : ''}`
}

/** What is in `after` and not in `before`, counting repeats, in `after`'s order. */
export function added(before: readonly string[], after: readonly string[]): string[] {
  const left = new Map<string, number>()
  for (const item of before) left.set(item, (left.get(item) ?? 0) + 1)
  const out: string[] = []
  for (const item of after) {
    const n = left.get(item) ?? 0
    if (n > 0) left.set(item, n - 1)
    else out.push(item)
  }
  return out
}

/** The words a person added to a page: its added lines, a hunk apart by a blank line, without the front matter. */
export function addedWords(before: string | null, after: string): string {
  const body = (text: string) => text.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/, '')
  const was = body(before ?? '').split(/\r?\n/)
  const now = body(after).split(/\r?\n/)
  const left = new Map<string, number>()
  for (const line of was) left.set(line, (left.get(line) ?? 0) + 1)
  const hunks: string[][] = []
  let open = false
  for (const line of now) {
    const n = left.get(line) ?? 0
    if (n > 0) {
      left.set(line, n - 1)
      open = false
    } else if (line.trim() !== '') {
      if (!open) hunks.push([])
      hunks[hunks.length - 1]?.push(line)
      open = true
    }
  }
  return hunks.map((hunk) => hunk.join('\n')).join('\n\n')
}

// ---- inbound ---------------------------------------------------------------

export interface InboundFile {
  path: string
  status: 'A' | 'M' | 'D'
  before: string | null
  after: string | null
}

export interface InboundCommit {
  sha: string
  /** `main` is where things are published; any other branch is a draft. */
  branch: string
  authorEmail: string
  authorName: string
  files: InboundFile[]
}

/** The user a commit's author is, by their linked GitHub identity; null where Tade cannot map them. */
export interface Person {
  id: string
}

/** What a user may do. Each answers null where they may and a sentence where not. */
export interface Rights {
  write(target: NoteTarget, who: Person): string | null
  retire(target: NoteTarget, who: Person): string | null
  publish(who: Person): string | null
}

export type Action =
  | { do: 'note'; key: string; target: NoteTarget; text: string; by: string; commit: string }
  | {
      do: 'retire'
      key: string
      target: NoteTarget
      text: string
      by: string
      commit: string
      because: string
    }
  | {
      do: 'page-edit'
      key: string
      project: string
      path: string
      text: string
      by: string
      commit: string
    }
  | {
      do: 'draft' | 'publish'
      key: string
      kind: 'persona' | 'template'
      name: string
      text: string
      by: string
      commit: string
      branch: string
    }
  | { do: 'propose'; key: string; path: string; why: string; by: string | null; commit: string }
  | { do: 'ignore'; path: string; why: string }

const short = (sha: string) => sha.slice(0, 7)

/**
 * What one commit from somebody else asks. **A commit by somebody Tade cannot
 * map, or who lacks the right, becomes a proposal, not a change** — and so is
 * anything this cannot turn into words a person said (a page with lines only
 * deleted). Nothing here throws: a path it does not know is ignored, said.
 */
export function planInbound(commit: InboundCommit, who: Person | null, rights: Rights): Action[] {
  const actions: Action[] = []
  const onMain = commit.branch === 'main'
  for (const file of commit.files) {
    const place = placeOf(file.path)
    const key = `${commit.sha}:${file.path}`
    const propose = (why: string) =>
      actions.push({
        do: 'propose',
        key,
        path: file.path,
        why,
        by: who?.id ?? null,
        commit: commit.sha,
      })
    const ignore = (why: string) => actions.push({ do: 'ignore', path: file.path, why })
    if (place.folder === 'other') continue
    if (place.folder === 'never' || place.folder === 'later' || place.folder === 'record') {
      ignore(place.why)
      continue
    }
    const unmapped = `nobody here is linked to ${commit.authorName || commit.authorEmail} <${commit.authorEmail}>`

    if (place.folder === 'personas' || place.folder === 'templates') {
      if (file.after === null) {
        ignore('a deleted file is not a withdrawn version: versions are kept')
        continue
      }
      if (who === null) {
        propose(unmapped)
        continue
      }
      if (onMain) {
        const refused = rights.publish(who)
        if (refused) {
          propose(refused)
          continue
        }
      }
      actions.push({
        do: onMain ? 'publish' : 'draft',
        key,
        kind: place.folder === 'personas' ? 'persona' : 'template',
        name: place.name,
        text: file.after,
        by: who.id,
        commit: commit.sha,
        branch: commit.branch,
      })
      continue
    }
    if (!onMain) continue

    if (place.folder === 'notes') {
      if (who === null) {
        propose(unmapped)
        continue
      }
      const was = file.before === null ? [] : parseNotesFile(file.before)
      const now = file.after === null ? [] : parseNotesFile(file.after)
      const plus = added(was, now)
      const minus = added(now, was)
      if (plus.length > 0) {
        const refused = rights.write(place.target, who)
        if (refused) {
          propose(refused)
          continue
        }
      }
      if (minus.length > 0) {
        const refused = rights.retire(place.target, who)
        if (refused) {
          propose(refused)
          continue
        }
      }
      plus.forEach((text, i) => {
        actions.push({
          do: 'note',
          key: `${key}:+${i}`,
          target: place.target,
          text,
          by: who.id,
          commit: commit.sha,
        })
      })
      minus.forEach((text, i) => {
        actions.push({
          do: 'retire',
          key: `${key}:-${i}`,
          target: place.target,
          text,
          by: who.id,
          commit: commit.sha,
          because: `removed on GitHub in ${short(commit.sha)}`,
        })
      })
      continue
    }

    // knowledge/: a page, whose edit is a note and never an edit.
    if (file.after === null) {
      ignore('a deleted page is written again when it is next regenerated')
      continue
    }
    if (who === null) {
      propose(unmapped)
      continue
    }
    const words = addedWords(file.before, file.after)
    if (words === '') {
      propose(
        'only lines were taken out of the page, and a page is not edited: say what is true as a note, and the page is written from it',
      )
      continue
    }
    const refused = rights.write({ kind: 'project', project: place.project }, who)
    if (refused) {
      propose(refused)
      continue
    }
    actions.push({
      do: 'page-edit',
      key,
      project: place.project,
      path: file.path,
      text: words,
      by: who.id,
      commit: commit.sha,
    })
  }
  return actions
}

// ---- outbound --------------------------------------------------------------

export type Decision = 'same' | 'write' | 'leave' | 'pull-request'

export interface Sides {
  /** What the file said when both sides last agreed; null where it was not there. */
  base: string | null
  /** The server's version; null where it has none, which leaves the remote's alone. */
  ours: string | null
  /** The remote's. */
  theirs: string | null
  /** Held: the remote has words in it the server has not yet been able to take in. */
  held: boolean
}

/**
 * What to do with one synced file, by its folder's rule.
 *
 * - `notes/`: the server's file is already the union (inbound was applied
 *   before it was rendered), so it is written unless held.
 * - `knowledge/`: the server's page is written only where the remote's was
 *   not touched; an edit there wins, and waits (`held`) for regeneration.
 * - `personas/`, `templates/`: both changed means a pull request, **never** an overwrite.
 */
export function decide(place: Place, sides: Sides): Decision {
  const { base, ours, theirs, held } = sides
  if (ours === null || ours === theirs) return 'same'
  if (held) return 'leave'
  if (place.folder === 'notes') return 'write'
  if (theirs === base) return 'write'
  if (ours === base) return 'leave'
  if (place.folder === 'personas' || place.folder === 'templates') return 'pull-request'
  return 'leave'
}

export function hashOf(text: string | null): string {
  return createHash('sha1')
    .update(text ?? '\0absent')
    .digest('hex')
}

// ---- state -----------------------------------------------------------------

export interface Held {
  why: string
  /** What the server's own version hashed to when it was held: a different one means it was written again. */
  oursHash: string
}

/** What sync remembers between runs — kept beside `knowledge.git`, never in it, and never synced. */
export interface SyncState {
  /** The commit both sides last agreed on, or null before the first. */
  base: string | null
  held: Record<string, Held>
  /** Pull requests opened for a conflict: path → what the server's side hashed to, so one is never opened twice. */
  proposed: Record<string, string>
  /** Branches whose drafts were read: name → the commit read. */
  seen: Record<string, string>
  status: 'on' | 'stopped'
  why?: string
}

export const FRESH_STATE: SyncState = { base: null, held: {}, proposed: {}, seen: {}, status: 'on' }

/** State from its file; anything unreadable is the fresh state *and says so* in `problem`. */
export function readState(text: string | null): { state: SyncState; problem?: string } {
  if (text === null) return { state: { ...FRESH_STATE, held: {}, proposed: {}, seen: {} } }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err
    return {
      state: { ...FRESH_STATE, held: {}, proposed: {}, seen: {} },
      problem: 'sync.json was not readable',
    }
  }
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const held: Record<string, Held> = {}
  for (const [path, one] of Object.entries(record(o.held))) {
    const h = record(one)
    if (typeof h.why === 'string' && typeof h.oursHash === 'string')
      held[path] = { why: h.why, oursHash: h.oursHash }
  }
  const strings = (value: unknown): Record<string, string> =>
    Object.fromEntries(
      Object.entries(record(value)).filter((e): e is [string, string] => typeof e[1] === 'string'),
    )
  return {
    state: {
      base: typeof o.base === 'string' ? o.base : null,
      held,
      proposed: strings(o.proposed),
      seen: strings(o.seen),
      status: o.status === 'stopped' ? 'stopped' : 'on',
      ...(typeof o.why === 'string' ? { why: o.why } : {}),
    },
  }
}

/** Lets go of a held file, once somebody has dealt with what held it. */
export function release(state: SyncState, path: string): SyncState {
  const { [path]: _gone, ...held } = state.held
  return { ...state, held }
}
