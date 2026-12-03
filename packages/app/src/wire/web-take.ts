import { mkdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  atOnceIn,
  expandHome,
  followWait,
  joined,
  parseWait,
  queuePaused,
  runProgram,
  taskDir,
  waitsElsewhere,
  waitThere,
} from '@tade/core'
import type { Take, TakeAnswer, WebTaking } from '@tade/web'
import { guardName, setTitle, TASK_BRANCH_PREFIX } from '@tade/workbench/tasks'
import { notice } from '../model.ts'
import { type Wiring, why } from './context.ts'

// This machine's half of work another machine of the person's hands it
// (`@tade/web`'s `taken.ts`): made queued work in one of
// this machine's projects, through the workbench's one write path for a task,
// which this window's queue then starts by its own rule — as if it had been
// planned at this keyboard, and by the person (`by: you`), because the person
// pressed for it on their other machine.
//
// **Where it begins is fetched with this machine's own credentials.** Work
// already under way arrives as a branch on the project's `origin` and the
// commit the other machine saw pushed; this window fetches that branch into
// `refs/remotes/origin/` — git's own place for it, nothing in the working tree
// moves — checks the commit is there, and makes the task a worktree that
// begins on it (`start.from`, `beginFrom`), so the agent here picks up the
// branch where the one there left it. Its branch here is this machine's own
// name for the task (`tade/<name>`), the name the other machine pushed under,
// so a push from here carries the same branch on. A dry-run push says whether
// it could push there too: a machine that cannot is said, never refused.
//
// **Every git here has a deadline and never asks**, because the window draws
// on the thread that would wait: `GIT_TERMINAL_PROMPT=0`, and a child run
// detached has no terminal for ssh to ask on, so a credential nobody can type
// is a failure in git's words rather than a hang. The person's own
// `core.sshCommand` is left as it is — it is often what names this machine's
// key.

/**
 * How long fetching the branch may take, and the dry-run push and the small
 * looks: all of it inside the one call the other machine makes (`CALL_MS`, a
 * minute), so it is answered rather than given up on there while it goes on here.
 */
const FETCH_MS = 30_000
const LOOK_MS = 10_000

/** What git is run with: the window's own environment, and nothing that asks. */
function quiet(): Record<string, string | undefined> {
  return { ...process.env, GIT_TERMINAL_PROMPT: '0' }
}

async function git(root: string, args: readonly string[], ms = LOOK_MS) {
  return runProgram('git', ['-C', root, ...args], { timeoutMs: ms, env: quiet() })
}

/** git's last word on why, on one line. */
function gitSaid(ran: { stderr: string; stdout: string; timedOut: boolean }, ms: number): string {
  if (ran.timedOut) return `it did not answer within ${ms / 1000}s`
  const lines = `${ran.stderr}\n${ran.stdout}`.split('\n').map((line) => line.trim())
  return lines.filter((line) => line !== '').at(-1) ?? 'git said nothing'
}

function no(said: string): TakeAnswer {
  return { took: false, said }
}

/** Why a name could not be a new task here, or null where it could. `from` is the machine handing it over. */
async function nameRefused(wire: Wiring, id: string, from: string): Promise<string | null> {
  const client = wire.opts.client
  try {
    await guardName(
      {
        keyOf: client.keyOf(),
        created: () => client.log.read({ types: ['task_created'] }),
        elsewhere: () => client.namesElsewhere(from),
      },
      id,
    )
    return null
  } catch (err) {
    return why(err)
  }
}

/**
 * The name a take is made under here: its own, or — where that name was made
 * here or on another of the person's machines while the two could not see each
 * other — the first free one after it, with why. A task name is never used
 * twice across the fleet, and refusing the take would strand the work on a
 * machine that may be closing. A name that came here by a take before is
 * still refused: that is the same work arriving twice, not two machines that
 * named two things alike.
 */
async function nameHere(
  wire: Wiring,
  id: string,
  from: string,
): Promise<{ id: string; renamed: string | null }> {
  const refused = await nameRefused(wire, id, from)
  if (refused === null) return { id, renamed: null }
  const came = await wire.opts.client.log.read({ task: id, types: ['task_taken'] })
  if (came.length > 0) throw new Error(refused)
  for (let n = 2; n < 50; n++) {
    const next = `${id}-${n}`
    if ((await nameRefused(wire, next, from)) === null) {
      return {
        id: next,
        renamed: `${refused.replace(/: pick another( name)?$/, '')}, so it is ${next} here`,
      }
    }
  }
  throw new Error(`${refused}, and no free name after it was found`)
}

