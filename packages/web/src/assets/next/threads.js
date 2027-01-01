// The Threads place's words, pure (`test/desk-threads.test.ts`): out of
// `tade/1`'s answers as `GET /api/threads` hands them over. Read with its
// screen (`threads-screen.js`), never with the first visit.

import { badgesOf } from './rail.js'
import { exactSaid, spanSaid } from './times.js'

/** Tade's own orchestrator (`@tade/core`'s `TADE`), which no group can be called. */
const TADE = '@tade'

/**
 * Whom a channel may belong to, by id, each with its letter and tone as the orchestrators' own
 * list gives them (`talks.js`); null where the machine has the one, and nothing here says whose.
 */
export function ownersOf(places) {
  const all = places?.owners
  if (!all?.length) return null
  const badges = badgesOf(all.map((one) => ({ id: `talk:${one.id}`, name: one.name })))
  return new Map(
    all.map((one, n) => [one.id, { ...one, ...badges[n], ...(one.gone ? { letter: '?' } : {}) }]),
  )
}

/** The owner a channel's name says (`@tade/core`'s `ownerNamed`): `northwind-refunds` is Northwind's; none is Tade's. */
export function ownerNamed(owners, name) {
  const slug = (text) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
  const said = `${slug(name)}-`
  let best = { id: TADE, size: 0 }
  for (const { id, name: called, gone } of owners.values())
    if (id !== TADE && !gone)
      for (const word of [slug(id), slug(called)])
        if (word.length > best.size && said.startsWith(`${word}-`)) best = { id, size: word.length }
  return best.id
}

/** Where the three reads are asked for: `of` names which, the rest is its own query. */
export function threadsPath(of, query = {}) {
  const asked = new URLSearchParams({ of })
  for (const [name, value] of Object.entries(query)) if (value) asked.set(name, value)
  return `/api/threads?${asked}`
}

/** A count, small: none at nought, and never past 99. */
export const smallCount = (n) => (n > 0 ? String(Math.min(n, 99)) : '')

/** `3 new`, of the replies the machine says are new (`newReplies`): nothing where it says none. */
export const newSaid = (n) => (n > 0 ? `${smallCount(n)} new` : '')

/**
 * What this device keeps of the Threads place: each channel's sort, the sidebar put away, and what
 * was open there last (`last`: a channel, and a thread or none), where Threads opens again.
 */
const THREADS_KEY = 'tade.next.threads'

/** What was kept, or nothing where the browser keeps nothing. */
export function threadsKept() {
  try {
    const read = JSON.parse(globalThis.localStorage?.getItem(THREADS_KEY) ?? '{}')
    return {
      sort: read?.sort && typeof read.sort === 'object' ? read.sort : {},
      side: read?.side === true,
      ...(typeof read?.last?.of === 'string' && typeof read.last.at === 'string'
        ? { last: { of: read.last.of, at: read.last.at } }
        : {}),
    }
  } catch {
    // Not JSON, or a private window: nothing kept.
    return { sort: {}, side: false }
  }
}

/** Keep them: where the browser will not, they hold until the page closes. */
export function keepThreads(kept) {
  try {
    globalThis.localStorage?.setItem(THREADS_KEY, JSON.stringify(kept))
  } catch {
    // Not kept.
  }
}

/** What an empty channel offers to write, to its orchestrator and to an agent: words for its box, never sent. */
export const STARTS = ['What needs me?', 'Help me plan ', '@agent Look into ']

/** What the orchestrator whose the channel is may always be called, whatever its name (`ORCH_NAMES`, core). */
export const ORCH_NAMES = ['orch', 'tade']

/** The channels as the side lists them, `#general` first, muted ones counting nothing. */
export function railOf(places) {
  const channels = (places?.channels ?? []).map((one) => ({
    key: one.key,
    glyph: '#',
    name: one.name,
    // Counted are the threads somebody follows; what else is new makes the name bold and no more.
    n: one.muted ? 0 : (one.unreadFollowed ?? one.unread),
    loud: !one.muted && one.unread > 0,
    muted: one.muted,
    asks: one.waiting > 0,
    newest: one.newest ?? null,
    ...(one.owner ? { owner: one.owner } : {}),
  }))
  const first = places?.default
  return {
    channels: [
      ...channels.filter((one) => one.key === first),
      ...channels.filter((one) => one.key !== first),
    ],
  }
}

const BY = { you: 'You', device: 'You', orchestrator: 'Tade', tade: 'Tade' }

