import { randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type Epoch, isEpoch } from '@tade/core/feeds'
import { parse, stringify } from 'yaml'
import { z } from 'zod'

// A server's home (design §6.3): a Tade home with people in it.
//
//   /var/lib/tade-server
//   ├─ journal/          the one journal, in sealed segments (`@tade/journal`)
//   ├─ journal.db        its index: derived, deletable
//   ├─ said.db           what was said in every conversation, to search: derived, deletable
//   ├─ machines/<node>/  each node's journal, held as a feed
//   ├─ users/<id>/       what is one user's alone: memory.jsonl, orchestrator/, documents/
//   ├─ memory.jsonl      the project, organisation and task notes
//   ├─ projects/…        task files, as local Tade keeps them
//   ├─ server.json       which server this is, and its journal's epoch
//   ├─ people.yaml       who uses it: the one told file personal data lives in
//   └─ run/server.sock   where other processes on this machine hand the writer a line
//
// It is its own home, never a local Tade's (`TADE_SERVER_HOME`, or
// `/var/lib/tade-server`), so a server built beside today's Tade on one machine
// reads nothing of it (§10.6).

/** Where the server keeps everything, unless `TADE_SERVER_HOME` or `--home` says otherwise. */
export const SERVER_HOME = '/var/lib/tade-server'

export function serverHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.TADE_SERVER_HOME ?? SERVER_HOME
}

export const journalDir = (home: string) => join(home, 'journal')
export const indexPath = (home: string) => join(home, 'journal.db')
export const saidPath = (home: string) => join(home, 'said.db')
export const machinesDir = (home: string) => join(home, 'machines')
export const usersDir = (home: string) => join(home, 'users')
export const socketPath = (home: string) => join(home, 'run', 'server.sock')

/** A user's id: opaque, so the journal names nobody once `people.yaml` forgets them. */
export const USER_ID = /^u_[a-z0-9]{1,32}$/

/** The folder of what is one user's alone; refused for anything that is not a user's id. */
export function userDir(home: string, user: string): string {
  if (!USER_ID.test(user)) throw new Error(`${JSON.stringify(user)} is not a user's id (u_…)`)
  return join(usersDir(home), user)
}

/**
 * Who a line says caused it (design §6.3): a user, their orchestrator, a task's
 * agent, an integration, a node, or the server itself.
 */
export const ACTOR =
  /^(u_[a-z0-9]{1,32}|orchestrator:u_[a-z0-9]{1,32}|agent:[A-Za-z0-9._/-]{1,200}|integration:[a-z0-9-]{1,40}|node:[a-z0-9][a-z0-9-]{0,62}|system)$/

/** Whether a value is somebody a line may say caused it. */
export function isActor(value: unknown): value is string {
  return typeof value === 'string' && ACTOR.test(value)
}

/** Which server this is, kept in its home across restarts. */
const ServerFile = z.strictObject({
  /** Sixteen hex digits, minted once. */
  id: z.string().regex(/^[0-9a-f]{16}$/),
  /**
   * The journal's epoch. It changes only when the journal's history is lost —
   * a restore, or an erasure — never at a restart, so a client's cursor
   * `(epoch, seq)` survives one (the pairing spike's finding, §2.3 #3).
   */
  epoch: z.custom<Epoch>(isEpoch),
  created: z.string(),
  /**
   * Personal: one owner, subscriptions allowed. Team: users with roles, each
   * with their own orchestrator; reconfigured by `tade server mode` (§7.1).
   */
  mode: z.enum(['personal', 'team']),
})
export type ServerFile = z.infer<typeof ServerFile>

const hex16 = () => randomBytes(8).toString('hex')