/**
 * The answer to a hand-over this machine made already, or null where it made
 * none: what it made is `task_taken` with that hand-over's id.
 */
async function takenBefore(wire: Wiring, id: string, handOver: string): Promise<TakeAnswer | null> {
  let made: string | null
  try {
    // By the hand-over's id and not the name: a take renamed here (`nameHere`) is the same take.
    const lines = await wire.opts.client.log.read({ types: ['task_taken'] })
    made = lines.find((line) => line.detail.handOver === handOver)?.task ?? null
  } catch (err) {
    return no(`Whether ${id} was taken here before could not be read (${why(err)}).`)
  }
  if (made === null) return null
  return {
    took: true,
    task: made,
    said: `${made} was taken here already.`,
    pushes: null,
    already: true,
  }
}

/**
 * Why a wait it comes with could never be seen met here, or null: nothing has
 * ever been heard here of the machine it names, so it would hold with no day
 * on which dropping it is offered (`silentDays`). What is only behind is not
 * refused: it holds, says so, and is settled as that machine is heard.
 */
async function unheardWait(wire: Wiring, asked: string, take: Take): Promise<string | null> {
  if (!take.after.some((dep) => waitsElsewhere(dep.task))) return null
  try {
    const fleet = await wire.live?.readFleet()
    const own = await wire.opts.client.log.read({ types: ['task_moved', 'task_taken'] })
    for (const dep of take.after) {
      const followed = followWait(dep.task, fleet, own)
      if (followed.kind === 'here') continue
      const held = waitThere(dep.task, followed, wire.now())
      if (held.heardAt !== null) continue
      const it = held.why ?? `nothing has been heard here of ${held.machine}`
      return `${asked} waits on ${dep.task}, and ${it}, so it could wait here for ever: try again once ${held.machine} has been heard here, or change that wait first`
    }
    return null
  } catch (err) {
    return `what ${asked} waits on could not be read here (${why(err)})`
  }
}

/** The window's `WebTaking`. */
export function takingFrom(wire: Wiring): WebTaking {
  const takes = takingOnce(wire)
  // What is being made now, by its id. Made there takes as long as a fetch, and
  // the asker may have lost its link meanwhile: asked whether it is here, "not
  // yet" would be read as "it never came" and started there as well.
  const making = new Map<string, Promise<TakeAnswer>>()
  return async (take, device) => {
    const id = take.handOver
    if (id === undefined) return takes(take, device)
    // Each one waits for the one before it, and then finds what that made.
    for (let first = making.get(id); first !== undefined; first = making.get(id)) {
      await Promise.allSettled([first])
    }
    if (take.check) return takes(take, device)
    const mine = takes(take, device)
    making.set(id, mine)
    try {
      return await mine
    } finally {
      making.delete(id)
    }
  }
}

