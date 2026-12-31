import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { attributionIn, hostNameIn } from '@tade/core'
import type { ExtensionContext, ExtensionWatch, WatchContext } from '@tade/extensions-core'
import type { ReviewRef } from '@tade/forges-core'
import { asLookFailed, RINGS, type Where, whereOf } from './forge.ts'
import { withSection } from './sections.ts'

// The sections other extensions keep in the description of a review Tade
// opened (`extensions/core/src/describe.ts`): asked for once it is open, and
// again after each push.
//
// **Opening never waits on it.** `review_open` writes down what it opened and
// is done; this looks a moment later, starts the asking and does not wait for
// it either, since a section may be minutes of drawing and a look has one.
//
// **It knows no section and no extension.** It reads the repository's
// visibility, hands over the two commits, and puts what comes back between
// that section's marks. With no extension here that has one, nothing is
// written down and nothing asked.
//
// Only reviews Tade opened are looked after (`trackReview`), at most `TRIES`
// times for one head: a picture that was attached cannot be taken back, so a
// description that will not be written must not attach them again all day.

/** How soon it looks again while a section is being made, and while a review here is open. */
const MAKING_MS = 60_000
const OPEN_MS = 10 * 60_000
/** How often one head is asked about, where the first ended without an answer. */
const TRIES = 2

interface Opened {
  op: 'opened'
  at: number
  project: string
  ref: ReviewRef
  branch: string
  base: string
  task: string | null
}
type Line =
  | Opened
  | { op: 'tried'; at: number; review: string; head: string }
  | { op: 'done'; at: number; review: string; head: string; problems?: readonly string[] }
  | { op: 'over'; at: number; review: string }

const pathOf = (home: string) => join(home, 'review', 'described.jsonl')
const nameOf = (ref: ReviewRef) => `${ref.host}/${ref.repo}#${ref.number}`

async function write(home: string, line: Line): Promise<void> {
  await mkdir(join(home, 'review'), { recursive: true })
  await appendFile(pathOf(home), `${JSON.stringify(line)}\n`, { mode: 0o600 })
}