async function writeAtomically(path: string, text: string): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`
  await writeFile(tmp, text, { mode: 0o600 })
  await rename(tmp, path)
}

/**
 * Which server this home is: read, or minted the first time. A file that will
 * not read is never minted over — that would be a new epoch nobody asked for,
 * and every client starting its streams again — so it is refused, with where.
 */
export async function ensureServerFile(
  home: string,
  now: number = Date.now(),
): Promise<{ file: ServerFile; made: boolean }> {
  const path = join(home, 'server.json')
  const text = await readFile(path, 'utf8').catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return null
    throw cause
  })
  if (text !== null) {
    const refused = (why: string) =>
      new Error(
        `${path} does not say which server this is (${why}); it was left as it is. Restore it, or move it aside to begin a new epoch.`,
      )
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch (cause) {
      throw refused(cause instanceof Error ? cause.message : String(cause))
    }
    const parsed = ServerFile.safeParse(raw)
    if (!parsed.success) throw refused(parsed.error.issues[0]?.message ?? 'not its shape')
    return { file: parsed.data, made: false }
  }
  const at = new Date(now).toISOString()
  const file: ServerFile = {
    id: hex16(),
    epoch: { id: hex16(), at },
    created: at,
    mode: 'personal',
  }
  await writeAtomically(path, `${JSON.stringify(file, null, 2)}\n`)
  return { file, made: true }
}

/**
 * A new epoch, for when the journal's history was lost: a restore or an
 * erasure. Everything holding a cursor into this journal starts its streams
 * again. Never at a restart.
 */
export async function bumpEpoch(home: string, now: number = Date.now()): Promise<ServerFile> {
  const { file } = await ensureServerFile(home, now)
  const next: ServerFile = { ...file, epoch: { id: hex16(), at: new Date(now).toISOString() } }
  await writeAtomically(join(home, 'server.json'), `${JSON.stringify(next, null, 2)}\n`)
  return next
}

/** Somebody on a platform, as `people.yaml` links them: `<integration>:<its id for them>`. */
export const IDENTITY = /^[a-z][a-z0-9-]{0,39}:[A-Za-z0-9._:@-]{1,200}$/

/** What each person may do on a server (design §7.1): the owner, admins, members, and viewers who only read. */
export const ROLES = ['owner', 'admin', 'member', 'viewer'] as const
export type Role = (typeof ROLES)[number]

/** An address somebody can be reached at, as a platform or the person said it: compared lowercased. */
export const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/

/** One person who uses the server. Their id is all the journal ever says of them. */
const Person = z.strictObject({
  id: z.string().regex(USER_ID),
  role: z.enum(ROLES),
  /** What they are called, where they said: personal data, kept here and nowhere else. */
  name: z.string().min(1).max(200).optional(),
  /**
   * The address they gave when they joined: what a platform's own verified
   * address is matched against, so a match is offered to them to confirm once
   * and never links anybody by itself (design §7.2).
   */
  email: z.string().regex(EMAIL).optional(),
  /**
   * Their address was their own word when they joined, which nobody checked: a platform's
   * verified address matching it is only offered to them (`emailMatch`), never linked by
   * itself (`emailLinks`). Absent where whoever invited them wrote it, or a platform verified it.
   */
  emailUnchecked: z.literal(true).optional(),
  /**
   * Who they are on a platform: `<integration>:<its id for them>`, as
   * `slack:T0123:U0456`. Linked by whoever holds the server's machine
   * (`linkIdentity`), or by the person themselves with a link code they
   * were given signed in (`people.ts`), never by anything a message says
   * (design §7.2).
   */
  linked: z.array(z.string().regex(IDENTITY)).max(50).optional(),
  /**
   * Kept, but using the server no more: by whom — an admin, or `mode` when
   * the server went back to personal, which going to team again undoes —
   * and when. Their records stay; nothing they say runs.
   */
  disabled: z
    .strictObject({ by: z.union([z.literal('mode'), z.string().regex(USER_ID)]), at: z.string() })
    .optional(),
})
export type Person = z.infer<typeof Person>

/**
 * An invitation to use the server, by whoever may invite: the role it gives,
 * and the digest of the one secret that takes it up — never the secret,
 * which is shown once to whoever made it.
 */
const Invite = z.strictObject({
  id: z.string().regex(/^i_[0-9a-f]{8}$/),
  role: z.enum(['admin', 'member', 'viewer']),
  by: z.string().regex(USER_ID),
  /** sha256 of the secret, hex. */
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  until: z.string(),
  /** Who it is for, as whoever invited them said: a reminder, never a check. */
  name: z.string().min(1).max(200).optional(),
  email: z.string().regex(EMAIL).optional(),
  /**
   * The platform account it was asked for from (`slack:T…:U…`), where it answers an access
   * request an admin approved (`Team.approve`): linked to the user it makes, since the platform
   * proved that end when they asked. Never set by an invitation made by hand.
   */
  linked: z.string().regex(IDENTITY).optional(),
})
export type Invite = z.infer<typeof Invite>

/** How far a grant reaches into a project: seeing it, or starting work in it too. */
export const LEVELS = ['read', 'start'] as const
export type Level = (typeof LEVELS)[number]

/** A project's name, as config.yaml's `projects` keys it. */
export const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

/**
 * Who may see and start work in which project, and which projects a
 * platform's channel may start work in (design §7.1, §17 phase 6: grants).
 * Told, like the people they name, and changed only by whoever may manage
 * them (`grants.ts`, `Team`). A project not listed is every user's by their
 * role; one listed is its owner's, its admins' and the users it names alone.
 */
const Grants = z.strictObject({
  /** By project: each user it names and how far. */
  projects: z
    .record(z.string().regex(PROJECT), z.record(z.string().regex(USER_ID), z.enum(LEVELS)))
    .optional(),
  /** By channel (`<integration>:<its place>`, as `slack:C0123`): the projects work begun there may go in. */
  channels: z
    .record(z.string().regex(IDENTITY), z.array(z.string().regex(PROJECT)).max(200))
    .optional(),
})
export type Grants = z.infer<typeof Grants>

const People = z.strictObject({
  users: z.array(Person).min(1),
  invites: z.array(Invite).max(100).optional(),
  grants: Grants.optional(),
})
export type People = z.infer<typeof People>

/** The owner of a personal server, the one user it has. */
export const OWNER: Person = { id: 'u_1', role: 'owner' }

/**
 * Who uses the server (`people.yaml`, told): read, or written with the owner
 * alone the first time. In personal mode there is one user. A file that will
 * not read is refused rather than written over, because what it holds is
 * people.
 */
export async function ensurePeople(home: string): Promise<People> {
  const path = join(home, 'people.yaml')
  const text = await readFile(path, 'utf8').catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return null
    throw cause
  })
  if (text === null) {
    const people: People = { users: [OWNER] }
    await writeAtomically(
      path,
      `# Who uses this server. The journal names them only by id.\n${stringify(people)}`,
    )
    return people
  }
  let raw: unknown
  try {
    raw = parse(text)
  } catch (cause) {
    throw new Error(
      `${path} is not YAML (${cause instanceof Error ? cause.message : String(cause)}); it was left as it is`,
    )
  }
  const parsed = People.safeParse(raw)
  if (!parsed.success) {
    throw new Error(
      `${path} does not read as the server's people (${parsed.error.issues[0]?.message ?? 'unreadable'}); it was left as it is`,
    )
  }
  const owners = parsed.data.users.filter((one) => one.role === 'owner')
  if (owners.length !== 1)
    throw new Error(`${path} names ${owners.length} owners, and a server has one`)
  return parsed.data
}