function takingOnce(wire: Wiring): WebTaking {
  return async (take, device) => {
    const asked = `${take.project}/${take.name}`
    const projects = wire.opts.config.projects
    // `hasOwn`: `projects.__proto__` is truthy on any plain object.
    const configured = Object.hasOwn(projects, take.project) ? projects[take.project] : undefined
    if (configured === undefined) return no(`There is no project called ${take.project} here.`)
    const root = expandHome(configured.root)
    // The same hand-over asked again, by a window there that closed before it
    // heard the answer: the same answer, not a no for a name used.
    if (take.handOver !== undefined) {
      const before = await takenBefore(wire, asked, take.handOver)
      if (before !== null) return before
    }
    const unheard = await unheardWait(wire, asked, take)
    if (unheard !== null) return no(unheard)
    let named: { id: string; renamed: string | null }
    try {
      named = await nameHere(wire, asked, take.from)
    } catch (err) {
      return no(`${why(err)}.`)
    }
    if (named.renamed !== null && !take.check) {
      // Said here as well as in the answer: the person may be at this machine.
      wire.put(notice(wire.state, `${named.renamed}.`, wire.now()))
      wire.draw()
    }
    const id = named.id
    const name = id.slice(take.project.length + 1)
    const branch = `${TASK_BRANCH_PREFIX}${name}`
    if (take.begins) {
      const there = await git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
      if (there.code === 0) {
        return no(
          `${take.project} here already has a branch called ${branch}, so ${id} cannot begin on one of its own: choose another name.`,
        )
      }
    }
    const renamed = named.renamed === null ? '' : ` ${named.renamed}.`
    if (take.check) {
      // Where it would stand if it were made now, so a screen can say it before a press.
      const now = await standsHere(wire, take, configured.max_parallel)
      return {
        took: true,
        task: id,
        said: `${id} can be taken here.${renamed}${now.said === '' ? '' : ` ${now.said}.`}`,
        pushes: null,
        waits: now.starts ? null : now.held,
      }
    }
    const begun = take.begins ? await begin(root, take.begins) : null
    if (begun !== null && 'refused' in begun) return no(begun.refused)
    try {
      const attached = await filesHere(wire, id, take.files ?? [])
      const context = [take.context.trim(), attached].filter((part) => part !== '').join('\n\n')
      await wire.opts.client.createTask({
        project: take.project,
        slug: name,
        takenFrom: take.from,
        intent: take.intent,
        ...(context === '' ? {} : { context: attached === '' ? take.context : context }),
        ...(take.links.length > 0 ? { links: take.links } : {}),
        by: 'you',
        ...(take.done ? { done: take.done } : {}),
        ...(take.produces ? { produces: take.produces } : {}),
        ...(take.effort ? { effort: take.effort } : {}),
        // A branch to begin on is a worktree of its own here, whatever the
        // project's own answer: in a shared checkout `start.from` means nothing.
        ...(take.begins ? { workspace: 'worktree' as const } : {}),
        start: {
          after: take.after,
          prompt: take.prompt,
          touches: take.touches ?? [],
          ...(take.at ? { at: take.at } : {}),
          ...(take.begins ? { from: take.begins.head } : {}),
        },
      })
      if (take.title) await setTitle(wire.opts.home, id, take.title, true)
    } catch (err) {
      return no(`${id} could not be made here: ${why(err)}.`)
    }
    await wire.opts.client.log.append({
      type: 'task_taken',
      task: id,
      detail: {
        from: take.from,
        was: take.was,
        ...(named.renamed === null ? {} : { asked }),
        device,
        ...(take.begins ? { branch: take.begins.branch, head: take.begins.head } : {}),
        ...(take.handOver === undefined ? {} : { handOver: take.handOver }),
        ...(take.placed === undefined ? {} : { placed: take.placed }),
        ...(take.after.length > 0 ? { after: take.after.map((one) => one.task) } : {}),
      },
    })
    const stands = await standsHere(wire, take, configured.max_parallel)
    // The person asked for it to start, so it goes past what would hold it, as
    // their own start here does (`by: you`) — written down before the next look.
    if (stands.held !== null && stands.starts) {
      await wire.opts.client.changeQueued({ task: id, change: 'start', by: 'you' })
    }
    // The next look starts it, by the queue's own rule.
    void wire.live?.refresh()
    const pushes = begun === null ? null : begun.pushes
    return {
      took: true,
      task: id,
      said: `${saidOf(take, id, begun, stands)}${renamed}`,
      pushes,
      waits: stands.starts ? null : stands.held,
    }
  }
}

/** Where what was just taken stands: what holds it here, and whether it starts past that. */
interface Stands {
  held: 'paused' | 'full' | null
  starts: boolean
  said: string
}

/**
 * Whether the queue here would start it now, asked of the journal and of what
 * is running rather than of the last look: "starts here as soon as there is
 * room" was said of work sent to a paused queue, where it then sat (2 December).
 */
async function standsHere(wire: Wiring, take: Take, limit: number | undefined): Promise<Stands> {
  const client = wire.opts.client
  const project = take.project
  const events = await client.log.read({ types: ['queue_changed', 'task_done'] })
  const finished = new Map(
    events.flatMap((one) =>
      one.type === 'task_done' && one.task ? [[one.task, {} as never]] : [],
    ),
  )
  const running = atOnceIn(
    project,
    client.runs().map((run) => run.task as string),
    finished,
  )
  const paused = queuePaused(events, project)
  const full = limit !== undefined && running >= limit
  // Asked to start: never before its time, nor ahead of what it waits on.
  const starts = take.start === true && take.after.length === 0 && take.at === undefined
  if (paused) return { held: 'paused', starts, said: `${project}'s queue is paused here` }
  if (full) {
    return {
      held: 'full',
      starts,
      said: `${running} of ${limit} agents are running in ${project} here, which is all its queue starts`,
    }
  }
  return { held: null, starts, said: '' }
}

