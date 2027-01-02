import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import {
  accountsLinked,
  companyOfAccount,
  configFor,
  documentsDir,
  type EventFilter,
  expandHome,
  forOrchestrator,
  hearsAll,
  isInside,
  mayHear,
  mayHearPlace,
  mayHearTask,
  namesUnheard,
  notesFor,
  OWN_TODO,
  orchestratorFolder,
  orchestratorName,
  perCompany,
  pointsUnheard,
  readAs,
  type ScheduleAsked,
  scheduleAbout,
  TADE,
  type TadeEvent,
  threadIs,
  threadKind,
  topicOfAgent,
} from '@tade/core'
import { keptPicture, readKeptPicture } from '@tade/harnesses-core'
import { pictureForModel } from '@tade/harnesses-core/fit'
import { readTodos, type SaidAsk, type Workbench } from '@tade/workbench'
import { ORCHESTRATOR_RUN } from './orchestrator.ts'
import { isPicture, type PictureRead } from './picture-read.ts'

// One orchestrator's half of Tade: what its tools see where there is one per company
// (`core/src/orchestrators.ts`).
//
// **Three things hold it, each by itself.** Its tools are answered out of a view of the
// workbench that has its own projects and nothing else (`scopedTade`). Every method says
// what a call is about, and one about anything else is refused before it runs (`SCOPE`,
// where a method nobody decided about is refused too). And no answer and no error leaves
// that points at what it may not hear of (`answered`, `failed`).
//
// An orchestrator that hears of everything passes through all three untouched.

type Params = Record<string, unknown>

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const field = (value: unknown, key: string): string =>
  text(typeof value === 'object' && value !== null ? (value as Params)[key] : undefined)

/** What a call is about: tasks and projects by name, or why it is not an orchestrator's of one company. */
interface About {
  about?: readonly string[]
  /** The whole machine's, which is Tade's alone. */
  machine?: true
  /** Nobody's whose hearing stops at some projects: a shell reads any folder there is. */
  shell?: true
  /** A list over the whole machine, whose lines naming anything unheard are left out. */
  lines?: true
}

type Asks = (p: Params) => About

const NOTHING: Asks = () => ({})
const LINES: Asks = () => ({ lines: true })
const MACHINE: Asks = () => ({ machine: true, lines: true })
const SHELL: Asks = () => ({ shell: true })
const task =
  (key = 'task'): Asks =>
  (p) => ({ about: [text(p[key])] })
const project =
  (key = 'project'): Asks =>
  (p) => ({ about: [text(p[key])] })
/** A project where one is named, and otherwise what the view leaves of them all. */
const named: Asks = (p) => ({ about: [text(p.project)].filter(Boolean), lines: true })

/** Whose a setting is, by its path: a project's, a group's, or the machine's. */
const setting: Asks = (p) => {
  const [section, name] = text(p.path).split('.')
  if (section === 'projects' && name) return { about: [name], lines: true }
  if (section === 'groups' && name) return { about: [`group:${name}`], lines: true }
  return { machine: true, lines: true }
}

/** What a thread is about: a run's and a finding's is its schedule. */
const threadAbout = (key: string): string => {
  const [, schedule] = /^(?:run|finding):([^:]+)/.exec(key) ?? []
  return schedule ? `schedule:${schedule}` : threadIs(key)
}

/** What each method of the host is about. One that is not here is refused where anything is kept from anybody. */
/** An item by a task made for it; one of the person's own is found in the lines it may read, or not. */
const todo: Asks = (p) => {
  const item = text(p.item ?? p.task)
  return item === '' || item.startsWith(OWN_TODO) ? NOTHING(p) : { about: [item] }
}

