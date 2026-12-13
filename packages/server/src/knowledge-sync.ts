import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parsePersona } from '@tade/core/personas'
import {
  parseTemplate,
  personaDirs,
  publishTemplate,
  readPersonas,
  templateDirs,
  writeDraft,
} from '@tade/core/templates-store'
import {
  type Applier,
  type NoteTarget,
  notesPath,
  type Rights,
  renderNotesFile,
  type Person as SyncPerson,
} from '@tade/knowledge'
import { type People, USER_ID } from './home.ts'
import { mayRetire, mayWrite, type NoteKind, type ServerNotes } from './notes.ts'
import { activeIn, type Mode, may } from './people.ts'

// The server's side of two-way sync with a private GitHub repository (design
// §6.5): what an edit on GitHub becomes, written through the server's own
// notes (`notes.ts`), under its rules for who may write and retire (§5.3).
// `@tade/knowledge`'s `syncOnce` decides what a commit asks; this file is the
// one place it is carried out, so the rights, the retiring-never-deleting and
// the verbatim words are the notes' own and nothing here rewords anything.
//
// **Whose an edit is** is read from the commit's author, mapped to a user
// only through a GitHub identity linked in `people.yaml` (`github:<login>`),
// which GitHub's own no-reply address carries. A name or any other address
// maps nobody: an unmapped author's edit is a proposal, never a change.
//
// **Once per key.** Notes are idempotent by themselves (the same words in the
// same scope are one note; a note already retired is not retired again); a
// proposal is kept once per key in `knowledge-sync.jsonl`, append-only, so a
// crash between applying and saving the sync's state never doubles anything.

/** GitHub's no-reply address for a commit: `<id>+<login>@users.noreply.github.com`, or the older `<login>@…`. */
const NOREPLY = /^(?:\d+\+)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))@users\.noreply\.github\.com$/i

/** The GitHub login a commit's author address names, or null where it names none. */
export function loginOf(email: string): string | null {
  return NOREPLY.exec(email.trim())?.[1] ?? null
}

/** The user a commit's author is, by their linked GitHub identity; null where nobody using the server now is. */
export function syncWho(
  people: People,
  mode: Mode,
  author: { email: string; name: string },
): SyncPerson | null {
  const login = loginOf(author.email)
  if (login === null) return null
  const identity = `github:${login}`.toLowerCase()
  const found = activeIn(people, mode).find((one) =>
    one.linked?.some((linked) => linked.toLowerCase() === identity),
  )
  return found ? { id: found.id } : null
}

/** A sync target as the notes' own kind, and whose a personal one is. */
function kindOf(target: NoteTarget): { kind: NoteKind; owner?: string; scope?: string } {
  if (target.kind === 'organisation') return { kind: 'organisation' }
  if (target.kind === 'project') return { kind: 'project', scope: target.project }
  return { kind: 'personal', owner: target.owner }
}

/** What a user may do to notes from GitHub: the rules of `notes.ts`, and a viewer starts nothing. */
export function syncRights(people: () => People, mode: () => Mode): Rights {
  const person = (who: SyncPerson) => activeIn(people(), mode()).find((one) => one.id === who.id)
  return {
    write(target, who) {
      const found = person(who)
      if (!found) return `${who.id} does not use this server now`
      if (target.kind !== 'personal' && !may(found.role, 'start'))
        return `a ${found.role} writes no notes here: propose one instead`
      const { kind, owner } = kindOf(target)
      return mayWrite(kind, found, owner)
    },
    retire(target, who) {
      const found = person(who)
      if (!found) return `${who.id} does not use this server now`
      const { kind, owner } = kindOf(target)
      // A project note is retired by its author or an admin: which note, and
      // whose it is, is only known when it is found (`retireNote`).
      if (kind === 'project')
        return may(found.role, 'start') ? null : `a ${found.role} retires no notes`
      return mayRetire(kind, found, { by: found.id }, owner)
    },
    publish(who) {
      const found = person(who)
      if (!found) return `${who.id} does not use this server now`
      return found.role === 'owner' || found.role === 'admin'
        ? null
        : 'a persona or a template is published by an admin; a draft on a branch is checked for anybody'
    },
  }
}

/** One line of the sync's own record. */
type SyncLine =
  | {
      type: 'proposed'
      key: string
      at: number
      path: string
      why: string
      by: string | null
      commit: string
    }
  | { type: 'pull-request'; at: number; branch: string; title: string; paths: string[] }

export function syncLogFile(home: string): string {
  return join(home, 'knowledge-sync.jsonl')
}

async function linesOf(file: string): Promise<SyncLine[]> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const out: SyncLine[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const value = JSON.parse(line) as SyncLine
      if (value && (value.type === 'proposed' || value.type === 'pull-request')) out.push(value)
    } catch (err) {
      // A line that is not JSON is skipped, as every told file here skips one; nothing else is.
      if (!(err instanceof SyntaxError)) throw err
    }
  }
  return out
}

/** What edits on GitHub became proposals, oldest first: a person decides each. */
export async function syncProposals(
  home: string,
): Promise<Extract<SyncLine, { type: 'proposed' }>[]> {
  return (await linesOf(syncLogFile(home))).filter(
    (one): one is Extract<SyncLine, { type: 'proposed' }> => one.type === 'proposed',
  )
}

async function append(file: string, line: SyncLine): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, `${JSON.stringify(line)}\n`, { mode: 0o600 })
}

/** What only the forge can do for the sync: a pull request and a commit status. */
export interface SyncForge {
  openPullRequest(a: { branch: string; title: string; body: string }): Promise<void>
  postStatus(a: { commit: string; ok: boolean; description: string }): Promise<void>
}

