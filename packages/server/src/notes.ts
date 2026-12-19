import { appliesTo, type Note, scopesOf } from '@tade/core/memory'
import { Memory, type Noted } from '@tade/workbench/memory'
import { type People, type Person, userDir } from './home.ts'

// Notes on a server (design §5.3): what a person told Tade, verbatim,
// append-only, and a retired one removed with who and why kept — today's
// `memory.jsonl`, read by today's `Memory` — with an owner, rules for who may
// write and retire, and what each agent is told.
//
// | Kind         | Kept in                    | Scope              |
// |--------------|----------------------------|--------------------|
// | personal     | users/<id>/memory.jsonl    | a task, a project or everything |
// | project      | memory.jsonl (the server's) | the project's name |
// | organisation | memory.jsonl               | everything (null)  |
// | task         | memory.jsonl               | the task's id      |
//
// Personal notes get a file per user, not an owner column, because a file can
// be exported and erased on its own while the shared one stays append-only. In
// personal mode there is one user, so a personal note and an organisation note
// reach the same agents; the difference starts to matter when a team joins.
//
// **Agents never write notes.** They propose one at the end of a task, and a
// proposal becomes a note only when a person keeps it: so every write here
// names the user whose words it is.

export type NoteKind = 'personal' | 'project' | 'organisation' | 'task'

/** Who may do something to a note, by the rules of §5.3; null where they may, a sentence why not otherwise. */
export function mayWrite(kind: NoteKind, who: Person, owner?: string): string | null {
  if (kind === 'personal') {
    return owner === who.id ? null : 'a personal note is written by its owner alone'
  }
  if (kind === 'organisation') {
    return who.role === 'owner' || who.role === 'admin'
      ? null
      : "an organisation's note is written by an admin; anyone may propose one"
  }
  // Project and task notes: anyone who can start work there. Until team mode,
  // that is everybody the server has.
  return null
}

/** Whether `who` may retire `note`, of this kind; null where they may. */
export function mayRetire(
  kind: NoteKind,
  who: Person,
  note: Pick<Note, 'by'>,
  owner?: string,
): string | null {
  if (kind === 'personal') {
    return owner === who.id ? null : 'a personal note is retired by its owner alone'
  }
  const admin = who.role === 'owner' || who.role === 'admin'
  if (kind === 'organisation') return admin ? null : "an organisation's note is retired by an admin"
  return admin || note.by === who.id
    ? null
    : `a ${kind} note is retired by whoever wrote it, or an admin`
}

/** The scope a shared note of a kind is written under. */
function scopeFor(kind: Exclude<NoteKind, 'personal'>, scope: string | undefined): string | null {
  if (kind === 'organisation') {
    if (scope !== undefined)
      throw new Error("an organisation's note is about everything, so it names no scope")
    return null
  }
  if (!scope?.trim()) throw new Error(`a ${kind} note names its ${kind}`)
  const isTask = scope.includes('/')
  if (kind === 'task' && !isTask) throw new Error(`${scope} is not a task's id (<project>/<name>)`)
  if (kind === 'project' && isTask) throw new Error(`${scope} is a task, not a project`)
  return scope
}

/** What an agent or an orchestrator is told, each kind under its own heading. */
export interface Told {
  /** What everybody is told. */
  organisation: Note[]
  /** What the team said about the project. */
  project: Note[]
  /** What was said about the task itself. */
  task: Note[]
  /** What the requester told Tade, about this or about everything: theirs, and only theirs. */
  personal: Note[]
}

export class ServerNotes {
  private readonly home: string
  private readonly people: () => People

  constructor(home: string, people: () => People) {
    this.home = home
    this.people = people
  }

  private who(id: string): Person {
    const found = this.people().users.find((one) => one.id === id)
    if (!found) throw new Error(`${id} is not somebody who uses this server`)
    return found
  }

  /** One user's own notes. */
  personal(user: string): Memory {
    return Memory.open(userDir(this.home, user))
  }

  /** The project, organisation and task notes. */
  shared(): Memory {
    return Memory.open(this.home)
  }