/** An agent's name, out of its task: the part after the project. */
const agentName = (task) => task.slice(task.indexOf('/') + 1)

/**
 * Who said a line, as the conversation names them: the orchestrator that wrote it by its own
 * name, and an agent by its task where one is known — a topic's own by its id off the key.
 */
export function authorOf(line, thread, owners = null) {
  // The machine's own word for them, where it says one; an older one leaves it to be worked out.
  if (line.who) return line.who
  if (line.owner) return owners?.get(line.owner)?.name ?? BY.orchestrator
  if (line.by === 'orchestrator' && owners && thread?.owner)
    return owners.get(thread.owner)?.name ?? BY.orchestrator
  if (line.by !== 'agent') return BY[line.by] ?? line.by
  const task = line.task ?? thread?.task ?? thread?.agent?.id ?? ownAgentOf(thread?.key)
  return task ? agentName(task) : 'agent'
}

/** A topic's own agent, `here/<id>`, read off its key; null for any other. */
const ownAgentOf = (key) =>
  typeof key === 'string' && key.startsWith('topic:') ? `here/${key.slice(6)}` : null

/** How an agent called from a thread stands, as the agent rows say it (`THREAD_CALLED`), with their own mark (`MARK_GLYPHS`). */
const CALLED = {
  working: { said: '◆ working', tone: 'work', group: 'work' },
  idle: { said: '◆ idle', tone: 'idle', group: 'idle' },
  'needs-you': { said: '? asks you', tone: 'need', group: 'need' },
  failed: { said: '✗ failed', tone: 'bad', group: 'fail' },
  done: { said: '✓ done', tone: 'done', group: 'done' },
  stopped: { said: '◇ stopped', tone: 'idle', group: 'off' },
  parked: { said: '◇ parked', tone: 'idle', group: 'parked' },
  gone: { said: 'gone', tone: 'idle', group: 'off' },
  unknown: { said: 'cannot tell', tone: 'idle', group: 'off' },
  // Of work made in a thread alone (`THREAD_LIVE_STATES`).
  queued: { said: 'waiting to start', tone: 'idle', group: 'queue' },
  declined: { said: 'declined', tone: 'idle', group: 'off' },
}

/**
 * Who is in a thread, out of a thread read (its *Who* sheet): which orchestrator answers in it —
 * its channel's, by name, or Tade's own with one — and each agent called from it, its own
 * first, with how it stands. `agents` absent is an older Tade that does not say.
 */
export function whoOf(view, owners = null) {
  const thread = view?.thread ?? null
  if (thread === null) return null
  const owner = owners?.get(thread.owner ?? TADE) ?? null
  const answers = owner ? owner.name + (owner.gone ? ' · nobody answers' : '') : 'Tade'
  const agents = view.agents
  return {
    answers,
    agents: (agents ?? []).map((one) => {
      const kind =
        one.task === ownAgentOf(thread.key)
          ? 'its own agent'
          : one.task.startsWith('here/')
            ? 'a thread’s agent'
            : 'task'
      const { said, tone } = CALLED[one.state] ?? CALLED.unknown
      return { task: one.task, name: agentName(one.task), kind, said, tone }
    }),
    // Said, never left blank: an older Tade's answer names no agents, which is not none.
    none:
      agents === undefined
        ? 'That Tade does not say which agents were called here: update it'
        : agents.length === 0
          ? 'No agent was called from here'
          : '',
  }
}

/** A day's start, local, in ms. */
const dayStart = (ms) => new Date(ms).setHours(0, 0, 0, 0)

/**
 * When, as a row says it: `now`, `9m`, `14:05` today, `Yesterday`, `Mon`
 * within the week, then `12 Dec`. Never a bare `3d`, which reads like a
 * duration (design §4.1).
 */