/**
 * The files that came with it, in the task's own attachments folder here, and
 * a sentence saying where they are. Only ever a name in that folder: what the
 * other machine called a file is not a path here.
 */
async function filesHere(
  wire: Wiring,
  id: string,
  files: readonly { name: string; data: string }[],
): Promise<string> {
  if (files.length === 0) return ''
  const dir = join(taskDir(wire.opts.home, id), 'attachments')
  await mkdir(dir, { recursive: true })
  const names: string[] = []
  for (const file of files) {
    const name = basename(file.name.replaceAll('\\', '/'))
    if (name === '' || name === '.' || name === '..') continue
    await writeFile(join(dir, name), Buffer.from(file.data, 'base64'))
    names.push(name)
  }
  if (names.length === 1) return `An attachment is at ${join(dir, names[0] ?? '')}.`
  return names.length === 0 ? '' : `Attachments are in ${dir}/: ${names.join(', ')}.`
}

type Begun = { pushes: boolean; said: string } | { refused: string }

/** The branch fetched from origin with this machine's own credentials, and whether it could push it. */
async function begin(root: string, begins: NonNullable<Take['begins']>): Promise<Begun> {
  const { branch, head } = begins
  const fetched = await git(
    root,
    [
      'fetch',
      '--quiet',
      '--no-tags',
      'origin',
      `+refs/heads/${branch}:refs/remotes/origin/${branch}`,
    ],
    FETCH_MS,
  )
  if (fetched.code !== 0) {
    return {
      refused: `This machine could not fetch ${branch} from its origin with its own credentials: ${gitSaid(fetched, FETCH_MS)}. It fetches and pushes with a key of its own, never the other machine's.`,
    }
  }
  const has = await git(root, ['cat-file', '-e', `${head}^{commit}`])
  if (has.code !== 0) {
    return {
      refused: `${branch} on origin does not have ${head.slice(0, 12)}, the commit it was pushed at: it was pushed again since, or never reached origin.`,
    }
  }
  const dry = await git(root, [
    'push',
    '--dry-run',
    '--no-verify',
    '--porcelain',
    'origin',
    `${head}:refs/heads/${branch}`,
  ])
  return dry.code === 0
    ? { pushes: true, said: '' }
    : {
        pushes: false,
        said: `This machine could not push to ${branch} with its own credentials (${gitSaid(dry, LOOK_MS)}), so its agent will not be able to push its work until it can: give it a key of its own.`,
      }
}

/** What it waits on, each as a person says it: `app/refunds on mac` for a task of another machine's. */
function waitsSaid(take: Take): string | null {
  if (take.after.length === 0) return null
  return joined(
    take.after.map((dep) => {
      const { machine, task } = parseWait(dep.task)
      return machine === null ? task : `${task} on ${machine}`
    }),
  )
}

function saidOf(take: Take, id: string, begun: Begun | null, stands: Stands): string {
  const waits = waitsSaid(take)
  const after = waits === null ? '' : ` after ${waits}`
  const starts =
    stands.held === null
      ? take.at
        ? `starts here at ${take.at}${waits === null ? '' : `, and${after}`}`
        : waits === null
          ? 'starts here as soon as there is room'
          : `starts here${after}`
      : stands.starts
        ? stands.held === 'paused'
          ? 'starts here now, past its paused queue, as they asked'
          : 'starts here now, past its limit, as they asked'
        : `does not start yet: ${stands.said}${waits === null ? '' : `, and it starts${after}`}. Started by name it goes past that, where the person asks for it`
  if (begun === null || 'refused' in begun) return `${id} is queued and ${starts}.`
  const from = `on ${take.begins?.branch} at ${take.begins?.head.slice(0, 12)}`
  return [`${id} is queued ${from} and ${starts}.`, begun.said].filter(Boolean).join(' ')
}
