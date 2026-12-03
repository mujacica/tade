import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { expandHome, printable, runProgram, type TaskFile, taskDir } from '@tade/core'
import type { Answer, Remote, RemoteLink } from '@tade/remotes-core'
import {
  TAKE_CONTEXT_MOST,
  TAKE_FILES,
  TAKE_FILES_MOST,
  type Take,
  type TakeAnswer,
  TakeAnswerSchema,
} from '@tade/web'
import { contextDocument, taskContextPath } from '@tade/workbench/tasks'
import { type Wiring, why } from './context.ts'

// What moving a task to another machine reads, asks and does here
// (`moves.ts`): the parts of a `Take` read off the task — its context file
// and links, and where it begins — the asking itself, and the task removed
// here once that machine has it. Beside the flow rather than in it, so
// neither is over its budget.

/** Over the link already up, as this machine's owner there. Throws what to say where it was not taken. */
export async function askThere(
  reach: { link: RemoteLink; remote: Remote },
  machine: string,
  take: Take,
): Promise<TakeAnswer> {
  return answerOf(machine, waitsRead(machine, take, await call(reach, machine, take)))
}

/**
 * No answer came back — the link went mid-request — so whether the work was
 * taken there is not known. Never read as a no: work that may be queued there
 * is not picked up here, which would run it on both machines. Asked again
 * with the same id it is answered the same (`takenBefore`), so asking again is
 * how it is found out.
 */
export class NoAnswer extends Error {}

/**
 * A take's id where it is not a hand-over's: the same for the same queued
 * work however often it is sent, so a machine that took it once answers
 * `already` rather than making it twice.
 */
export function queuedTakeId(machine: string, task: string, created: Date): string {
  return createHash('sha256')
    .update(`${machine}\n${task}\n${created.toISOString()}`)
    .digest('hex')
    .slice(0, 32)
}

/**
 * What a task says about itself that goes with it, beside its words: read off
 * its own file, so a field added there is added here in one place. Not its
 * model, harness or account — each is the machine's it ran on.
 */
export function carriedOf(
  file: TaskFile,
): Pick<Take, 'done' | 'produces' | 'effort' | 'touches' | 'title'> {
  const touches = file.start?.touches ?? []
  return {
    ...(file.done ? { done: file.done } : {}),
    ...(file.produces ? { produces: file.produces } : {}),
    ...(file.effort ? { effort: file.effort } : {}),
    ...(touches.length > 0 ? { touches } : {}),
    ...(file.title && file.title_named ? { title: file.title } : {}),
  }
}

/**
 * The files attached to a task, as far as one request carries, and the names
 * of those it does not. A folder that is not there is a task with none.
 */
export async function filesOf(
  wire: Wiring,
  task: string,
): Promise<{ files: NonNullable<Take['files']>; left: string[] }> {
  const dir = join(taskDir(wire.opts.home, task), 'attachments')
  let names: string[]
  try {
    names = (await readdir(dir)).sort()
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { files: [], left: [] }
    throw new Error(`${task}'s attached files could not be read: ${why(err)}`)
  }
  const files: NonNullable<Take['files']> = []
  const left: string[] = []
  let room = TAKE_FILES_MOST
  for (const name of names) {
    const path = join(dir, name)
    const about = await stat(path)
    if (!about.isFile()) continue
    if (files.length >= TAKE_FILES || about.size > room) {
      left.push(name)
      continue
    }
    room -= about.size
    files.push({ name, data: (await readFile(path)).toString('base64') })
  }
  return { files, left }
}

/**
 * Whether that machine would take exactly this and where it would stand there,
 * asked before anything is done. Not asked again with less: a Tade that cannot
 * read all of it could not be sent all of it.
 */
