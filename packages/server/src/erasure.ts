import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { TadeEvent } from '@tade/core/events'
import { projectDir, taskDir } from '@tade/core/home'
import { parseDocument } from 'yaml'
import { type People, userDir } from './home.ts'
import { activeUser, type Mode, may } from './people.ts'

// Export and erasure of one user of a Tade Server (design §6.3, §14.3 #7).
//
// **What is a person's own, and where it is.** Their content is already in
// their own folder (`users/<id>/`: notes, their orchestrator's conversation
// and session, answers, documents), and their entry in `people.yaml`. The
// journal names them only by id, and holds their words in one place: the
// lines they caused (`actor`) that carry what they said (`said`,
// `intent_spoken`), and a thread made a task's carries the words that began it
// (`conversation_attached`'s `intent`). Their tasks keep the words that began
// them in `task.yaml` (`intent_spoken`), and a task's thread and conversation
// keep each message beside its author.
//
// **Export** writes all of that out, as it is, for the person to take.
//
// **Erasure** is a team's, a deliberate act and never a setting: their words
// are blanked wherever the journal and their tasks hold them, and the lines
// kept, so every total and the order of what happened still stand; their
// folder and their entry go. The id stays, and nothing says whose it was.
// Only somebody taken off already is erased — taking off is the act that
// stops them, erasure the one that forgets them — and only by whoever may
// manage them, never themselves and never the owner.

/** The detail fields that hold somebody's own words, wherever a line carries them. */
export const WORDS = ['text', 'intent', 'words', 'prompt'] as const

/**
 * The line with `user`'s words blanked, or null for a line that holds none of
 * theirs: what they said (`actor`), and the words a thread of theirs began a
 * task with (`conversation_attached`, `for`). A blank stays a blank, so
 * erasing twice rewrites nothing.
 */
export function blankedFor(user: string, event: TadeEvent): TadeEvent | null {
  const theirs =
    event.actor === user || (event.type === 'conversation_attached' && event.for === user)
  if (!theirs) return null
  let changed = false
  const detail: Record<string, unknown> = { ...event.detail }
  for (const key of WORDS) {
    if (typeof detail[key] === 'string' && detail[key] !== '') {
      detail[key] = ''
      changed = true
    }
  }
  return changed ? { ...event, detail: { ...detail, erased: true } } : null
}

/**
 * Who may erase `user`, or why not, in words: a team's server, somebody using
 * it who may manage people, never themselves, never the owner, an admin only
 * by the owner, and only somebody already taken off.
 */
export function erasable(people: People, mode: Mode, by: string, user: string): void {
  if (mode !== 'team')
    throw new Error('erasing somebody is a team’s: a personal server has one user, its owner')
  const asker = activeUser(people, mode, by)
  if (!asker || !may(asker.role, 'manage')) throw new Error(`${by} may not erase anybody`)
  if (by === user) throw new Error('nobody erases themselves: an admin does')
  const target = people.users.find((one) => one.id === user)
  if (!target) throw new Error(`${user} does not use this server`)
  if (target.role === 'owner') throw new Error('the owner is never erased')
  if (target.role === 'admin' && asker.role !== 'owner')
    throw new Error('only the owner erases an admin')
  if (target.disabled === undefined)
    throw new Error(
      `${user} still uses the server: take them off first (tade server people disable ${user})`,
    )
}

/** `fallback` where the file is not there; anything else that went wrong, thrown. */
function orMissing<T>(fallback: T): (cause: unknown) => T {
  return (cause) => {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw cause
  }
}

/** Every task folder in a server's home, by id (`project/name`). */
async function taskIds(home: string): Promise<string[]> {
  const projects = await readdir(dirname(projectDir(home, 'x'))).catch(orMissing<string[]>([]))
  const ids: string[] = []
  for (const project of projects) {
    const names = await readdir(join(projectDir(home, project), 'tasks')).catch(
      orMissing<string[]>([]),
    )
    for (const name of names) ids.push(`${project}/${name}`)
  }
  return ids
}

/** Whose a task is, as its file says (`for`; absent is the owner's); null for none readable. */
async function taskFor(home: string, task: string): Promise<string | null | undefined> {
  const text = await readFile(join(taskDir(home, task), 'task.yaml'), 'utf8').catch(orMissing(null))
  if (text === null) return null
  const doc = parseDocument(text)
  const owner = doc.get('for')
  return typeof owner === 'string' ? owner : undefined
}

/**
 * A conversation file with `user`'s lines' words blanked: how many it blanked,
 * and how many torn lines of theirs it dropped.
 */