/** The `Applier` over the server's notes, personas and templates. */
export function syncApplier(opts: {
  home: string
  notes: ServerNotes
  forge: SyncForge
  now(): number
}): Applier {
  const { home, notes } = opts
  const log = syncLogFile(home)
  const propose = async (a: {
    key: string
    path: string
    why: string
    by: string | null
    commit: string
  }): Promise<void> => {
    if ((await linesOf(log)).some((one) => one.type === 'proposed' && one.key === a.key)) return
    await append(log, { type: 'proposed', at: opts.now(), ...a })
  }
  const memoryOf = (target: NoteTarget) =>
    target.kind === 'personal' ? notes.personal(target.owner) : notes.shared()
  const scopeOf = (target: NoteTarget): string | null =>
    target.kind === 'project' ? target.project : null
  const check = async (a: Parameters<Applier['draft']>[0]) => {
    if (a.kind === 'persona') {
      const read = parsePersona(a.name, a.text)
      return read.ok ? { ok: true, problems: [] } : { ok: false, problems: read.problems }
    }
    const read = parseTemplate(a.name, a.text)
    return read.ok ? { ok: true, problems: [] } : { ok: false, problems: read.problems }
  }
  return {
    async addNote(a) {
      const { kind, owner, scope } = kindOf(a.target)
      notes.remember({
        by: a.by,
        kind,
        text: a.text,
        ...(scope !== undefined ? { scope } : {}),
        ...(owner !== undefined ? { owner } : {}),
        now: opts.now(),
      })
    },
    async retireNote(a) {
      const { kind, owner } = kindOf(a.target)
      const scope = scopeOf(a.target)
      const live = memoryOf(a.target)
        .all()
        .find(
          (one) =>
            one.text === a.text.trim() &&
            (kind === 'personal' || (scope === null ? one.scope === null : one.scope === scope)),
        )
      // Retired already, or never there: there is nothing left to stop telling.
      if (!live) return
      try {
        notes.retire({
          by: a.by,
          kind,
          at: live.at,
          text: live.text,
          because: a.because,
          ...(owner !== undefined ? { owner } : {}),
          now: opts.now(),
        })
      } catch (err) {
        // Somebody may not retire this one (it is not theirs): a proposal, not a change.
        await propose({
          key: a.key,
          path: notesPath(a.target),
          why: err instanceof Error ? err.message : String(err),
          by: a.by,
          commit: a.commit,
        })
      }
    },
    async pageEdit(a) {
      notes.remember({
        by: a.by,
        kind: 'project',
        scope: a.project,
        text: a.text,
        summary: `edited on GitHub in ${a.commit.slice(0, 7)} (${a.path})`,
        now: opts.now(),
      })
    },
    draft: check,
    async publish(a) {
      const checked = await check(a)
      if (!checked.ok) return checked
      if (a.kind === 'persona') {
        const dirs = personaDirs(home)
        await mkdir(dirs.active, { recursive: true })
        await writeFile(join(dirs.active, `${a.name}.md`), a.text, 'utf8')
        return { ok: true, problems: [] }
      }
      const read = parseTemplate(a.name, a.text)
      if (!read.ok) return { ok: false, problems: read.problems }
      const drafted = await writeDraft(home, read.template)
      if ('problem' in drafted) return { ok: false, problems: [drafted.problem] }
      const published = await publishTemplate({
        home,
        name: a.name,
        personas: (await readPersonas(home)).personas,
      })
      return published.kind === 'refused'
        ? { ok: false, problems: published.problems }
        : { ok: true, problems: [] }
    },
    propose,
    async openPullRequest(a) {
      await opts.forge.openPullRequest(a)
      await append(log, {
        type: 'pull-request',
        at: opts.now(),
        branch: a.branch,
        title: a.title,
        paths: a.paths,
      })
    },
    postStatus: (a) => opts.forge.postStatus(a),
  }
}

/**
 * What the server would have in the repository besides its pages: every live
 * note, one file per scope, verbatim; the personas written here; and the
 * template drafts as they are written.
 */
export async function syncDesired(opts: {
  home: string
  notes: ServerNotes
  people: People
}): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const shared = opts.notes.shared().all()
  const organisation = shared.filter((one) => one.scope === null).map((one) => one.text)
  out.set(
    notesPath({ kind: 'organisation' }),
    renderNotesFile("The organisation's notes", organisation),
  )
  const projects = new Map<string, string[]>()
  for (const one of shared) {
    if (one.scope === null || one.scope.includes('/')) continue
    projects.set(one.scope, [...(projects.get(one.scope) ?? []), one.text])
  }
  for (const [project, texts] of projects) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(project)) continue
    out.set(
      notesPath({ kind: 'project', project }),
      renderNotesFile(`Notes about ${project}`, texts),
    )
  }
  for (const user of opts.people.users) {
    if (!USER_ID.test(user.id)) continue
    const texts = opts.notes
      .personal(user.id)
      .all()
      .map((one) => one.text)
    if (texts.length === 0) continue
    out.set(
      notesPath({ kind: 'personal', owner: user.id }),
      renderNotesFile(`${user.id}'s notes`, texts),
    )
  }
  const files = async (dir: string, ext: RegExp) => {
    try {
      return (await readdir(dir)).filter((name) => ext.test(name) && !name.startsWith('.'))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw err
    }
  }
  const personas = personaDirs(opts.home).active
  for (const name of await files(personas, /\.md$/)) {
    out.set(`personas/${name}`, await readFile(join(personas, name), 'utf8'))
  }
  const drafts = templateDirs(opts.home).drafts
  for (const name of await files(drafts, /\.ya?ml$/)) {
    out.set(`templates/${name}`, await readFile(join(drafts, name), 'utf8'))
  }
  return out
}