export async function askWhether(
  reach: { link: RemoteLink; remote: Remote },
  machine: string,
  take: Take,
): Promise<TakeAnswer> {
  // The files by name alone: what they hold is not read until it goes.
  const files = take.files?.map((one) => ({ name: one.name, data: '' }))
  const asked = { ...take, ...(files === undefined ? {} : { files }), check: true }
  const answer = await call(reach, machine, asked)
  if (older(answer)) {
    throw new Error(
      `${machine}'s Tade is older than this one and cannot read all of this work. Update it there (tade update), then try again.`,
    )
  }
  return answerOf(machine, answer)
}

/** What a Tade older than these reads as a field it has not got. */
const NEWER = ['produces', 'effort', 'touches', 'title', 'files', 'start'] as const

/** What of those a take carries, by what a person calls each. */
function newerIn(take: Take): string[] {
  const called: Record<(typeof NEWER)[number], string> = {
    produces: `the document it produces (${take.produces})`,
    effort: `its effort (${take.effort})`,
    touches: 'what it says it will change',
    title: 'its title',
    files: 'its attached files',
    start: 'that it is to start now',
  }
  return NEWER.filter((field) => take[field] !== undefined).map((field) => called[field])
}

/**
 * A hand-over's take, with its id — asked again without it of a machine too
 * old to read one, whose strict reading refuses a field it does not know as
 * a request that made no sense, having made nothing. Whether the id was read.
 */
export async function askHanding(
  reach: { link: RemoteLink; remote: Remote },
  machine: string,
  take: Take,
): Promise<{ answer: TakeAnswer; readId: boolean }> {
  const answer = await call(reach, machine, take)
  if (!older(answer)) {
    return {
      answer: answerOf(machine, waitsRead(machine, take, answer)),
      readId: take.handOver !== undefined,
    }
  }
  // Read strictly by a Tade that has not got a field: it made nothing. Asked
  // again without the newest of them, and what did not go is said.
  const left = newerIn(take)
  if (left.length > 0) {
    const bare = { ...take }
    for (const field of NEWER) delete bare[field]
    const came = await askHanding(reach, machine, bare)
    if (!came.answer.took) return came
    const said = `${came.answer.said} Its Tade is older than this one and could not be told ${left.join(', ')}: update Tade on ${machine}.`
    return { ...came, answer: { ...came.answer, said } }
  }
  const { handOver, ...without } = take
  if (handOver === undefined) {
    return { answer: answerOf(machine, waitsRead(machine, take, answer)), readId: false }
  }
  return { answer: await askThere(reach, machine, without), readId: false }
}

/** Refused for its shape: a field it does not know, or more than it reads. */
function older(answer: Answer): boolean {
  return answer.status === 400 || answer.status === 413
}

/** An answer, or why a refusal of its shape is about what the work waits on. */
function waitsRead(machine: string, take: Take, answer: Answer): Answer {
  if (answer.status === 400 && take.after.length > 0) {
    throw new Error(
      `${machine}'s Tade could not read what this work waits on: it is older than waits across machines. Update it there (tade update), then try again.`,
    )
  }
  return answer
}

/**
 * Over a call of its own rather than the held link's quick request: making
 * the work there may fetch a branch first, which takes longer than a look
 * at a screen is given (`CALL_MS`, against `REQUEST_MS`).
 */
async function call(
  reach: { link: RemoteLink; remote: Remote },
  machine: string,
  take: Take,
): Promise<Answer> {
  let answer: Answer
  // No waits are left out rather than sent empty: a Tade older than waits
  // across machines reads its body strictly, and refuses a field it has not got.
  const { after, ...bare } = take
  try {
    answer = await reach.link.call(reach.remote, '/api/take', after.length > 0 ? take : bare)
  } catch (err) {
    throw new NoAnswer(
      `${machine}: ${printable(why(err))} — it may have been taken there, so it is kept parked here rather than run on both: Start on ${machine} again once it is linked, which is answered the same if it was`,
    )
  }
  if (answer.status === 404) {
    throw new Error(
      `${machine}'s Tade cannot take work from another machine: it is older than this one. Update it there (tade update), then try again.`,
    )
  }
  return answer
}

