import type { TadeEvent } from './events.ts'
import { foldOf } from './lines-index.ts'
import { TADE } from './tade-id.ts'

// Where threads live, folded out of what the person told Tade (THREADS.md §3.9).
//
// Two kinds of place hold threads. A **section** is a project's, always there,
// named after it and never made by hand: it comes and goes with the project,
// and a closed project's folds into Closed with nothing lost. A **channel** is
// a long-lasting place that belongs to no project — `#releases`, `#incidents`
// — which only the person makes, renames, archives, pins, mutes and points at
// threads with follow rules. `#general` is a channel from the start, for what
// is nobody's project: thread agents, chats, one-off requests.
//
// **Channels only** (Amir, 28 Dec 2026: "Channels only, one default #general").
// The Threads area draws no section: a `project:` key is still read where an
// older line wrote one, and means `#general` with that project as a filter
// (`channelOf`). `#general` was `#tade-here` until then; a line naming
// `channel:tade-here` is read as `#general` (`placeKey`), so nothing older is
// lost and nothing is rewritten.
//
// **Told, never kept.** Nothing else can say that `#releases` exists, what it
// is called or what it follows, so each of those is a journal line, appended
// and never edited, and the places are their fold — the way notes and
// schedules are told and `runtimeFrom` is a fold. There is no `places.json` to
// drift from the journal. A channel's id is minted once, so renaming one never
// breaks a link, a pin or a follow rule.
//
// What the person told about a *thread* — a topic started, renamed, moved, a
// thread linked into a channel, pinned, followed, muted, archived, seen,
// summarised — is folded here too, because `threadOf` and `threadsFrom`
// (`threads.ts`) read both together. A line of a shape this does not know is
// skipped, never thrown over: the journal is older and newer than any reader.
//
// Pure: no I/O, no clock reads, no async.

/** A section's key, `project:<name>`, or a channel's, `channel:<id>`. */
export type PlaceKey = `project:${string}` | `channel:${string}`

/** The channel every machine has from the start, for what is nobody's project. */
export const DEFAULT_CHANNEL = 'general'
/** Its key. */
export const DEFAULT_PLACE: PlaceKey = `channel:${DEFAULT_CHANNEL}`
/** What `#general` was called until channels were all there is: its lines are read as `#general`'s. */
export const OLD_DEFAULT_CHANNEL = 'tade-here'
/** The old names, kept for the readers that still say them. */
export const TADE_HERE = DEFAULT_CHANNEL
export const TADE_HERE_PLACE: PlaceKey = DEFAULT_PLACE

/** A channel's id: lowercase letters, digits and dashes, minted once and never renamed. */
export const CHANNEL_ID = /^[a-z0-9][a-z0-9-]{0,47}$/

/**
 * The kinds a follow rule can be over: a channel follows every task, finding,
 * review or effort thread of a kind in the projects it names.
 */
export const FOLLOW_KINDS = ['task', 'finding', 'review', 'effort'] as const
export type FollowKind = (typeof FOLLOW_KINDS)[number]

/**
 * A rule a channel shows threads by: every thread of `kind` in `projects` (or
 * every project, where it names none) whose name matches `match` — a glob where
 * `*` is any run of characters, matched against the thread's key after its
 * kind (`tade/release-*`, `sentry.new-errors:*`).
 */
export interface FollowRule {
  kind: FollowKind
  projects: readonly string[]
  match: string | null
}

/** A channel, as the lines about it add up. */
export interface PlaceChannel {
  key: PlaceKey
  id: string
  name: string
  /** When it was made (ms); `#general`'s is 0. */
  at: number
  /** Who made it: the person, or the orchestrator on their words. */
  by: string
  /** Whose it is: a company's group id, or null for Tade's own (`thread-owners.ts`). */
  owner: string | null
  /** Archived: out of the list, still found and still where its threads are. */
  archived: boolean
  muted: boolean
  follows: readonly FollowRule[]
  /** Bound to a channel on a platform, on a Server (`place_bound`): `integration` and its id there. */
  bound: readonly { integration: string; external: string }[]
}

/** Where a thread's title came from: somebody chose it, Tade's small model named it, or its first words. */
export const THREAD_TITLED = ['person', 'tade', 'first-words'] as const
export type ThreadTitled = (typeof THREAD_TITLED)[number]

/** When a thread tells the person a reply came: every reply, only when it asks, or never. */
export const THREAD_NOTIFY = ['all', 'asks', 'none'] as const
export type ThreadNotify = (typeof THREAD_NOTIFY)[number]