export const SCOPE: Readonly<Record<string, Asks>> = {
  'origin/allow': NOTHING,
  'trouble/report': NOTHING,
  'status/read': NOTHING,
  'memory/read': NOTHING,
  'memory/remember': (p) => {
    const scopes = [p.scope].flat().filter((one) => one !== null && one !== undefined)
    return scopes.length === 0 ? { machine: true } : { about: scopes.map(text) }
  },
  'memory/retire': NOTHING,
  // Read through the scoped workbench, so one company's orchestrator folds its own lines alone.
  'todos/read': NOTHING,
  'todos/confirm': todo,
  'todos/later': todo,
  // About no project, it goes on the list of whoever adds it (`with`, from its own log).
  'todos/add': (p) => (text(p.project) === '' ? NOTHING(p) : { about: [text(p.project)] }),
  'file/read': NOTHING,
  'task/create': (p) => ({
    about: [text(p.project), ...[text(p.thread)].filter(Boolean).map(threadAbout)],
  }),
  'task/done': task(),
  'task/park': task(),
  'task/rename': task(),
  'task/worktree': task(),
  'queue/plan': (p) => ({
    about: [
      text(p.project),
      ...list(p.agents).flatMap((one) => [
        ...[field(one, 'project')].filter(Boolean),
        ...list((one as Params | null)?.after)
          .map((dep) => field(dep, 'agent'))
          .filter((dep) => dep.includes('/')),
      ]),
    ].filter(Boolean),
  }),
  'queue/list': NOTHING,
  'queue/change': (p) => ({
    about: [
      text(p.task),
      text(p.project),
      text(p.schedule) ? `schedule:${text(p.schedule)}` : '',
      ...list(p.order).map(text),
      ...list(p.after).map((dep) => field(dep, 'task') || field(dep, 'agent') || text(dep)),
    ].filter((one) => one !== ''),
    // Nothing named is the whole queue, held or let go.
    ...(text(p.task) || text(p.project) || text(p.schedule) || list(p.order).length > 0
      ? {}
      : { machine: true as const }),
  }),
  'queue/schedule': project(),
  'queue/leftovers': task(),
  'queue/decide': (p) => ({
    about: [text(p.task), ...(text(p.on).includes('/') ? [text(p.on)] : [])],
  }),
  'documents/list': LINES,
  'documents/triage': task(),
  'documents/delete': task(),
  'documents/cleanup': NOTHING,
  'inbox/ask': NOTHING,
  'inbox/answer': NOTHING,
  'inbox/withdraw': NOTHING,
  'inbox/dismiss': task(),
  'inbox/list': LINES,
  'intake/list': MACHINE,
  'intake/show': MACHINE,
  'config/settings': LINES,
  'config/change': setting,
  'watch/list': LINES,
  'watch/change': project(),
  'project/open': MACHINE,
  'project/close': project(),
  'project/rename': project(),
  'project/reorder': MACHINE,
  'project/configure': project(),
  'project/sync': project(),
  'plan/limits': NOTHING,
  // Held to one of its projects by the extension host as well (`extensions/core/src/scope.ts`).
  'extension/call': NOTHING,
  'worker/model': task(),
  'worker/bump': task(),
  'worker/thinking': task(),
  'worker/account': task(),
  'orchestrator/model': NOTHING,
  'worker/start': task(),
  'worker/fresh': task(),
  'worker/calls': task(),
  'worker/list': NOTHING,
  'worker/pending': (p) => ({ about: [text(p.task)].filter(Boolean) }),
  'worker/steer': task(),
  'worker/stop': task(),
  'worker/remove': (p) => ({ about: list(p.tasks).map(text) }),
  'worker/decide': (p) => ({ about: [text(p.run).replace(/\/agent$/, '')] }),
  'updates/read': MACHINE,
  'updates/run': MACHINE,
  'window/reload': MACHINE,
  'machines/read': MACHINE,
  'machines/env-move': MACHINE,
  'servers/read': MACHINE,
  'servers/conversation': MACHINE,
  'servers/act': MACHINE,
  'servers/say': MACHINE,
  'threads/list': NOTHING,
  // Whose a channel is, by the name it is called, is known where the channels are: a place that
  // is not this orchestrator's is answered there as one that is not there (`ThreadTalk.act`).
  'threads/act': (p) => ({
    about: [
      ...[text(p.thread)].filter(Boolean).map(threadAbout),
      ...[text(p.into)].filter((into) => threadKind(into) !== null).map(threadAbout),
      ...[text(p.task)].filter(Boolean),
      ...[text(p.place)].filter(Boolean).map((one) => `place:${one}`),
    ],
  }),
  'thread/agent': (p) => ({ about: [threadAbout(text(p.thread))] }),
  'thread/stop': (p) => ({ about: [threadAbout(text(p.thread))] }),
  'chat/list': MACHINE,
  'chat/open': (p) => (text(p.cwd) ? { shell: true } : { machine: true }),
  'chat/reopen': MACHINE,
  'events/read': (p) => ({ about: [text(p.task)].filter(Boolean) }),
  'said/search': named,
  'terminal/list': SHELL,
  'terminal/open': SHELL,
  'terminal/close': SHELL,
  'terminal/rename': SHELL,
  'terminal/run': SHELL,
  'terminal/read': SHELL,
  'terminal/search': SHELL,
  'lane/write': SHELL,
  // A command runs in any folder, and a helper is an agent that reads this machine's.
  'jobs/start': SHELL,
  'jobs/stop': SHELL,
  'jobs/list': SHELL,
}

