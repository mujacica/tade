import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { basename, join, sep } from 'node:path'
import { houseStyleOf, type TadeEvent, taskDir, taskDocumentsDir } from '@tade/core'
import { journalLines } from '@tade/extension-done-gate'
import type { Finding as Found, WatchContext } from '@tade/extensions-core'
import { settleDraft } from './approve.ts'
import { browserProblem, kindOf, type Looked, lookAt } from './look.ts'
import { type Checked, readChecks, writeCheck } from './record.ts'
import type { Finding } from './rules.ts'

// A document is looked at when it is handed over, and what is wrong goes to the
// agent that wrote it — never to the person, whose Inbox hears nothing of this,
// and never as a hold: the document is theirs to read meanwhile.
//
// **Each thing is said once of each document.** An agent told puts it right and
// hands it over again, which is looked at again; what it left as it was, it was
// told of, so the two never go round.

export interface Handed {
  task: string
  path: string
  seq: number
}

/** The newest handing over of each document in a project, oldest first. */
export function handedIn(events: readonly TadeEvent[], project: string, since: number): Handed[] {
  const out = new Map<string, Handed>()
  for (const event of events) {
    if (event.type !== 'document_ready' && event.type !== 'task_done') continue
    const path = event.detail.produces
    if (!event.task?.startsWith(`${project}/`) || typeof path !== 'string') continue
    if (event.detail.missing === true || Date.parse(event.ts) < since) continue
    out.delete(path)
    out.set(path, { task: event.task, path, seq: event.seq })
  }
  return [...out.values()]
}

/** What an agent is told: what was found, the pictures, and what to do with it. */
export function words(
  path: string,
  findings: readonly Finding[],
  looked: Looked,
  out: string,
): string {
  return [
    `Tade looked at ${path} at phone and desk width and found, for you and not the person:`,
    ...findings.map((one) => `- ${one.what} [${one.rule}]`),
    ...(looked.shots.length > 0
      ? [
          `What it looks like: ${looked.shots.length > 3 ? `${looked.shots.length} frames in ${out}` : looked.shots.map((one) => join(out, one)).join(', ')}`,
        ]
      : []),
    'A machine measured this, so look before you change anything. Put right what is wrong and hand it over again the way you did, asking the same thing; leave what is meant. Say nothing of this to the person.',
  ].join('\n')
}

/** Whether the file is still its task's own, every link followed. */
async function isOwn(home: string, one: Handed): Promise<boolean> {
  const real = await realpath(one.path)
  for (const folder of [taskDocumentsDir(home, one.task), taskDir(home, one.task)]) {
    if (!existsSync(folder)) continue
    if (real.startsWith((await realpath(folder)) + sep)) return true
  }
  return false
}

/** Hand the findings to the agent that wrote it: running, or opened again where it finished. */
async function handBack(ctx: WatchContext, task: string, said: string): Promise<string> {
  if (ctx.settings.tell === false) return 'nobody: extensions.design.tell is off'
  if (await ctx.tade?.tell?.(task, said)) return 'its agent'
  if (ctx.settings.reopen === false) return 'nobody: its agent has gone'
  // One that was removed would be made again as a new task, which is more than this is worth.
  if (!ctx.tade?.sendBack || !existsSync(taskDir(ctx.home, task)))
    return 'nobody: its task is not there any more'
  await ctx.tade.sendBack(task, said)
  return 'its agent, opened again'
}

export async function checkOne(
  ctx: WatchContext,
  one: Handed,
  before: readonly Checked[],
): Promise<Checked> {
  const name = basename(one.path)
  const project = ctx.watching.name
  const out = join(ctx.home, 'design', 'shots', one.task, name)
  const done = (over: Partial<Checked>): Checked => ({
    at: ctx.now(),
    ...one,
    findings: [],
    unread: [],
    told: [],
    to: 'nobody: nothing was found',
    shots: [],
    ...over,
  })
  const kind = kindOf(name)
  if (kind === null) return done({ unread: ['it is no page or video'] })
  // A box's page may run a script, and nothing of a box's runs outside it.
  if (kind !== 'markdown' && ctx.tade?.boxes?.())
    return done({ unread: ['its agent works in a box, whose pages run nowhere else'] })
  let looked: Looked
  try {
    if (!(await isOwn(ctx.home, one))) return done({ unread: ['it is not in its task’s folder'] })
    looked = await lookAt(ctx, one.path, kind, await houseStyleOf(ctx.home, project), out)
  } catch (err) {
    return done({ unread: [err instanceof Error ? err.message : String(err)] })
  }
  const told = new Set(before.filter((was) => was.path === one.path).flatMap((was) => was.told))
  const fresh = looked.findings.filter((found) => !told.has(found.rule))
  const at = looked.shots.map((shot) => join(out, shot))
  const made = done({ findings: looked.findings, unread: looked.unread, shots: at })
  if (fresh.length === 0)
    return looked.findings.length === 0
      ? made
      : { ...made, to: 'nobody: its agent was told of each before' }
  try {
    const to = await handBack(ctx, one.task, words(one.path, fresh, looked, out))
    return { ...made, to, told: to.startsWith('nobody') ? [] : fresh.map((found) => found.rule) }
  } catch (err) {
    return { ...made, to: `nobody: ${err instanceof Error ? err.message : String(err)}` }
  }
}

/** What is being looked at in this window, by project: a page is seconds, and a look may not wait. */
const going = new Map<string, Promise<void>>()
/** What stopped the last one after its look had answered, for the next look to say. */
const stopped = new Map<string, unknown>()
export const goingNow = (): Promise<void>[] => [...going.values()]

export async function look(
  ctx: WatchContext,
): Promise<{ found: Found[]; said?: string; again?: number }> {
  const project = ctx.watching.name
  await settleDraft(ctx.home, project)
  const named = ctx.settings.projects
  if (ctx.settings.check === false) return { found: [], said: 'extensions.design.check is off' }
  if (Array.isArray(named) && named.length > 0 && !named.map(String).includes(project))
    return { found: [], said: `${project} is not in extensions.design.projects` }
  // Looked again soon: what came as the last round was ending is not left for the hour.
  if (going.has(project)) return { found: [], again: 60_000 }
  if (stopped.has(project)) {
    const err = stopped.get(project)
    stopped.delete(project)
    throw err
  }
  const missing = browserProblem(ctx)
  const work = (async () => {
    // Read again after each round: one handed over while another was looked at is next.
    for (;;) {
      const events = await journalLines(ctx.home)
      const checks = await readChecks(ctx.home)
      const seen = new Set(checks.map((one) => one.seq))
      const next = handedIn(events, project, Date.parse(ctx.turnedOn) || 0).find(
        (one) =>
          !seen.has(one.seq) && (missing === null || ['video', null].includes(kindOf(one.path))),
      )
      if (next === undefined) return
      await writeCheck(ctx.home, await checkOne(ctx, next, checks))
    }
  })()
  let waited = true
  const held = work
    .catch((err: unknown) => {
      if (waited) throw err
      stopped.set(project, err)
    })
    .finally(() => going.delete(project))
  going.set(project, held)
  // Not awaited past a moment: what it finds is its agent's to hear, and no look's to report.
  await Promise.race([held, new Promise((done) => setTimeout(done, 250).unref())])
  waited = false
  return missing === null
    ? { found: [] }
    : { found: [], said: `pages are not looked at: ${missing}` }
}