/**
 * What a thread's own agent was told to run on, for that thread alone
 * (`thread_model`): each absent where it is as its channel says. A size
 * (`medium`), a route's name or a model id, as a size row takes one.
 */
export interface ThreadModelTold {
  model?: string
  account?: string
  thinking?: string
}

/** What the person told about one thread. Every field is absent where nothing was. */
export interface ThreadTold {
  /** A topic's, from `thread_started`: where it was begun, its title and the words it began with. */
  started?: { home: PlaceKey; title: string; said: string; by: string; at: number }
  /** Its title, as last renamed. */
  title?: string
  /**
   * Where its title came from, as last renamed: `tade` where the small model named it
   * (`thread_renamed.auto`), `person` where somebody chose it. Absent where nothing renamed it.
   */
  titled?: Exclude<ThreadTitled, 'first-words'>
  /** What its agent runs on, as told for this thread: absent where nothing was (as its channel). */
  model?: ThreadModelTold
  /** When it tells the person a reply came, as told: absent where as its channel (`thread_notify`). */
  notify?: ThreadNotify
  /** Its home, as last moved (topics only: a subject thread's project is a fact of its task). */
  movedTo?: PlaceKey
  /** The places it was linked into by hand, beyond its home. */
  linked: readonly PlaceKey[]
  /** What it was linked to by hand: `pr:…`, `sentry:…`, `linear:…`, `doc:…`. */
  subjects: readonly string[]
  followed: boolean
  /** Unfollowed by hand: nothing said in it follows it again, only a follow does. */
  unfollowed?: true
  muted: boolean
  archived: boolean
  /**
   * When Tade archived it for going quiet (`thread_archived` with `auto: true`,
   * `threads.archive_after_days`); absent where a person did, or nobody. A line
   * after it brings the thread back, in the fold.
   */
  autoArchivedAt?: number
  /** What the person has looked at in it, up to (ms): what unread is counted after. */
  seenUpTo: number
  /** When the newest thing looked at in it was said (ms), however the look said it: what *recently opened* is sorted by. */
  lookedAt?: number
  /** The line a look went up to, where it named one: the looks since 1 Jan 2027 do. */
  seenLine?: number
  /** How many *Mark all as read* came before it was last put back to unread: those reach it no more. */
  pastAll?: number
  /** A summary beside it (`thread_summary`), never in place of a word: as of when, and line `n`. */
  summary?: { upTo: number; n: number }
}

/** Everything the person told about places and threads, folded. */
export interface Places {
  /** Every channel, `#general` first, then in the order made; archived ones included. */
  channels: readonly PlaceChannel[]
  /** What is pinned, places and threads alike, in the order pinned. */
  pinned: readonly string[]
  /** Sections muted (`place_muted` on a `project:` place). */
  mutedSections: ReadonlySet<string>
  /** Sections archived by hand: a project can be hidden from the area without closing it. */
  archivedSections: ReadonlySet<string>
  /** What was told about each thread, by its key. */
  threads: ReadonlyMap<string, ThreadTold>
  /** Every *Mark all as read*, oldest first: its id and the line it went up to, null for one taken back. */
  seenAll: readonly { id: string; line: number | null }[]
  /**
   * A task whose conversation is a thread other than its own (`conversation_attached`
   * with `integration: 'tade'`): a task made in a topic is that topic's, one
   * conversation and not two.
   */
  attached: ReadonlyMap<string, `${string}:${string}`>
}

/**
 * How far a thread was read: every line up to `line`, and every line said by `upTo`, which is what
 * a look said before looks named a line.
 */
export interface ReadMark {
  line: number
  upTo: number
}

/**
 * Whether a line came after a mark. **In the order lines arrived, never by when they say they were
 * said**: one that arrives late with an older time was not on the screen that was answered.
 */
export const isNewTo = (mark: ReadMark, line: { at: number; seq: number }): boolean =>
  line.seq > mark.line && line.at > mark.upTo

/**
 * How far each thread has been read, over everything told: its own looks, and the furthest *Mark
 * all as read* that still stands and came after it was last put back to unread. Made once and
 * asked per thread, so thousands of threads and every mark ever made cost one pass each.
 */