export function ageSaid(at, now) {
  const ms = Date.parse(at ?? '')
  if (!(ms > 0)) return ''
  const minutes = Math.max(0, Math.floor((now - ms) / 60_000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const days = Math.round((dayStart(now) - dayStart(ms)) / 864e5)
  if (days === 0) return clockOf(at)
  if (days === 1) return 'Yesterday'
  const [day, month] = new Date(ms).toDateString().split(' ')
  return days < 7 ? day : `${new Date(ms).getDate()} ${month}`
}

/** When it was last active and began, and its title folded for comparing: the machine's sort keys, else the page's guess. */
const keysOf = (thread) => ({
  active: Date.parse(thread.sort?.active ?? thread.last?.at ?? '') || 0,
  created: Date.parse(thread.sort?.created ?? thread.opening?.at ?? thread.last?.at ?? '') || 0,
  title: thread.sort?.title ?? (thread.title ?? '').toLowerCase(),
})

/** How a channel is read: as its messages, or as a list of its threads in one of four orders. */
export const SORTS = [
  { key: 'sent', said: 'Messages as sent' },
  { key: 'recent', said: 'Recent activity' },
  { key: 'unread', said: 'Unread first' },
  { key: 'created', said: 'Newest created' },
  { key: 'name', said: 'Name' },
]

/** Threads in the order asked for, a copy: never the read's own list sorted under the page. */
export function sortedBy(threads, by = 'recent') {
  const keyed = threads.map((one) => [one, keysOf(one)])
  const recent = (a, b) => b[1].active - a[1].active
  const order =
    {
      recent,
      unread: (a, b) =>
        Number(b[0].unread > 0 && !b[0].muted) - Number(a[0].unread > 0 && !a[0].muted) ||
        recent(a, b),
      created: (a, b) => b[1].created - a[1].created || recent(a, b),
      name: (a, b) => a[1].title.localeCompare(b[1].title) || recent(a, b),
    }[by] ?? recent
  return keyed.sort(order).map(([one]) => one)
}

/**
 * Whether its own agent is in a turn. `Idle` beside `working` is an older Tade's, which called
 * every agent still alive that, for hours after its answer.
 */
export const inTurn = (thread) => thread?.state === 'working' && thread.doing !== 'Idle'

/**
 * How its agent stands, as a row says it: a word and its tone, and the agent rows' own
 * state mark (`group`, `MARK_GLYPHS`) — working is their turning spinner; null where it has none.
 */
export function agentSaid(thread) {
  if (thread.waiting > 0) return { said: 'asks you', tone: 'need', group: 'need' }
  if (inTurn(thread)) return { said: 'working', tone: 'work', group: 'work' }
  if (thread.agent?.state === 'running') return { said: 'idle', tone: 'idle', group: 'idle' }
  if (thread.agent) return { said: 'stopped', tone: 'idle', group: 'off' }
  return null
}

/**
 * One thread as every list draws it (design §4.1): unread, its title, when,
 * who spoke last and what, then its agent, model, messages, automations and
 * what asks you. Nothing in it is a kind word (`chat`, `topic`, `conversation`).
 */
export function factsOf(thread, now) {
  const last = thread.last
  const who = last ? (last.who ?? authorOf(last, thread)) : ''
  const agent = agentSaid(thread)
  const meta = []
  const fresh = thread.muted ? '' : newSaid(thread.newReplies)
  if (fresh) meta.push({ said: fresh, tone: 'new' })
  if (agent) meta.push(agent)
  else if (thread.task)
    meta.push({ said: thread.state, tone: thread.state === 'working' ? 'work' : 'idle' })
  if (thread.model?.label) meta.push({ said: thread.model.label, tone: '' })
  if (thread.messages > 0)
    meta.push({ said: `${thread.messages} msg${thread.messages === 1 ? '' : 's'}`, tone: '' })
  // In words: `⏱` is an emoji on a phone, and no glyph here is ever one.
  if (thread.automations > 0)
    meta.push({
      said: `${thread.automations} automation${thread.automations === 1 ? '' : 's'}`,
      tone: '',
    })
  if (thread.waiting > 0 && agent?.said !== 'asks you')
    meta.push({ said: `? ${thread.waiting}`, tone: 'need' })
  return {
    key: thread.key,
    title: thread.title || thread.key,
    age: ageSaid(last?.at ?? thread.sort?.active, now),
    loud: thread.unread > 0 && !thread.muted,
    // A pin says no `muted`: a yes or a no, because `classOn` toggles on anything else.
    muted: thread.muted === true,
    pinned: thread.pinned,
    who,
    // Where the words could not be read the machine says `''`: never `replied (line N)`.
    says: (last?.says ?? '').replace(/\s+/g, ' ').trim() || (last ? '…' : ''),
    meta,
    // Hovered: the whole title and how it began.
    tip: [thread.title, thread.opening?.says].filter(Boolean).join('\n\n'),
  }
}

/**
 * The sidebar's sections, as Slack's (Amir, 31 Dec: "I don't want list of recents… I didn't know
 * what to click here, what is thread and what not"): the channels and nothing else — no Recent,
 * no Pinned, no thread listed under its channel. Each channel is a row, its unread only above
 * nought, opening its page, where its threads are one list with the pinned first. On one screen
 * the rows sit under a Channels heading and say the newest thing said in them; where there are several
 * orchestrators (`owners`), each heads the channels that are its, one with none too.
 */
export function sectionsOf(rail, { one, now, owners = null }) {
  const sections = []
  if (one && rail.channels.length > 0 && owners === null)
    sections.push({ key: 'channels', name: 'Channels' })
  const theirs = (id) => rail.channels.filter((each) => (each.owner ?? TADE) === id)
  const ordered = owners
    ? [...owners.values()].flatMap((owner) => {
        const its = theirs(owner.id)
        // One that is gone is there only for the channels still naming it.
        return owner.gone && !its.length ? [] : [{ owner }, ...its]
      })
    : rail.channels
  for (const channel of ordered) {
    if (channel.glyph === undefined) {
      const { owner } = channel
      sections.push({ key: `owner:${owner.id}`, name: owner.name, owner })
      continue
    }
    // The newest thing said in it, in the channel's own answer: no thread is read for it.
    const { newest } = channel
    const who = newest ? authorOf(newest, null, owners) : ''
    const words = (newest?.says ?? '').replace(/\s+/g, ' ').trim()
    const under = newest ? `${who}: ${words || '…'}` : ''
    sections.push({
      key: channel.key,
      name: `# ${channel.name}`,
      channel,
      under: one ? under : '',
      asks: channel.asks,
      age: one && newest ? ageSaid(newest.at, now) : '',
    })
  }
  return sections
}

/**
 * The unread threads of every channel as their list draws them: what is unread, then under `All
 * read` what else you follow, in the machine's order. One read while the list is open (`stays`, kept
 * here) keeps its place until the list is left: nothing moves from under a finger.
 */
export function unreadRows(rows, stays, now) {
  for (const { thread } of rows) if (thread.unread > 0) stays.add(thread.key)
  const when = ({ thread }) => Date.parse(thread.last?.at ?? '') || 0
  const top = rows.filter((one) => stays.has(one.thread.key)).sort((a, b) => when(b) - when(a))
  const rest = rows.filter((one) => !stays.has(one.thread.key))
  const row = ({ thread, channel }) => ({
    ...factsOf(thread, now),
    under: `# ${channel.name}`,
    fresh: newSaid(thread.newReplies),
    made: thread.automation !== undefined,
  })
  const head = rest.length > 0 ? [{ key: 'read', head: 'All read' }] : []
  return [...top.map(row), ...head, ...rest.map(row)]
}

/** A channel's threads as its page lists them: the pinned first, as Slack keeps them, then in the order asked. */
export function pinnedFirst(threads) {
  return [...threads.filter((one) => one.pinned), ...threads.filter((one) => !one.pinned)]
}

/** A snippet as three pieces — before, found, after — out of where the machine says the words are. */
export function spanned(snippet, span) {
  const from = Math.max(0, Math.min(snippet.length, span?.from ?? 0))
  const to = Math.min(snippet.length, from + Math.max(0, span?.length ?? 0))
  return [snippet.slice(0, from), snippet.slice(from, to), snippet.slice(to)]
}

/** What a model chip says: the thread's own, else its channel's, else every thread's; `•` where it was chosen here. */
export function chipOf(thread, channel, places) {
  const model = thread?.model ?? channel?.model ?? places?.model ?? null
  if (model === null) return null
  const said = model.label || model.asked || 'Model'
  return {
    said: `${said}${model.account && model.from === 'thread' ? ` · ${model.account}` : ''}`,
    told: model.from === 'thread',
    pending: model.pending === true,
  }
}

/** The day a line was said on, as a conversation divides them: `Today`, `Yesterday`, `Fri 26 Dec`. */
export function dayOf(at, now) {
  const when = new Date(at)
  if (Number.isNaN(when.getTime())) return ''
  const days = Math.round((dayStart(now) - dayStart(at)) / 864e5)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  const [day, month] = when.toDateString().split(' ')
  return `${day} ${when.getDate()} ${month}`
}

/** The clock a line was said at, as `09:12`, in the zone the page is in. */
export function clockOf(at) {
  const when = new Date(at)
  if (Number.isNaN(when.getTime())) return ''
  const two = (n) => String(n).padStart(2, '0')
  return `${two(when.getHours())}:${two(when.getMinutes())}`
}

/** When, whole and in words, as a reply's row and a thread's first message say it: `Today at 09:12`. */
export const whenSaid = (at, now) => [dayOf(at, now), clockOf(at)].filter(Boolean).join(' at ')

/** What a speaker is, beside their name: nothing for a person, for Tade, or where the name says it already. */
export function tagOf({ by, author }) {
  if (by === 'agent') return /^(its |an )?agent$/i.test(author) ? '' : by
  if (by === 'watch') return 'automation'
  return by === 'orchestrator' && author !== BY.orchestrator ? by : ''
}

/** How a result Tade said went, `good` or `bad`, for the bar beside it: its own words (`wordsOf`, core), nobody else's. */
export const wentOf = (by, says) =>
  by !== 'tade' && by !== 'watch'
    ? ''
    : /^CI passed/.test(says)
      ? 'good'
      : /^CI failed| failed$/.test(says)
        ? 'bad'
        : ''

/** `6 replies`: nothing at nought, or where it is not known. */
export const repliesSaid = (n) => (n > 0 ? `${n} repl${n === 1 ? 'y' : 'ies'}` : '')

/** How many replies a thread has: what was said under its first message, or by its count where not all is here. */
export function repliesOf(view) {
  if (view?.left > 0) return (view.thread?.messages ?? 0) - 1
  return (view?.lines ?? []).slice(1).filter((one) => one.kind === 'said').length
}

/**
 * The first of a channel's messages that is new, by its thread, or null: the newest run of other
 * people's messages with something unread, one's own among them passed over.
 */
export function newRoot(roots) {
  let first = null
  for (const one of [...roots].reverse()) {
    if (one.by === 'you') continue
    if (!one.loud) break
    first = one.key
  }
  return first
}

/** Which line one is, over every read of its thread. */
export const lineId = (line) => `${line.seq}:${line.at}`

/**
 * The first new line of a thread as it was opened, or null: the machine's word (`firstNew`). Where
 * it says something is new and no line here is its first, that one is further up: all here is new.
 */
export function firstNew(view) {
  const line = view?.lines?.find((one) => one.firstNew) ?? (view?.unseen ? view.lines?.[0] : null)
  return line ? lineId(line) : null
}

/**
 * A thread's lines as messages: one author's within five minutes are one. A
 * question is a card drawn **once**: a second naming the same item is left out.
 * `first` is the first new line (`lineId`): its message is its own, and `fresh`.
 */
export function messagesOf(view, owners = null, now = Date.now(), first = null) {
  const thread = view?.thread ?? null
  const out = []
  const carded = new Set()
  let fresh = false
  for (const line of view?.lines ?? []) {
    if (lineId(line) === first) fresh = true
    if (line.card !== undefined) {
      if (carded.has(line.card.waiting)) continue
      carded.add(line.card.waiting)
    }
    // Work made here is a card of its own, once, and nobody's message.
    if (line.job !== undefined) {
      const job = view.jobs?.find((one) => one.task === line.job)
      if (job !== undefined) {
        if (!out.some((one) => one.job?.task === job.task))
          out.push({
            key: `job:${job.task}`,
            at: line.at,
            job,
            words: [],
            ...(fresh ? { fresh } : {}),
          })
        fresh = false
        continue
      }
    }
    const author = authorOf(line, thread, owners)
    const before = out.at(-1)
    // What went with it, where a line carries any: drawn as small pictures under its words.
    // A wait on CI says how long it was: `CI passed · waited 6m 40s` (`ThreadLine.waited`).
    const waited = spanSaid(line.waited)
    const says = waited === '' ? line.says : `${line.says} · waited ${waited}`
    // Whom it asked, by the names a person would have typed: those are lit in it.
    const names = (line.to ?? []).flatMap((id) =>
      typedAs(
        id,
        id.includes('/') ? agentName(id) : (owners?.get(id)?.name ?? id.replace(/^@/, '')),
      ),
    )
    const words = { kind: line.kind, says, files: line.files ?? [], names }
    // How what it asked goes, which milestone of the work made here it is, and where that is read.
    for (const more of ['mark', 'milestone', 'url']) if (line[more]) words[more] = line[more]
    if (
      before?.author === author &&
      !fresh &&
      !line.card &&
      !before.card &&
      // A thread's first message is its own, whoever goes on after it.
      (out.length > 1 || view.left > 0) &&
      Date.parse(line.at) - Date.parse(before.at) < 300_000
    )
      before.words.push(words)
    else
      out.push({
        key: `${line.seq}:${line.at}:${out.length}`,
        author,
        by: line.by === 'device' ? 'you' : line.by,
        ...(line.owner && owners?.has(line.owner) ? { owner: owners.get(line.owner) } : {}),
        at: line.at,
        clock: clockOf(line.at),
        exact: exactSaid(line.at, now),
        words: [words],
        card: line.card,
        ...(fresh ? { fresh } : {}),
      })
    fresh = false
  }
  return out
}

/**
 * What a thread's head no longer says: how its agent stands (`state`, on the row under its first
 * message), and for its ⋯ what it runs on, how many messages, where it lives, and its bell where it
 * is not the usual one.
 */
export function headOf(thread, channels, owners = null) {
  if (thread === null) return { state: null, where: '' }
  const name = (key) => `# ${channels?.find((one) => one.key === key)?.name ?? key}`
  const agent = agentSaid(thread)
  // A thread that is only open says nothing of an agent.
  const state =
    agent ??
    (thread.task && thread.state === 'working'
      ? { said: 'working', tone: 'work', group: 'work' }
      : null)
  const where = []
  // Where there are several orchestrators its channel is said beside whose it is (`answersIn`).
  if (thread.home !== null && !owners) where.push(name(thread.home))
  // What it runs on is its own agent's: an orchestrator answers on its own.
  const own = ownRuns(thread)
  if (own && thread.model?.label)
    where.push(thread.model.label + (thread.model.pending ? ' after this turn' : ''))
  // Who it runs as, as the TUI's head says it: inherited, it is the account Tade's own work runs as.
  if (own && thread.model?.account) where.push(thread.model.account)
  if (thread.messages > 0) where.push(`${thread.messages} msgs`)
  if (thread.project !== null) where.push(thread.project)
  for (const one of thread.linkedInto) where.push(`↗ ${name(one)}`)
  const bell = notifySaid(thread)
  if (bell !== '') where.push(bell)
  return { state, where: where.join(' · ') }
}

/** A thread's own agent, or what one it would get runs on, is its to say: there is one, or it was chosen. */
export const ownRuns = (thread) => Boolean(thread?.agent) || thread?.model?.from === 'thread'

/** What somebody asked may have been typed as after an `@`, by their id and name. */
export const typedAs = (id, name) => [
  name,
  name.replace(/\s+/g, '-'),
  ...(id.startsWith('here/') ? ['agent'] : id.includes('/') ? [id] : ORCH_NAMES),
]

/** The `@names` in somebody's words, and where each is: never in code or an address (`mentionsIn`, core). */
export function mentionsIn(text) {
  const plain = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, (code) => ' '.repeat(code.length))
  return [...plain.matchAll(/(?<![\w@./+-])@([A-Za-z0-9][\w./-]*)/g)].flatMap((found) => {
    const name = found[1].replace(/[./-]+$/, '')
    return name === '' ? [] : [{ name, from: found.index, length: name.length + 1 }]
  })
}

/** The most one message asks (`MENTIONS_MOST`, core). */
const ASKS_MOST = 4

/**
 * Whom the words in a box ask, as they are typed: `to`, the ids of those they name, and their
 * `names`; with nobody in it they ask `owner`, the orchestrator whose the channel is. `quoted` is
 * where the `@`s that were pasted are, which ask nobody but where the words begin with them; one
 * further in that is somebody's is said not to be asked (`whoAnswers` and `pastedOver`, core).
 * `known` is who is here, null until that is read: `unread` are the names it cannot say yet.
 * `trouble` is a name that is nobody's or is not asked, and `stops` whether they cannot be sent for
 * it: words begun with a name were meant for somebody, and never ask `owner` instead.
 */
export function namedIn(text, known, quoted = [], owner = 'Tade') {
  const out = { to: [], names: [], unread: [], trouble: '', stops: false }
  const stop = (why) => Object.assign(out, { trouble: why, stops: true })
  const begins = text.length - text.trimStart().length
  let first = ''
  // Where the pasted names it begins with end; null once anything else was read.
  let led = begins
  const over = []
  for (const { name, from, length } of mentionsIn(text)) {
    const pasted = quoted.includes(from)
    const leads = pasted && led !== null && /^[\s.,:;]*$/.test(text.slice(led, from))
    led = leads ? from + length : null
    const said = name.toLowerCase()
    const always = ORCH_NAMES.includes(said)
    const one = known?.who.find((each) => {
      const orchestrator = each.kind === 'orchestrator'
      // The channel's own before anybody who is called the same.
      if (always) return orchestrator
      const words = [each.says, each.id, each.id.replace(/^@/, '')]
      if (orchestrator) words.push(each.name.replace(/\s+/g, '-'))
      return words.some((word) => word.toLowerCase() === said)
    })
    if (pasted && !leads) {
      if (one && !one.why) over.push({ id: one.id, name })
    } else if (one === undefined) {
      // Not read yet, or a list cut short, which cannot say somebody is not on it.
      if (known === null || (known.left > 0 && !known.asked?.includes(said))) out.unread.push(name)
      // Pasted, it is words: never refused for a name in it.
      else if (pasted) led = null
      else {
        if (from === begins) first = name
        out.trouble ||= `@${name} is nobody here`
      }
    } else if (one.why && pasted) led = null
    else if (one.why) return stop(`${one.name} cannot be asked here: ${one.why}`)
    else if (!out.to.includes(one.id)) {
      out.to.push(one.id)
      out.names.push(one.name)
    }
  }
  if (out.to.length > ASKS_MOST)
    return stop(`One message asks at most ${ASKS_MOST}: this one names ${out.to.length}.`)
  if (first !== '' && out.to.length === 0 && out.unread.length === 0)
    return stop(`@${first} is nobody here to ask. Take the @ off to ask ${owner}.`)
  // Naming nobody, they ask the orchestrator, pasted name or not.
  const asked =
    out.to.length > 0
      ? out.to
      : known?.who.filter((one) => one.kind === 'orchestrator').map((one) => one.id)
  out.trouble ||= pastedSaid(over.filter((one) => !asked?.includes(one.id)).map((one) => one.name))
  return out
}

/** That pasted names are not asked, and how they would be (`pastedSaid`, core). */
function pastedSaid(all) {
  const names = [...new Set(all)]
  if (names.length === 0) return ''
  return names.length === 1
    ? `@${names[0]} was pasted, so it is not asked. Type its @ again to ask it.`
    : `@${names.join(', @')} were pasted, so they are not asked. Type an @ again to ask one.`
}

/**
 * Where the pasted `@`s are once the words moved from `before` to `after` in one edit, as the
 * terminal keeps them (`quotedAfter`, core): those of what was `pasted` now are more of them.
 */
export function quotedAfter(quoted, before, after, pasted) {
  if (before === after) return quoted
  const most = Math.min(before.length, after.length)
  let head = 0
  while (head < most && before[head] === after[head]) head++
  let tail = 0
  while (tail < most - head && before.at(-1 - tail) === after.at(-1 - tail)) tail++
  const grew = after.length - before.length
  const out = quoted.flatMap((at) =>
    at < head ? [at] : at >= before.length - tail ? [at + grew] : [],
  )
  if (pasted)
    for (let at = head; at < after.length - tail; at++) if (after[at] === '@') out.push(at)
  return out
}

/**
 * What waits for an answer in a thread, as rows at its foot: who is thinking, what is ahead of it,
 * or that nobody could answer and why — in the machine's own words (`askSays`, core). Of its own
 * agent an older one says nothing but that it thinks: then its state says more (`typingOf`).
 */
export function asksOf(view) {
  const thread = view?.thread
  const working = thread?.state === 'working'
  const own = (one) => one.to.startsWith('here/') || one.to === thread?.task
  return (view?.asks ?? [])
    .filter((one) => one.failed !== undefined || one.says || !(working && own(one)))
    .map((one) => ({
      line: one.line,
      to: one.to,
      own: own(one),
      failed: one.failed !== undefined,
      why: one.failed ?? '',
      said:
        one.says ??
        (one.failed !== undefined
          ? `${one.name} could not answer`
          : one.ahead > 0
            ? `${one.name} is on something else · ${one.ahead} ahead`
            : `${one.name} is thinking…`),
    }))
}

/** Whether an orchestrator is answering in a thread now: what Stop stops there. */
export const answeringIn = (view) =>
  (view?.asks ?? []).some(
    (one) => one.failed === undefined && !one.to.includes('/') && !(one.ahead > 0),
  )

/** How long a piece of work has worked: what is done of it, and the turn under way up to `now`. */
function workedSaid(worked, now) {
  if (!worked) return ''
  const turn = worked.since ? Math.max(0, now - Date.parse(worked.since)) : 0
  const span = spanSaid(worked.ms + turn)
  return span === '' ? '' : `${worked.atLeast ? '≥ ' : ''}${span}`
}

/**
 * Work made in a thread, as its one live message says it: the agent at it, what it is, what it does
 * now, for how long and its steps — changed in place. Every word of how it goes is the machine's
 * (`live`); one that does not say is drawn from the state its card always had.
 */
export function jobOf(job, now) {
  const { live } = job
  const { said, tone, group } = CALLED[live?.is ?? job.state] ?? CALLED.unknown
  const plain = said.replace(/^\W+ /, '')
  const { done, of, list = [] } = live?.steps ?? {}
  return {
    name: agentName(job.task),
    title: job.title || agentName(job.task),
    group,
    tone,
    said: live?.says ?? job.doing ?? plain.charAt(0).toUpperCase() + plain.slice(1),
    worked: workedSaid(live?.worked, now),
    steps: of > 0 ? `${done} of ${of} steps` : '',
    list,
    about: [job.task.slice(0, job.task.indexOf('/')), job.model].filter(Boolean).join(' · '),
  }
}

/** A thread's presses past Pin and Mute: channels Link… may add, its task to open, and Stop. */
export function pressesOf(thread, channels) {
  const filed = [thread?.home, ...(thread?.linkedInto ?? [])]
  return {
    link: thread ? (channels ?? []).filter((one) => !filed.includes(one.key)) : [],
    open: thread?.task ?? null,
    stop: thread?.agent?.state === 'running',
  }
}

/**
 * Who answers in a thread (null: a channel, or a draft in it) where there are several
 * orchestrators: whose it is, the words beside its mark, and what its box says where nobody does.
 */
export function answersIn(thread, channel, owners) {
  const owner = owners?.get(thread?.owner ?? channel?.owner)
  if (!owner) return null
  const where = thread?.home === null ? '' : ` › # ${channel?.name ?? ''}`
  const box = owner.gone ? 'Nobody answers here: say whose the channel is' : ''
  return { owner, said: `${owner.name}${where}`, box }
}

/** A channel's Automations: each by name, with its project. */
export const automationRows = (answer) =>
  (answer?.automations ?? []).map((one) => ({ key: one.id, name: one.name, project: one.project }))

/**
 * The Inbox row a card is, among the page's rows: the one whose item key it
 * names, or the agent whose approval it is — `approval:<task>:<id>`, as
 * `@tade/core`'s `waitingItems` keys one. Never another machine's.
 */
export const cardRow = (card, rows) =>
  rows.find(
    (row) =>
      row.kind !== 'there' &&
      (row.waiting?.key ?? `approval:${row.id}:${row.task?.approval?.id}`) === card.waiting,
  ) ?? null

/** Enter sends, as a conversation's box does; Shift+Enter is a new line. A list open over it goes first. */
export function enterSends(box, send, list = null) {
  box.addEventListener('keydown', (event) => {
    if (list?.key(event)) return
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      void send()
    }
  })
}