/** Said of anything that is not this orchestrator's, whether or not there is such a thing. */
export const NOT_HEARD = 'there is no such thing here'

/** Whether an orchestrator hears of everything there is, so nothing is held back and nothing asked. */
const unscoped = (tade: Workbench, id: string): boolean => hearsAll(tade.config, id)

/**
 * A call as an orchestrator may make it, or throws why not. `tade` is the whole workbench,
 * never the view: what is refused has to be known to be refused.
 */
export function callAllowed(tade: Workbench, id: string, method: string, p: Params): Params {
  const asks = Object.hasOwn(SCOPE, method) ? SCOPE[method] : undefined
  if (unscoped(tade, id)) {
    // Every project is Tade's to hear of there, and still no company's thread is.
    const threads = asks?.(p).about?.filter((one) => topicOfAgent(one) !== null) ?? []
    if (threads.some((one) => !isHeard(tade, id, one))) throw new Error(NOT_HEARD)
    return p
  }
  if (!asks) throw new Error(`${method} is refused here: whose it is about is not known`)
  const { about = [], machine, shell } = asks(p)
  const name = orchestratorName(tade.config, id)
  if (shell)
    throw new Error(
      `${name} has no shell and no terminals here: they would reach every project's folder. Start an agent in the project for it.`,
    )
  if (machine && id !== TADE)
    throw new Error(
      `That is about the whole machine, and you are ${name}'s orchestrator, with its projects alone. The person asks Tade for it.`,
    )
  for (const one of about) if (!isHeard(tade, id, one)) throw new Error(NOT_HEARD)
  // A folder is the task's own, never one a call names: that would be any folder there is.
  const { cwd: _cwd, root: _root, ...rest } = p
  return method === 'project/open' ? p : rest
}

/** Whether a schedule is one an orchestrator may hear of: its project's, or nobody's that posts in its channel. */
const hearsSchedule = (tade: Workbench, id: string, one: ScheduleAsked): boolean =>
  mayHearTask(tade.config, id, scheduleAbout(tade.config, one), tade.owners)