export function readMarks(
  places: Pick<Places, 'seenAll'>,
): (told: Pick<ThreadTold, 'seenUpTo' | 'seenLine' | 'pastAll'>) => ReadMark {
  // The furthest of the marks from each one on.
  const from = [...places.seenAll.map((one) => one.line ?? 0), 0]
  for (let i = from.length - 2; i >= 0; i--) from[i] = Math.max(from[i] ?? 0, from[i + 1] ?? 0)
  return (told) => ({
    line: Math.max(told.seenLine ?? 0, from[told.pastAll ?? 0] ?? 0),
    upTo: told.seenUpTo,
  })
}

/** The kinds of line this fold reads: what a surface must read from the whole journal. */
export const PLACE_LINES = [
  'place_made',
  'place_owned',
  'place_renamed',
  'place_archived',
  'place_restored',
  'place_pinned',
  'place_unpinned',
  'place_muted',
  'place_unmuted',
  'place_follows',
  'place_unfollows',
  'place_bound',
  'place_unbound',
  'thread_started',
  'thread_renamed',
  'thread_moved',
  'thread_linked',
  'thread_unlinked',
  'thread_followed',
  'thread_unfollowed',
  'thread_muted',
  'thread_unmuted',
  'thread_archived',
  'thread_restored',
  'thread_seen',
  'thread_unseen',
  'threads_seen',
  'threads_unseen',
  'thread_summary',
  'thread_model',
  'thread_notify',
  'thread_with',
  'conversation_attached',
] as const

