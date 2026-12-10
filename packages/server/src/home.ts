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
  /** Personal: one owner, subscriptions allowed. Team mode is phase 6. */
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

/** One person who uses the server. Their id is all the journal ever says of them. */
const Person = z.strictObject({
  id: z.string().regex(USER_ID),
  role: z.enum(['owner', 'admin', 'member']),
  /** What they are called, where they said: personal data, kept here and nowhere else. */
  name: z.string().min(1).max(200).optional(),
  /**
   * Who they are on a platform: `<integration>:<its id for them>`, as
   * `slack:T0123:U0456`. Linked by whoever holds the server's machine
   * (`linkIdentity`), never by anything a message says (design §7.2).
   */
  linked: z.array(z.string().regex(IDENTITY)).max(50).optional(),
})
export type Person = z.infer<typeof Person>

const People = z.strictObject({
  users: z.array(Person).min(1),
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
    users: people.users.map((one) =>
      one.id === user ? { ...one, linked: [...(one.linked ?? []), identity] } : one,
    ),
  }
  People.parse(next)
  await writeAtomically(
    join(home, 'people.yaml'),
    `# Who uses this server. The journal names them only by id.\n${stringify(next)}`,
  )
  return { people: next, already: false }
}