/** What that machine answered, read for its shape. Throws what to say where it refused. */
function answerOf(machine: string, answer: Answer): TakeAnswer {
  const read = TakeAnswerSchema.safeParse(answer.body)
  if (answer.status !== 200 || !read.success) {
    const said = (answer.body as { said?: unknown } | null)?.said
    throw new Error(
      `${machine} refused it: ${typeof said === 'string' ? printable(said) : `it answered ${answer.status}`}`,
    )
  }
  return read.data
}

/** Its context file's text, with the links it ends in handed over as links. */
export async function contextOf(
  wire: Wiring,
  task: string,
  file: TaskFile,
): Promise<{ context: string; links: { title: string; url: string }[] }> {
  const links = file.links.map(({ title, url }) => ({ title, url }))
  let text = ''
  try {
    text = await readFile(taskContextPath(wire.opts.home, task), 'utf8')
  } catch (err) {
    // No context file is a task made with nothing to say beyond its words;
    // one that is there and will not read is not that.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`${task}'s context file could not be read: ${why(err)}`)
    }
  }
  // What `contextDocument` wrote is the context and then its links: handed
  // over as two, so the other machine writes the same file rather than the
  // links twice. A file somebody edited since is handed over whole.
  const block = contextDocument('', links)
  const own = block !== '' && text.endsWith(block) ? text.slice(0, -block.length).trim() : text
  if (own.length > TAKE_CONTEXT_MOST) {
    throw new Error(
      `${task}'s context file is ${Math.round(own.length / 1000)} kB, more than one request to another machine carries (${TAKE_CONTEXT_MOST / 1000} kB): shorten it first.`,
    )
  }
  // Written to since it was made, the file no longer ends in its links, and its
  // links are the task's all the same: listed twice there rather than lost.
  return { context: own, links }
}

/** Work that begins on a review's branch begins there on the same branch, as origin has it. */
export async function beginsOf(
  wire: Wiring,
  task: string,
  project: string,
  from: string,
): Promise<NonNullable<Take['begins']>> {
  const branch = from.startsWith('origin/') ? from.slice('origin/'.length) : null
  const root = rootOf(wire, project)
  if (branch === null || root === null) {
    throw new Error(
      `${task} begins on ${from}, which is not a branch on origin, so another machine could not begin there.`,
    )
  }
  const head = await runProgram('git', ['-C', root, 'rev-parse', '--verify', `${from}^{commit}`], {
    timeoutMs: 10_000,
  })
  if (head.code !== 0) throw new Error(`${task} begins on ${from}, which is not here to read.`)
  return { branch, head: head.stdout.trim() }
}

/**
 * Removed here once the other machine has it: null, or why it could not be.
 * Where it is, as the journal said when it was made — it has not started, so
 * nothing has moved it since.
 */
export async function removeHere(
  wire: Wiring,
  task: string,
  project: string,
): Promise<string | null> {
  const client = wire.opts.client
  const [made] = await client.log.read({ task, types: ['task_created'] })
  const worktree = typeof made?.detail.worktree === 'string' ? made.detail.worktree : null
  const branch = typeof made?.detail.branch === 'string' ? made.detail.branch : ''
  const root = rootOf(wire, project)
  if (worktree === null || root === null) return 'the journal does not say where it is'
  try {
    const result = await client.removeTask({ root, worktree, branch, task, force: true })
    return result.removed ? null : result.reason
  } catch (err) {
    return why(err)
  }
}

/** The root of a project here, as the config has it; or null where it has none. */
function rootOf(wire: Wiring, project: string): string | null {
  const projects = wire.opts.config.projects
  const configured = Object.hasOwn(projects, project) ? projects[project] : undefined
  return configured === undefined ? null : expandHome(configured.root)
}