/** An owner as a line wrote it: a group's id, or null for Tade's, absent included. */
export function ownerSaid(value: unknown): string | null {
  const id = typeof value === 'string' ? value.trim() : ''
  return id === '' || id === TADE ? null : id
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const timeOf = (ts: string): number => {
  const at = Date.parse(ts)
  return Number.isNaN(at) ? 0 : at
}

/** A place's key as a line wrote it, or null where it is not one. */
export function placeKey(value: unknown): PlaceKey | null {
  const key = text(value)
  if (key.startsWith('project:') && key.length > 'project:'.length) return key as PlaceKey
  if (key === `channel:${OLD_DEFAULT_CHANNEL}`) return DEFAULT_PLACE
  if (key.startsWith('channel:') && CHANNEL_ID.test(key.slice('channel:'.length)))
    return key as PlaceKey
  return null
}

/**
 * The channel a place is drawn in: itself, or — for a section an older line
 * named, there being none now — `#general`, its project kept as a filter.
 */
export function channelOf(place: PlaceKey): PlaceKey {
  return place.startsWith('project:') ? DEFAULT_PLACE : place
}

/** The project a section's key is of, or null for a channel's. */
export function projectOfPlace(place: PlaceKey): string | null {
  return place.startsWith('project:') ? place.slice('project:'.length) : null
}

/** A section's key. */
export const sectionOf = (project: string): PlaceKey => `project:${project}`

/**
 * A channel's id made from a name somebody typed: lowercase, a dash between
 * words, nothing else — `Release notes!` is `release-notes` — and a number
 * after it where one of that id is already taken. Null where nothing of the
 * name is left to make one from.
 */
export function channelIdFor(name: string, taken: Iterable<string>): string | null {
  const base = name
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
  if (base === '') return null
  const used = new Set(taken)
  if (!used.has(base)) return base
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`
}

/** A follow rule as a line wrote it, or null where it is not one. */
function ruleOf(value: unknown): FollowRule | null {
  if (typeof value !== 'object' || value === null) return null
  const rule = value as Record<string, unknown>
  const kind = FOLLOW_KINDS.find((one) => one === rule.kind)
  if (kind === undefined) return null
  const projects = Array.isArray(rule.projects)
    ? rule.projects.map(text).filter((one) => one !== '')
    : []
  return { kind, projects, match: text(rule.match) || null }
}

const sameRule = (a: FollowRule, b: FollowRule): boolean =>
  a.kind === b.kind &&
  a.match === b.match &&
  a.projects.length === b.projects.length &&
  a.projects.every((one, i) => one === b.projects[i])

/** The line a mark names, or null where it names none. */
const lineIn = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null

/** The empty account of a thread nobody told anything about. */
const untold = (): ThreadTold => ({
  linked: [],
  subjects: [],
  followed: false,
  muted: false,
  archived: false,
  seenUpTo: 0,
})

function noPlaces() {
  const channels = new Map<string, PlaceChannel>([
    [
      DEFAULT_CHANNEL,
      {
        key: DEFAULT_PLACE,
        id: DEFAULT_CHANNEL,
        name: DEFAULT_CHANNEL,
        at: 0,
        by: 'tade',
        owner: null,
        archived: false,
        muted: false,
        follows: [],
        bound: [],
      },
    ],
  ])
  const pinned: string[] = []
  const mutedSections = new Set<string>()
  const archivedSections = new Set<string>()
  const threads = new Map<string, ThreadTold>()
  const attached = new Map<string, `${string}:${string}`>()
  const seenAll: { id: string; line: number | null }[] = []
  const allAt = new Map<string, number>()
  return {
    channels,
    pinned,
    mutedSections,
    archivedSections,
    threads,
    attached,
    seenAll,
    allAt,
  }
}

function placeStep(state: ReturnType<typeof noPlaces>, event: TadeEvent): void {
  const { channels, pinned, mutedSections, archivedSections } = state
  const { threads, attached, seenAll, allAt } = state
  const thread = (key: string): ThreadTold => {
    const was = threads.get(key)
    if (was) return was
    const one = untold()
    threads.set(key, one)
    return one
  }
  const put = (key: string, change: Partial<ThreadTold>) => {
    threads.set(key, { ...thread(key), ...change })
  }
  const channelAt = (place: PlaceKey | null): PlaceChannel | undefined =>
    place?.startsWith('channel:') ? channels.get(place.slice('channel:'.length)) : undefined
  const setChannel = (one: PlaceChannel, change: Partial<PlaceChannel>) =>
    channels.set(one.id, { ...one, ...change })

  const detail = event.detail
  const at = timeOf(event.ts)
  const by = text(detail.by) || 'you'
  switch (event.type) {
    case 'place_made': {
      const place = placeKey(detail.place)
      const name = text(detail.name)
      // A channel only, made once: a section is a project's and never made by hand.
      if (place === null || !place.startsWith('channel:') || name === '') break
      const id = place.slice('channel:'.length)
      if (channels.has(id)) break
      channels.set(id, {
        key: place,
        id,
        name,
        at,
        by,
        owner: ownerSaid(detail.owner),
        archived: false,
        muted: false,
        follows: [],
        bound: [],
      })
      break
    }
    case 'place_owned': {
      const one = channelAt(placeKey(detail.place))
      // `#general` is always Tade's: it is where what is nobody's lands.
      if (one && one.id !== DEFAULT_CHANNEL) setChannel(one, { owner: ownerSaid(detail.owner) })
      break
    }
    case 'place_renamed': {
      const one = channelAt(placeKey(detail.place))
      const name = text(detail.name)
      if (one && name !== '') setChannel(one, { name })
      break
    }
    case 'place_archived':
    case 'place_restored': {
      const place = placeKey(detail.place)
      const archived = event.type === 'place_archived'
      const one = channelAt(place)
      // `#general` is renamed, never archived: it is where what is nobody's lands.
      if (one && one.id !== DEFAULT_CHANNEL) setChannel(one, { archived })
      const project = place ? projectOfPlace(place) : null
      if (project !== null) {
        if (archived) archivedSections.add(project)
        else archivedSections.delete(project)
      }
      break
    }
    case 'place_pinned':
    case 'place_unpinned': {
      const key = placeKey(detail.place) ?? (text(detail.thread) || null)
      if (key === null) break
      const at = pinned.indexOf(key)
      if (at >= 0) pinned.splice(at, 1)
      if (event.type === 'place_pinned') pinned.push(key)
      break
    }
    case 'place_muted':
    case 'place_unmuted': {
      const place = placeKey(detail.place)
      const muted = event.type === 'place_muted'
      const one = channelAt(place)
      if (one) setChannel(one, { muted })
      const project = place ? projectOfPlace(place) : null
      if (project !== null) {
        if (muted) mutedSections.add(project)
        else mutedSections.delete(project)
      }
      break
    }
    case 'place_follows':
    case 'place_unfollows': {
      const one = channelAt(placeKey(detail.place))
      const rule = ruleOf(detail.rule)
      if (!one || rule === null) break
      const rest = one.follows.filter((each) => !sameRule(each, rule))
      setChannel(one, { follows: event.type === 'place_follows' ? [...rest, rule] : rest })
      break
    }
    case 'place_bound':
    case 'place_unbound': {
      const one = channelAt(placeKey(detail.place))
      const integration = text(detail.integration)
      const external = text(detail.external)
      if (!one || integration === '' || external === '') break
      const rest = one.bound.filter(
        (each) => each.integration !== integration || each.external !== external,
      )
      setChannel(one, {
        bound: event.type === 'place_bound' ? [...rest, { integration, external }] : rest,
      })
      break
    }
    case 'thread_started': {
      const key = text(detail.thread)
      const home = placeKey(detail.home)
      // A topic is the one thread a person starts: every other thread's subject made it.
      if (!key.startsWith('topic:') || key === 'topic:' || home === null) break
      if (thread(key).started) break
      put(key, {
        started: { home, title: text(detail.title), said: text(detail.said), by, at },
      })
      break
    }
    case 'thread_renamed': {
      const key = text(detail.thread)
      const title = text(detail.title)
      if (key === '' || title === '') break
      // Named by Tade's small model, it never replaces a title somebody chose: a person's
      // rename, or the orchestrator naming the topic it started, stands (design §3.3).
      if (detail.auto === true) {
        const was = thread(key)
        if (was.titled === 'person' || (was.started && startedNamed(was.started))) break
        put(key, { title, titled: 'tade' })
        break
      }
      put(key, { title, titled: 'person' })
      break
    }
    case 'thread_moved': {
      const key = text(detail.thread)
      const into = placeKey(detail.into)
      // Only a topic moves: a task's project is a fact of its task file, so it is linked instead.
      if (key.startsWith('topic:') && into !== null) put(key, { movedTo: into })
      break
    }
    case 'thread_linked':
    case 'thread_unlinked': {
      const key = text(detail.thread)
      if (key === '') break
      const told = thread(key)
      const linking = event.type === 'thread_linked'
      const into = placeKey(detail.into)
      if (into !== null) {
        const rest = told.linked.filter((one) => one !== into)
        put(key, { linked: linking ? [...rest, into] : rest })
      }
      const subject = text(detail.subject)
      if (subject !== '') {
        const rest = told.subjects.filter((one) => one !== subject)
        put(key, { subjects: linking ? [...rest, subject] : rest })
      }
      break
    }
    case 'thread_followed':
    case 'thread_unfollowed': {
      const key = text(detail.thread)
      if (key === '') break
      const { unfollowed: _was, ...rest } = thread(key)
      const followed = event.type === 'thread_followed'
      threads.set(key, { ...rest, followed, ...(followed ? {} : { unfollowed: true as const }) })
      break
    }
    case 'thread_muted':
    case 'thread_unmuted': {
      const key = text(detail.thread)
      if (key !== '') put(key, { muted: event.type === 'thread_muted' })
      break
    }
    case 'thread_archived':
    case 'thread_restored': {
      const key = text(detail.thread)
      if (key === '') break
      // Archived by Tade for going quiet: any line newer than it brings the thread back (the fold).
      const auto = event.type === 'thread_archived' && detail.auto === true
      put(key, {
        archived: event.type === 'thread_archived',
        autoArchivedAt: auto ? timeOf(event.ts) : undefined,
      })
      break
    }
    case 'thread_seen': {
      const key = text(detail.thread)
      const { upTo } = detail
      const line = lineIn(detail.line)
      if (key === '') break
      // Seen only ever moves forward: an older look from another surface takes nothing back.
      const was = thread(key)
      const at = typeof upTo === 'number' && Number.isFinite(upTo) ? upTo : 0
      put(key, {
        ...(at > (was.lookedAt ?? 0) ? { lookedAt: at } : {}),
        ...(line === null
          ? { seenUpTo: Math.max(at, was.seenUpTo) }
          : { seenLine: Math.max(line, was.seenLine ?? 0) }),
      })
      break
    }
    case 'thread_unseen': {
      // Put back to unread from a line on, by the person's own press: the one way back.
      const key = text(detail.thread)
      const line = lineIn(detail.line)
      if (key === '' || line === null) break
      put(key, { seenLine: line - 1, seenUpTo: 0, pastAll: seenAll.length })
      break
    }
    case 'threads_seen': {
      const id = text(detail.id)
      const line = lineIn(detail.line)
      if (id === '' || line === null || allAt.has(id)) break
      allAt.set(id, seenAll.length)
      seenAll.push({ id, line })
      break
    }
    case 'threads_unseen': {
      const id = text(detail.id)
      const at = allAt.get(id)
      if (at !== undefined) seenAll[at] = { id, line: null }
      break
    }
    case 'thread_summary': {
      const key = text(detail.thread)
      const upTo = detail.upTo
      const n = detail.n
      if (key === '' || typeof upTo !== 'number' || typeof n !== 'number') break
      put(key, { summary: { upTo, n } })
      break
    }
    case 'thread_model': {
      const key = text(detail.thread)
      if (key === '') break
      // Each of the three as told, `''` as its channel: a line says all three, so it replaces.
      const model = toldModel(detail)
      const { model: _was, ...rest } = thread(key)
      threads.set(key, model === null ? rest : { ...rest, model })
      break
    }
    case 'thread_notify': {
      const key = text(detail.thread)
      if (key === '') break
      const notify = THREAD_NOTIFY.find((one) => one === text(detail.notify))
      const { notify: _was, ...rest } = thread(key)
      threads.set(key, notify === undefined ? rest : { ...rest, notify })
      break
    }
    case 'conversation_attached': {
      // Local Tade's own threads: a task made in a topic is that topic's from then on.
      const key = text(detail.thread)
      if (detail.integration === 'tade' && event.task && key.includes(':'))
        attached.set(event.task, key as `${string}:${string}`)
      break
    }
    default:
      break
  }
}