function isHeard(tade: Workbench, id: string, one: string): boolean {
  const { config } = tade
  if (one.startsWith('schedule:')) {
    const wanted = one.slice('schedule:'.length)
    const found = tade.schedules().find((each) => each.id === wanted || each.name === wanted)
    return found !== undefined && hearsSchedule(tade, id, found)
  }
  if (one.startsWith('group:')) {
    const group = one.slice('group:'.length)
    if (group === id) return true
    return id === TADE && Object.hasOwn(configFor(config, id).groups, group)
  }
  if (one.startsWith('word:') || one.startsWith('place:')) {
    const said = one.slice(one.indexOf(':') + 1)
    const word = said.replace(/^(?:project|channel):/, '').replace(/^#/, '')
    if (Object.hasOwn(config.projects, word)) return mayHear(config, id, word)
    // By its id; one it names by what it is called is looked for among its own (`ThreadTalk`).
    const place = `channel:${word}`
    return (
      one.startsWith('word:') ||
      tade.owners.place(place) === undefined ||
      mayHearPlace(config, id, place, tade.owners)
    )
  }
  return mayHearTask(config, id, one, tade.owners)
}

/**
 * Where an answer about a task keeps the names of its own branches. One Tade made is
 * `tade/<slug>`, which reads as a task of a project called `tade`, so they are not looked in:
 * every `tade_status` a company's orchestrator asked was held back over one (30 Dec 2026).
 */
const ITS_REFS: ReadonlySet<string> = new Set(['branch', 'base', 'baseRef'])

/** An answer as an orchestrator is given it, or throws where it points at what it may not hear of. */
export function answered(
  tade: Workbench,
  id: string,
  method: string,
  result: unknown,
  p: Params = {},
): unknown {
  if (unscoped(tade, id) && !perCompany(tade.config)) return result
  // A picture the person sent it has no names to look for, and its bytes would spell some by chance.
  if (method === 'file/read' && isPicture(result)) return result
  const { config } = tade
  const HELD = 'The answer has something in it that is not yours to hear of, so it was held back.'
  if (unscoped(tade, id)) {
    if (pointsUnheard(config, id, JSON.stringify(result) ?? '', tade.owners)) throw new Error(HELD)
    return result
  }
  const { lines } = SCOPE[method]?.({}) ?? {}
  const said =
    typeof result === 'string' && lines
      ? result
          .split('\n')
          .filter(
            (line) =>
              !namesUnheard(config, id, line) &&
              !pointsUnheard(config, id, line, tade.owners) &&
              (id === TADE || itsOwn(config, id, method, line)),
          )
          .join('\n')
      : result
  // An extension's answer may be about anybody's branches; Tade's own are about its tasks' alone.
  const refs = method === 'extension/call' ? null : ITS_REFS
  const whole =
    typeof said === 'string'
      ? said
      : (JSON.stringify(said, (key, one) =>
          typeof one === 'string' && refs?.has(key) ? undefined : one,
        ) ?? '')
  // An extension's tool about no project answers for the machine: a name alone is too much.
  const input = (p.input ?? {}) as Params
  const strict = method === 'extension/call' && !text(input.project) && !text(input.task)
  if ((strict && namesUnheard(config, id, whole)) || pointsUnheard(config, id, whole, tade.owners))
    throw new Error(HELD)
  return said
}

/** Of the settings, a company's orchestrator reads the rows of its projects and its group. */
function itsOwn(config: Workbench['config'], id: string, method: string, line: string): boolean {
  if (method !== 'config/settings') return true
  const [, section, name] = /^\s*(projects|groups)\.([a-z0-9-]+)\./.exec(line) ?? []
  return section === 'projects' ? mayHear(config, id, name ?? '') : name === id
}

/** What a call that failed says to an orchestrator: an error often lists what there is instead. */
export function failed(tade: Workbench, id: string, why: string): string {
  return !namesUnheard(tade.config, id, why) && !pointsUnheard(tade.config, id, why, tade.owners)
    ? why
    : 'That could not be done, and why names something that is not yours to hear of.'
}

/**
 * The lines with each answer said to be whoever's its question was. One pressed in the Inbox before
 * 30 Dec 2026 did not say (`with`), so the orchestrator that asked never read it, and listed the
 * question as waiting on the person for days after they answered it.
 */
function answersPlaced(lines: readonly TadeEvent[]): TadeEvent[] {
  const asked = new Map<unknown, unknown>()
  return lines.map((event) => {
    if (event.type === 'question_asked' && event.detail.with !== undefined)
      asked.set(event.detail.id, event.detail.with)
    if (event.type !== 'question_answered' || event.detail.with !== undefined) return event
    const whose = asked.get(event.detail.id)
    return whose === undefined ? event : { ...event, detail: { ...event.detail, with: whose } }
  })
}

/**
 * The workbench as one orchestrator's tools see it: its projects' tasks, lines, notes and
 * agents, and the config told the same way. What it does is done by the whole one, and what
 * is written through it says whose it was.
 */
export function scopedTade(tade: Workbench, id: string): Workbench {
  const hears = (one: string) => mayHearTask(tade.config, id, one, tade.owners)
  const read = async (filter: EventFilter = {}): Promise<TadeEvent[]> => {
    const scheduled = new Map(
      tade.schedules?.().map((one) => [one.id, scheduleAbout(tade.config, one)]) ?? [],
    )
    const may = (event: TadeEvent) =>
      readAs(tade.config, id, event, (schedule) => scheduled.get(schedule) ?? null, tade.owners) ??
      []
    const { limit } = filter
    if (!limit) return answersPlaced(await tade.log.read(filter)).flatMap(may)
    // The newest `limit` it may read, however many of the others' are between them.
    for (let most = limit; ; most *= 4) {
      const lines = await tade.log.read({ ...filter, limit: most })
      const kept = answersPlaced(lines).flatMap(may)
      if (kept.length >= limit || lines.length < most) return kept.slice(-limit)
    }
  }
  const logFor = () =>
    new Proxy(tade.log, {
      get(target, name) {
        if (name === 'read' || name === 'readAway') return read
        // Folded from everybody's lines: the to-dos are folded from what it may read instead.
        if (name === 'todosAway') return undefined
        if (name === 'append')
          return (input: Parameters<typeof tade.log.append>[0]) =>
            target.append({
              ...input,
              detail: { ...input.detail, ...forOrchestrator(tade.config, id) },
            } as typeof input)
        const value = Reflect.get(target, name, target) as unknown
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  const own: Record<string, unknown> = {
    events: read,
    eventsAway: read,
    todosAway: () => readTodos({ read }),
    freelyTold: (one: string) => tade.freelyTold(one, id),
    recallAll: () => notesFor(tade.config, id, tade.recallAll(), tade.owners),
    recall: (scope: string | null) => notesFor(tade.config, id, tade.recall(scope), tade.owners),
    retireNote: async (req: Parameters<Workbench['retireNote']>[0]) => {
      if (
        !notesFor(tade.config, id, tade.recallAll(), tade.owners).some((one) => one.at === req.at)
      )
        throw new Error(`no note was taken at ${req.at}: tade_notes lists them`)
      return tade.retireNote(req)
    },
    lanes: () => tade.lanes().filter((lane) => hears(lane.task)),
    runs: () => tade.runs().filter((run) => hears(run.task)),
    pendingApprovals: (one?: string) => tade.pendingApprovals(one).filter((p) => hears(p.task)),
    schedules: () => tade.schedules().filter((one) => hearsSchedule(tade, id, one)),
    planUsage: (...args: Parameters<Workbench['planUsage']>) =>
      tade
        .planUsage(...args)
        .filter((one) => knowsAccount(tade, id, one.account))
        .map((one) =>
          one.uses
            ? { ...one, uses: { ...one.uses, projects: one.uses.projects.filter(hears) } }
            : one,
        ),
  }
  return new Proxy(tade, {
    get(target, name) {
      const straight = () => {
        const value = Reflect.get(target, name, target) as unknown
        return typeof value === 'function' ? value.bind(target) : value
      }
      // Asked at each use, since which orchestrators there are changes while this is held.
      if (!perCompany(target.config)) return straight()
      if (name === 'config') return configFor(target.config, id)
      if (name === 'log') return logFor()
      if (name === 'said') return target.said ? (ask: SaidAsk) => saidIn(target, id, ask) : null
      if (typeof name === 'string' && Object.hasOwn(own, name)) return own[name]
      return straight()
    },
  })
}

function knowsAccount(tade: Workbench, id: string, account: string | null): boolean {
  if (hearsAll(tade.config, id)) return true
  if (account !== null) return Object.hasOwn(configFor(tade.config, id).accounts, account)
  const owner = companyOfAccount(tade.config, null)
  return (owner === null ? id === TADE : owner === id) || accountsLinked(tade.config, id).has(null)
}

/** What was said, looked for in each of its projects rather than everywhere and then sorted out. */
async function saidIn(tade: Workbench, id: string, ask: SaidAsk) {
  const search = tade.said
  if (!search) throw new Error('Tade cannot read agents’ records here')
  const hears = (one: { task: string }) => mayHearTask(tade.config, id, one.task, tade.owners)
  if (hearsAll(tade.config, id) || ask.project !== null) {
    const all = await search(ask)
    return { ...all, found: all.found.filter(hears) }
  }
  const projects = Object.keys(configFor(tade.config, id).projects)
  const all = await Promise.all(projects.map((one) => search({ ...ask, project: one })))
  return {
    found: all
      .flatMap((one) => one.found)
      .sort((a, b) => Date.parse(b.at ?? '') - Date.parse(a.at ?? ''))
      .slice(0, ask.limit),
    unread: all.flatMap((one) => one.unread),
    searched: all.reduce<number | null>(
      (sum, one) => (sum === null || one.searched === null ? null : sum + one.searched),
      0,
    ),
    behind: all.flatMap((one) => one.behind ?? []),
  }
}

/** Where everything stands, as an orchestrator is told it: `tade_status`'s answer less what is not its. */
export function statusFor<
  T extends {
    projects: readonly { name: string; tasks?: readonly unknown[] }[]
    elsewhere: readonly { cwd: string }[]
    warnings: readonly string[]
  },
>(tade: Workbench, id: string, status: T): T {
  if (unscoped(tade, id)) return status
  const { config } = tade
  return {
    ...status,
    projects: status.projects
      .filter((one) => mayHear(config, id, one.name))
      .map((one) => (id === TADE ? one : { ...one, tasks: one.tasks?.map(withoutTheirSummary) })),
    elsewhere:
      id === TADE
        ? status.elsewhere.filter((one) => !namesUnheard(config, id, JSON.stringify(one)))
        : [],
    warnings: id === TADE ? status.warnings.filter((one) => !namesUnheard(config, id, one)) : [],
  }
}

/** A finished task without what an orchestrator said it did: Tade may have finished it, having heard of more. */
function withoutTheirSummary<T>(task: T): T {
  const { finished } = task as { finished?: { by?: unknown } | null }
  return finished?.by === 'orchestrator'
    ? { ...task, finished: { ...finished, summary: '' } }
    : task
}

/** Where a path leads once every link in it is followed, or null where nothing is there. */
async function whereItIs(path: string): Promise<string | null> {
  try {
    return await realpath(path)
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    // One that could not be followed is not one that is not there: nothing is read.
    throw err
  }
}

/**
 * The most of a file one read answers, in characters: what an agent's `bash` hands back
 * (`BASH_OUTPUT`). An answer is read again by every request after it, and at 60,000 three
 * pieces of one page put 106k tokens in a conversation. What is looked for in a long file is
 * found with `find` rather than by reading all of it: one was read in nine pieces for want of it.
 */
const READ_MOST = 16_000
/** How many of the lines `find` finds are shown, and how much of each. */
const FOUND_MOST = 40
const FOUND_LINE = 200

/** The most of a picture it is shown, as sent: what the window takes of one (`IMAGE_MAX_BYTES`). */
const PICTURE_MOST = 20 * 1024 * 1024

/**
 * A picture the person sent to this orchestrator, or null for any other path: the one shape
 * Tade writes one at, in this one's own folder, so another's is a path like any other.
 */
async function sentToIt(tade: Workbench, id: string, given: string): Promise<PictureRead | null> {
  const runDir = join(tade.home, orchestratorFolder(tade.config, id))
  const parts = keptPicture(runDir, ORCHESTRATOR_RUN, given)
  if (parts === null) return null
  const bytes = await readKeptPicture(runDir, parts, PICTURE_MOST)
  if (bytes === null)
    throw new Error('that picture is not kept any more: ask the person to send it again')
  const shown = await pictureForModel(bytes, given)
  if (shown === null) throw new Error('that is not a picture that can be opened')
  return { picture: { mimeType: shown.mimeType, data: shown.data } }
}

/**
 * A file of one of its projects, a document one of its tasks wrote, or a picture the person
 * sent it: what an orchestrator with no shell reads with (`tade_file_read`). Where a path
 * really is decides, so a link inside a project leads nowhere else.
 */
export async function readForIt(
  tade: Workbench,
  id: string,
  p: Params,
): Promise<string | PictureRead> {
  const given = expandHome(text(p.path))
  const picture = await sentToIt(tade, id, given)
  if (picture !== null) return picture
  const config = configFor(tade.config, id)
  const own = Object.entries(config.projects).flatMap(([name, { root }]) => [
    expandHome(root),
    documentsDir(tade.home, name),
    join(documentsDir(tade.home, name), '..', 'tasks'),
  ])
  if (given === '') throw new Error('say which file: a path')
  if (!isAbsolute(given)) throw new Error('say the whole path, from /')
  const real = await whereItIs(resolve(given))
  const roots = await Promise.all(own.map(whereItIs))
  const others = await Promise.all(
    Object.entries(tade.config.projects).flatMap(([name, { root }]) =>
      // One whose folder is not there is held by its name alone.
      Object.hasOwn(config.projects, name)
        ? []
        : [whereItIs(expandHome(root)).then((real) => real ?? expandHome(root))],
    ),
  )
  const inside =
    real !== null &&
    roots.some((root) => root !== null && isInside(real, root)) &&
    // A project kept inside another's folder is still that project's.
    !others.some((root) => isInside(real, root))
  if (!inside || real === null) throw new Error('there is no such file in your projects')
  const found = await stat(real)
  if (!found.isFile()) throw new Error(`${given} is not a file`)
  const from = Math.max(0, Number(p.from) || 0)
  const whole = await readFile(real, 'utf8')
  const find = text(p.find)
  if (find !== '') return foundIn(whole, find, from)
  const part = whole.slice(from, from + READ_MOST)
  const left = whole.length - from - part.length
  return left > 0
    ? `${part}\n\n(${left} characters more: ask again with from ${from + part.length})`
    : part
}

/**
 * The lines of a file that say `find`, in any case, from `from` on: each after the `from` that
 * reads on from it. A line longer than `FOUND_LINE` is shown around what was found in it.
 */
function foundIn(whole: string, find: string, from: number): string {
  const wanted = find.toLowerCase()
  const shown: string[] = []
  let more = 0
  let next = 0
  let start = 0
  for (const line of whole.split('\n')) {
    const at =
      start + line.length < from
        ? -1
        : line.toLowerCase().indexOf(wanted, Math.max(0, from - start))
    if (at >= 0 && shown.length < FOUND_MOST) {
      const cut = line.length > FOUND_LINE ? Math.max(0, at - FOUND_LINE / 4) : 0
      const part = line.slice(cut, cut + FOUND_LINE)
      const after = cut + part.length < line.length ? '…' : ''
      shown.push(`${start + cut}: ${cut > 0 ? '…' : ''}${part}${after}`)
    } else if (at >= 0) {
      if (more === 0) next = start
      more++
    }
    start += line.length + 1
  }
  if (shown.length === 0)
    return `Nothing ${from > 0 ? `from ${from} on` : 'in it'} says “${find}”: it is ${whole.length} characters long.`
  return [
    'Each line that says it, after the from that reads on from there:',
    ...shown,
    ...(more > 0 ? [`(${more} more lines: ask again with the same find and from ${next})`] : []),
  ].join('\n')
}

/** Whether this orchestrator is run with no shell and no files of its own: something is kept from it. */
export function keptApart(config: Workbench['config'], id: string): boolean {
  return perCompany(config) && !hearsAll(config, id)
}