/** Make the home, its owner's alone, and say why where that could not be done. */
export async function makeHome(home: string): Promise<string | null> {
  await mkdir(home, { recursive: true, mode: 0o700 })
  await mkdir(join(home, 'run'), { recursive: true, mode: 0o700 })
  return chmod(home, 0o700).then(
    () => null,
    (cause: unknown) => `could not make ${home} readable by its owner alone: ${String(cause)}`,
  )
}

/**
 * Link somebody on a platform to a user (`people.yaml`): written whole, beside
 * itself and renamed over, so a crash leaves the old file or the new one. An
 * identity linked to somebody else is refused rather than moved, because that
 * would hand one person's requests to another.
 */
export async function linkIdentity(
  home: string,
  people: People,
  user: string,
  identity: string,
): Promise<{ people: People; already: boolean }> {
  if (!IDENTITY.test(identity))
    throw new Error(`${JSON.stringify(identity)} is not <integration>:<its id for them>`)
  const person = people.users.find((one) => one.id === user)
  if (!person) throw new Error(`${JSON.stringify(user)} does not use this server`)
  const other = people.users.find((one) => one.id !== user && one.linked?.includes(identity))
  if (other) throw new Error(`${identity} is already ${other.id}'s; unlink it there first`)
  if (person.linked?.includes(identity)) return { people, already: true }
  const next: People = {
    ...people,
    users: people.users.map((one) =>
      one.id === user ? { ...one, linked: [...(one.linked ?? []), identity] } : one,
    ),
  }
  await writePeople(home, next)
  return { people: next, already: false }
}

/**
 * Write who uses the server, whole (`people.yaml`): checked against its shape
 * first, so nothing that would not read back is ever written; beside itself
 * and renamed over, so a crash leaves the old file or the new one.
 */
export async function writePeople(home: string, people: People): Promise<void> {
  const checked = People.parse(people)
  if (checked.users.filter((one) => one.role === 'owner').length !== 1)
    throw new Error('a server has one owner')
  await writeAtomically(
    join(home, 'people.yaml'),
    `# Who uses this server. The journal names them only by id.\n${stringify(checked)}`,
  )
}

/** Where a project's clone goes in the server's home. */
export const repoDir = (home: string, project: string) => join(home, 'repos', project)

/**
 * Write which mode the server is in (`server.json`), the rest of it as it was.
 * Only the server's own switch calls this (`Server.setMode`), after checking
 * what the switch must (`people.ts`'s `teamRefusals`).
 */
export async function writeMode(
  home: string,
  mode: ServerFile['mode'],
  now: number = Date.now(),
): Promise<ServerFile> {
  const { file } = await ensureServerFile(home, now)
  const next: ServerFile = { ...file, mode }
  await writeAtomically(join(home, 'server.json'), `${JSON.stringify(next, null, 2)}\n`)
  return next
}