const placesOf = foldOf(noPlaces, placeStep)

/**
 * The places and what was told about threads, out of the journal's lines in
 * order. Reads `PLACE_LINES` and skips every other line, and any of those whose
 * detail does not say what it must.
 * The same array asked again after it grew reads only what is new. What is handed out is a copy,
 * and what was told about a thread is another object once it changes, and only then.
 */
export function placesFrom(events: readonly TadeEvent[]): Places {
  const told = placesOf(events)
  return {
    channels: [...told.channels.values()],
    pinned: [...told.pinned],
    mutedSections: new Set(told.mutedSections),
    archivedSections: new Set(told.archivedSections),
    threads: new Map(told.threads),
    seenAll: [...told.seenAll],
    attached: new Map(told.attached),
  }
}

/** What a thread is called until its first line names it: a placeholder, never words anybody said. */
export const NEW_THREAD = 'New thread'

/**
 * Whether a topic was begun with a title somebody chose: the orchestrator's
 * `tade_thread start`, or a title that is not just its first words. A title
 * that is the words it began with, or their start, was nobody's choice.
 */
export function startedNamed(started: NonNullable<ThreadTold['started']>): boolean {
  if (started.title === '' || started.title === NEW_THREAD) return false
  if (started.by === 'orchestrator') return true
  const words = started.said.replace(/\s+/g, ' ')
  const title = started.title.replace(/[….]+$/, '').trim()
  return words === '' ? false : !words.startsWith(title)
}