/**
 * The bell, in words for the head's line where it is not every reply (`ThreadSaid.notify`): never an
 * emoji, which a phone draws in colour beside the page's line icons.
 */
export const notifySaid = (thread) =>
  thread?.muted || thread?.notify === 'none'
    ? 'muted'
    : thread?.notify === 'asks'
      ? 'notifies when it asks'
      : ''

/** The typing row's words (§4.4): its agent's state word, as the agent rows say it, else thinking. */
export function typingOf(thread) {
  const word = (thread?.doing ?? '').trim()
  if (word === '' || word === 'Idle') return 'thinking…'
  // The whole word, its first letter lowered, and an ellipsis that says it is under way: nothing is cut.
  const lowered = word.charAt(0).toLowerCase() + word.slice(1)
  return `${lowered}…`
}

/** The *What it knows* sheet's lines (§9.2), out of a thread read's `knows`: each a heading or a row. */
export function knowsOf(knows) {
  if (!knows) return []
  const c = knows.conversation
  const n = c?.turns
  const out = [
    { head: 'Its conversation' },
    {
      row: !c
        ? 'No agent yet'
        : `${c.kept ? `Kept by ${c.harness}` : 'Not kept'} · ${n ?? '?'} turn${n === 1 ? '' : 's'}${c.told ? ' · started fresh' : ''}`,
    },
  ]
  const group = (head, rows) =>
    rows.length > 0 && out.push({ head }, ...rows.map((row) => ({ row })))
  group('Notes it is told', [
    ...knows.notes.map((one) => (one.from ? `(on ${one.from}) ${one.text}` : one.text)),
    ...(knows.notesLeft > 0 ? [`+ ${knows.notesLeft} more`] : []),
  ])
  group(
    'Its channel’s threads',
    knows.summaries.map((one) => `${one.title}: ${one.summary}`),
  )
  group('Its summary', knows.summary ? [knows.summary.says] : [])
  return out
}