  /**
   * Write a person's words down, verbatim, as a note of a kind: refused where
   * the rules say they may not. `by` is the user whose words they are.
   */
  remember(opts: {
    by: string
    kind: NoteKind
    text: string
    /** The project or task a shared note is about; a personal note's scope, null for everything. */
    scope?: string
    /** Whose personal note it is; the writer's own unless said. */
    owner?: string
    summary?: string
    now?: number
  }): Noted {
    const who = this.who(opts.by)
    const owner = opts.owner ?? opts.by
    const refused = mayWrite(opts.kind, who, owner)
    if (refused) throw new Error(refused)
    const now = opts.now ?? Date.now()
    if (opts.kind === 'personal') {
      return this.personal(owner).remember(
        opts.text,
        opts.scope ?? null,
        who.id,
        now,
        opts.summary ?? null,
      )
    }
    return this.shared().remember(
      opts.text,
      scopeFor(opts.kind, opts.scope),
      who.id,
      now,
      opts.summary ?? null,
    )
  }

  /** Stop telling anybody a note, with the sentence why: refused where the rules say they may not. */
  retire(opts: {
    by: string
    kind: NoteKind
    at: string
    text?: string
    because: string
    owner?: string
    now?: number
  }): Note {
    const who = this.who(opts.by)
    const owner = opts.owner ?? opts.by
    const memory = opts.kind === 'personal' ? this.personal(owner) : this.shared()
    const found = memory
      .all()
      .find((one) => one.at === opts.at && (opts.text === undefined || one.text === opts.text))
    if (!found) throw new Error(`no note was taken at ${opts.at}`)
    const refused = mayRetire(opts.kind, who, found, owner)
    if (refused) throw new Error(refused)
    return memory.retire(
      { at: opts.at, ...(opts.text !== undefined ? { text: opts.text } : {}) },
      opts.because,
      who.id,
      opts.now,
    )
  }

  /**
   * "Make this a project note": a personal note copied, verbatim, into the
   * shared file with `by` the person who promoted it, and the personal one
   * retired with the reason that it moved.
   */
  promote(opts: {
    by: string
    at: string
    text?: string
    to: 'project' | 'organisation'
    project?: string
    now?: number
  }): Note {
    const who = this.who(opts.by)
    const refusedHere = mayRetire('personal', who, { by: who.id }, who.id)
    if (refusedHere) throw new Error(refusedHere)
    const refusedThere = mayWrite(opts.to, who)
    if (refusedThere) throw new Error(refusedThere)
    const mine = this.personal(who.id)
    const found = mine
      .all()
      .find((one) => one.at === opts.at && (opts.text === undefined || one.text === opts.text))
    if (!found) throw new Error(`no note of yours was taken at ${opts.at}`)
    const now = opts.now ?? Date.now()
    const scope = scopeFor(opts.to, opts.to === 'project' ? opts.project : undefined)
    const moved = this.shared().remember(found.text, scope, who.id, now, found.summary ?? null)
    mine.retire(
      { at: found.at, text: found.text },
      opts.to === 'project'
        ? `moved to the notes of ${opts.project}`
        : "moved to the organisation's notes",
      who.id,
      now,
    )
    return moved
  }

  /**
   * What an agent working for `requester` is told: the organisation's notes,
   * the project's, the task's, and its requester's personal notes — never those
   * of somebody who merely steers, reviews or approves it.
   */
  toldTo(opts: { requester: string; project?: string; task?: string }): Told {
    this.who(opts.requester)
    const shared = this.shared().all()
    const about = (scope: string | undefined) =>
      scope === undefined ? [] : shared.filter((one) => scopesOf(one).includes(scope))
    const here = opts.task ?? opts.project ?? null
    return {
      organisation: shared.filter((one) => scopesOf(one).includes(null)),
      project: about(opts.project),
      task: about(opts.task),
      personal: this.personal(opts.requester)
        .all()
        .filter((one) => appliesTo(one, here)),
    }
  }

  /** What a user's own orchestrator is told: everybody's, the project's where it is talking about one, and theirs. */
  forOrchestrator(user: string, project?: string): Told {
    return this.toldTo({ requester: user, ...(project !== undefined ? { project } : {}) })
  }
}