/** A thread's model as a `thread_model` line tells it, or null where it says every one is as its channel. */
function toldModel(detail: Record<string, unknown>): ThreadModelTold | null {
  const model = text(detail.model)
  const account = text(detail.account)
  const thinking = text(detail.thinking)
  if (model === '' && account === '' && thinking === '') return null
  return {
    ...(model ? { model } : {}),
    ...(account ? { account } : {}),
    ...(thinking ? { thinking } : {}),
  }
}

/** What was told about a thread, or the empty account where nothing was. */
export function toldOf(places: Places, key: string): ThreadTold {
  return places.threads.get(key) ?? untold()
}

/** A thread as an agent is told it: its title, and its home as a person reads it (`#general`). */
export interface ThreadNamed {
  title: string
  home: string
}

/**
 * A topic as its agent is told it: its title as last renamed, and where it is
 * now, as the list names it — `#general`, or a channel the person made. Null for a
 * topic nobody started, which no agent stands in.
 */
export function threadNamed(places: Places, topic: string): ThreadNamed | null {
  const told = places.threads.get(topic)
  if (!told?.started) return null
  const home = channelOf(told.movedTo ?? told.started.home)
  const channel = places.channels.find((one) => one.key === home)
  return {
    title: told.title ?? told.started.title,
    home: `#${channel?.name ?? home.slice('channel:'.length)}`,
  }
}

/** A glob where `*` is any run of characters, matched whole. */
export function globMatches(glob: string, value: string): boolean {
  const parts = glob.split('*')
  if (parts.length === 1) return glob === value
  let at = 0
  for (const [i, part] of parts.entries()) {
    if (i === 0) {
      if (!value.startsWith(part)) return false
      at = part.length
      continue
    }
    if (i === parts.length - 1) return value.length - at >= part.length && value.endsWith(part)
    const found = value.indexOf(part, at)
    if (found < 0) return false
    at = found + part.length
  }
  return true
}