async function blankLines(path: string, user: string): Promise<{ blanked: number; torn: number }> {
  const text = await readFile(path, 'utf8').catch(orMissing(null))
  if (text === null) return { blanked: 0, torn: 0 }
  let blanked = 0
  let torn = 0
  // Every writer (`Conversations.write`) puts `author` before `text`, so a
  // torn line holding their words names them first; one cut before that holds
  // none of anybody's words.
  const theirs = `"author":${JSON.stringify(user)}`
  const lines: string[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      lines.push(line)
      continue
    }
    let one: { author?: unknown; text?: unknown }
    try {
      one = JSON.parse(line) as { author?: unknown; text?: unknown }
    } catch {
      // A torn line no reader can read (`Conversations` skips it) still holds
      // the words on disk: one naming them goes, and is counted; any other is
      // left as it is.
      if (line.includes(theirs)) torn++
      else lines.push(line)
      continue
    }
    if (one.author !== user || typeof one.text !== 'string' || one.text === '') {
      lines.push(line)
      continue
    }
    blanked++
    lines.push(JSON.stringify({ ...one, text: '', erased: true }))
  }
  if (blanked > 0 || torn > 0) await writeFile(path, lines.join('\n'), { mode: 0o600 })
  return { blanked, torn }
}

/**
 * Everything in the server's files that is `user`'s, blanked or gone: their
 * lines in every task's thread and conversation, the words their own tasks
 * began with, and their own folder. Answers counts, never words: `torn` is
 * the lines of theirs no reader could read, dropped rather than blanked.
 */
export async function eraseFiles(
  home: string,
  user: string,
): Promise<{ messages: number; torn: number; tasks: number; folder: boolean }> {
  let messages = 0
  let torn = 0
  let tasks = 0
  for (const task of await taskIds(home)) {
    const dir = taskDir(home, task)
    for (const name of ['thread.jsonl', 'conversation.jsonl']) {
      const done = await blankLines(join(dir, name), user)
      messages += done.blanked
      torn += done.torn
    }
    if ((await taskFor(home, task)) !== user) continue
    const path = join(dir, 'task.yaml')
    const doc = parseDocument(await readFile(path, 'utf8'))
    if (doc.get('intent_spoken') === '') continue
    doc.set('intent_spoken', '')
    await writeFile(path, doc.toString(), { mode: 0o600 })
    tasks++
  }
  const folder = userDir(home, user)
  const had = await readdir(folder).then(() => true, orMissing(false))
  await rm(folder, { recursive: true, force: true })
  return { messages, torn, tasks, folder: had }
}

/**
 * Everything of `user`'s written out to `to`, a folder that must be new or
 * empty: their entry (`person.json`), the journal's lines for them or by them
 * (`journal.jsonl`, given here oldest first), their own folder (`users/`), and
 * their tasks' files, threads and conversations (`tasks/<project>/<name>/`).
 * Answers counts.
 */
export async function exportFiles(
  home: string,
  people: People,
  user: string,
  lines: readonly TadeEvent[],
  to: string,
): Promise<{ lines: number; files: number }> {
  const person = people.users.find((one) => one.id === user)
  if (!person) throw new Error(`${user} does not use this server`)
  await mkdir(to, { recursive: true, mode: 0o700 })
  if ((await readdir(to)).length > 0)
    throw new Error(`${to} is not empty, so nothing was written there`)
  let files = 0
  await writeFile(join(to, 'person.json'), `${JSON.stringify(person, null, 2)}\n`, { mode: 0o600 })
  files++
  await writeFile(
    join(to, 'journal.jsonl'),
    lines.map((one) => `${JSON.stringify(one)}\n`).join(''),
    {
      mode: 0o600,
    },
  )
  files++
  const own = userDir(home, user)
  const hasOwn = await readdir(own).then(() => true, orMissing(false))
  if (hasOwn) {
    await cp(own, join(to, 'users', user), { recursive: true })
    files += await countFiles(join(to, 'users', user))
  }
  for (const task of await taskIds(home)) {
    if ((await taskFor(home, task)) !== user) continue
    const from = taskDir(home, task)
    for (const name of ['task.yaml', 'thread.jsonl', 'conversation.jsonl']) {
      const text = await readFile(join(from, name)).catch(orMissing(null))
      if (text === null) continue
      const dir = join(to, 'tasks', task)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeFile(join(dir, name), text, { mode: 0o600 })
      files++
    }
  }
  return { lines: lines.length, files }
}

async function countFiles(dir: string): Promise<number> {
  let n = 0
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    n += entry.isDirectory() ? await countFiles(join(dir, entry.name)) : 1
  }
  return n
}

/**
 * Every file under `dir`, by its path there with `/` between the parts: as
 * text where it reads back as the same bytes, base64 where it does not. What an
 * export written by `exportFiles` is handed to a browser as.
 */
export async function readBundle(
  dir: string,
  under = '',
): Promise<Record<string, { text: string } | { base64: string }>> {
  const out: Record<string, { text: string } | { base64: string }> = {}
  for (const entry of await readdir(join(dir, under), { withFileTypes: true })) {
    const at = under === '' ? entry.name : `${under}/${entry.name}`
    if (entry.isDirectory()) Object.assign(out, await readBundle(dir, at))
    else if (entry.isFile()) {
      const bytes = await readFile(join(dir, at))
      const text = bytes.toString('utf8')
      out[at] = Buffer.from(text, 'utf8').equals(bytes)
        ? { text }
        : { base64: bytes.toString('base64') }
    }
  }
  return out
}