async function lines(home: string): Promise<Line[]> {
  let text: string
  try {
    text = await readFile(pathOf(home), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  return text.split('\n').flatMap((line) => {
    if (!line.trim()) return []
    try {
      return [JSON.parse(line) as Line]
    } catch (err) {
      // A line torn by a crash is not one anybody wrote whole.
      if (err instanceof SyntaxError) return []
      throw err
    }
  })
}

/** A review Tade opened, whose description extensions here have a section for. */
export async function trackReview(
  ctx: Pick<ExtensionContext, 'home' | 'now'>,
  opened: Omit<Opened, 'op' | 'at'>,
): Promise<void> {
  await write(ctx.home, { op: 'opened', at: ctx.now(), ...opened })
}

/** One tracked review as its lines leave it. */
interface Tracked extends Opened {
  done: string | null
  tries: Map<string, number>
  problems: readonly string[]
}

function trackedIn(all: readonly Line[], project: string): Tracked[] {
  const out = new Map<string, Tracked>()
  for (const line of all) {
    if (line.op === 'opened') {
      if (line.project === project)
        out.set(nameOf(line.ref), { ...line, done: null, tries: new Map(), problems: [] })
      continue
    }
    const one = out.get(line.review)
    if (!one) continue
    if (line.op === 'over') out.delete(line.review)
    else if (line.op === 'tried') one.tries.set(line.head, (one.tries.get(line.head) ?? 0) + 1)
    else {
      one.done = line.head
      one.problems = line.problems ?? []
    }
  }
  return [...out.values()]
}

/** The reviews being described in this window, by name. */
const making = new Map<string, Promise<void>>()

/** Why a line about one could not be written, until the next look says it. */
let unwritten: string | null = null

/** What is being made now, for whoever must wait on it: a test. */
export const makingNow = (): Promise<void>[] => [...making.values()]

export const described: ExtensionWatch = {
  id: 'described',
  title: 'What your reviews say of themselves',
  means:
    'keeps the sections other extensions add to the description of a review Tade opened, like the screenshots of a UI change, up to date with each push',
  // Woken by a review opened or pushed through Tade and by a commit landing; by
  // itself while one is open (`again`), since an agent's own push says nothing here.
  every: '1h',
  wokenBy: { tools: ['review_open', 'review_push'], events: ['commit_seen'] },
  network: true,
  about: 'repository',
  // On without anybody turning it on: with no extension that has a section, or
  // no review Tade opened, it asks the forge nothing.
  standing: true,
  offers: 'ask',
  doorbell: RINGS.conflicts,

  async check(ctx) {
    const since = new Date(ctx.now()).toISOString()
    if (!ctx.describing) return { found: [], since }
    const open = trackedIn(await lines(ctx.home), ctx.watching.name)
    if (open.length === 0) return { found: [], since }
    const where = await whereOf(ctx, ctx.watching)
    if ('problem' in where) throw new Error(where.problem)
    for (const one of open) {
      const name = nameOf(one.ref)
      if (making.has(name)) continue
      const review = await where.forge
        .reviewOf(where.repo, one.branch)
        .catch((err: unknown) => Promise.reject(asLookFailed(err, where)))
      if (
        !review ||
        review.ref.number !== one.ref.number ||
        review.state === 'merged' ||
        review.state === 'closed'
      ) {
        await write(ctx.home, { op: 'over', at: ctx.now(), review: name })
        continue
      }
      const head = review.head.sha
      if (head === one.done || (one.tries.get(head) ?? 0) >= TRIES) continue
      await write(ctx.home, { op: 'tried', at: ctx.now(), review: name, head })
      const work = describe(ctx, where, one, head)
        .then((problems) =>
          write(ctx.home, {
            op: 'done',
            at: ctx.now(),
            review: name,
            head,
            ...(problems.length > 0 ? { problems } : {}),
          }),
        )
        .catch(async (err: unknown) => {
          // Tried once more at the next look; the last time, it is said instead.
          if ((one.tries.get(head) ?? 0) + 1 < TRIES) return
          const why = err instanceof Error ? err.message : String(err)
          const problems = [`its description could not be brought up to date: ${why}`]
          await write(ctx.home, { op: 'done', at: ctx.now(), review: name, head, problems })
        })
        .finally(() => making.delete(name))
      making.set(name, work)
      // Not awaited: a look has a minute. What could not even be written down is the window's to hear.
      work.catch((err: unknown) => {
        unwritten = err instanceof Error ? err.message : String(err)
      })
    }
    if (unwritten !== null) {
      const why = unwritten
      unwritten = null
      throw new Error(`what a review's description came to could not be kept: ${why}`)
    }
    const said = open.flatMap((one) =>
      one.problems.map((problem) => `${where.forge.words.number(one.ref.number)}: ${problem}`),
    )
    return {
      found: [],
      since,
      ...(said.length > 0 ? { said: said.join('; ') } : {}),
      again: making.size > 0 ? MAKING_MS : OPEN_MS,
    }
  },
}

/** Ask for every section of one review at one head, and write what came back. What went wrong is answered. */
async function describe(
  ctx: WatchContext,
  where: Where,
  one: Tracked,
  head: string,
): Promise<string[]> {
  const root = where.project.root
  const from = await beganAt(ctx, root, one, head)
  if ('problem' in from) return [from.problem]
  // First of all, and never guessed: what cannot be told is treated as public.
  const { isPrivate, unread } = await visibilityOf(where, one.ref.repo)
  const { sections, problems } = (await ctx.describing?.({
    project: where.project.name,
    root,
    task: one.task,
    from: from.commit,
    head,
    was: one.done,
    private: isPrivate,
    attach: where.forge.capabilities.pictures
      ? async (picture) => {
          // Minutes may have gone since, and a picture attached is there for good.
          const now = isPrivate === true ? await visibilityOf(where, one.ref.repo) : null
          if (now && now.isPrivate !== true)
            throw new Error(
              `${one.ref.repo} can no longer be told to be private${now.unread ? `: ${now.unread}` : ''}`,
            )
          return where.forge.attach(one.ref.repo, picture)
        }
      : null,
  })) ?? { sections: [], problems: [] }
  const out = [...(unread ? [`${unread}, so it was treated as public`] : []), ...problems]
  const kept = sections.filter((section) => {
    // The rules `review_open` holds a description to, for words it did not write.
    const wrong = hostNameIn(section.markdown)
      ? 'names this machine by its host name'
      : where.project.noAttribution && attributionIn(section.markdown)
        ? 'says a tool made it, which this project keeps out'
        : null
    if (wrong) out.push(`its ${section.id} section ${wrong}, so it was not written`)
    return wrong === null
  })
  if (kept.length > 0) {
    await where.forge.describe(one.ref, (now) =>
      kept.reduce((body, section) => withSection(body, section.id, section.markdown), now),
    )
  }
  return out
}

/**
 * Whether a repository is private, and where that could not be told, why.
 * The forge's own answer to not knowing is null with no reason (`isPrivate`),
 * so the reason is asked of `access`, which says every way of not seeing one.
 */
async function visibilityOf(
  where: Where,
  repo: string,
): Promise<{ isPrivate: boolean | null; unread: string | null }> {
  const unread = (why: string) => ({
    isPrivate: null,
    unread: `whether ${repo} is private could not be read (${why})`,
  })
  try {
    const isPrivate = await where.forge.isPrivate(repo)
    if (isPrivate !== null) return { isPrivate, unread: null }
    const seen = await where.forge.access(repo)
    return unread('said' in seen ? seen.said : 'the forge did not say')
  } catch (err) {
    return unread(err instanceof Error ? err.message : String(err))
  }
}

/** The commit a review's change begins from, both commits fetched where they are not here. */
async function beganAt(
  ctx: WatchContext,
  root: string,
  one: Pick<Opened, 'branch' | 'base'>,
  head: string,
): Promise<{ commit: string } | { problem: string }> {
  const git = (...args: string[]) => ctx.exec('git', ['-C', root, ...args], { timeoutMs: 60_000 })
  const base = `refs/remotes/origin/${one.base}`
  const here = async (ref: string) => (await git('cat-file', '-e', `${ref}^{commit}`)).code === 0
  if (!(await here(head)) || !(await here(base))) {
    // No branch of anybody's moves, and no `FETCH_HEAD` a person or an agent reads.
    await git(
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-write-fetch-head',
      'origin',
      `refs/heads/${one.branch}`,
      `+refs/heads/${one.base}:${base}`,
    )
  }
  const found = await git('merge-base', base, head)
  const commit = found.stdout.trim()
  return found.code === 0 && commit
    ? { commit }
    : { problem: `git could not say where ${one.branch} left ${one.base}` }
}
