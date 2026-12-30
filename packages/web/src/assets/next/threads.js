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

/** What this device keeps of the Threads place: each channel's sort, the groups folded, the sidebar put away. */
const THREADS_KEY = 'tade.next.threads'

/** What was kept, or nothing where the browser keeps nothing. */
export function threadsKept() {
  try {
    const read = JSON.parse(globalThis.localStorage?.getItem(THREADS_KEY) ?? '{}')
    return {
      sort: read?.sort && typeof read.sort === 'object' ? read.sort : {},
      folded: Array.isArray(read?.folded)
        ? read.folded.filter((one) => typeof one === 'string')
        : [],
      side: read?.side === true,
      wide: read?.wide === true,
    }
  } catch {
    // Not JSON, or a private window: nothing kept.
    return { sort: {}, folded: [], side: false, wide: false }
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

/** The rail: Threads (unread, muted not counted), PINNED, then CHANNELS, `#general` first; a pin of a channel gone left out. */
export function railOf(places) {
  const channels = (places?.channels ?? []).map((one) => ({
    key: one.key,
    glyph: '#',
    name: one.name,
    n: one.muted ? 0 : one.unread,
    muted: one.muted,
    ...(one.owner ? { owner: one.owner } : {}),
  }))
  const byKey = new Map(channels.map((one) => [one.key, one]))
  const first = places?.default
  return {
    unread: channels.reduce((sum, one) => sum + one.n, 0),
    pinned: (places?.pinned ?? []).flatMap((one) =>
      one.kind === 'thread'
        ? [{ kind: 'thread', key: one.key, glyph: '★', name: one.title, n: 0 }]
        : byKey.has(one.key)
          ? [{ ...byKey.get(one.key), kind: 'place' }]
          : [],
    ),
    channels: [
      ...channels.filter((one) => one.key === first),
      ...channels.filter((one) => one.key !== first),
    ],
  }
}

/** A thread's mark: `?` asks you, `★` pinned, `✓` done, `◆` a finding, `○` a run, `·` else. */
export function markOf(thread, done = false) {
  if (thread.waiting > 0) return { glyph: '?', tone: 'need' }
  if (thread.pinned) return { glyph: '★', tone: 'work' }
  if (done) return { glyph: '✓', tone: 'done' }
  if (thread.kind === 'finding') return { glyph: '◆', tone: 'need' }
  if (thread.kind === 'run') return { glyph: '○', tone: 'idle' }
  return { glyph: '·', tone: 'idle' }
}

/** How long ago, in the fewest characters: `now`, `9m`, `3h`, `2d`. */
export function agoOf(at, now) {
  const ms = Date.parse(at ?? '')
  if (!(ms > 0)) return ''
  const minutes = Math.max(0, Math.floor((now - ms) / 60_000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}

const BY = { you: 'You', device: 'You', orchestrator: 'Tade', tade: 'Tade' }

/** An agent's name, out of its task: the part after the project. */
const agentName = (task) => task.slice(task.indexOf('/') + 1)

/**
 * Who said a line, as the conversation names them: the orchestrator that wrote it by its own
 * name, and an agent by its task where one is known — a topic's own by its id off the key.
 */
export function authorOf(line, thread, owners = null) {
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

/** How an agent called from a thread stands, as the agent rows say it (`THREAD_CALLED`). */
const CALLED = {
  working: { said: '◆ working', tone: 'work' },
  idle: { said: '◆ idle', tone: 'idle' },
  'needs-you': { said: '? asks you', tone: 'need' },
  failed: { said: '✗ failed', tone: 'bad' },
  done: { said: '✓ done', tone: 'done' },
  stopped: { said: '◇ stopped', tone: 'idle' },
  parked: { said: '◇ parked', tone: 'idle' },
  gone: { said: 'gone', tone: 'idle' },
  unknown: { said: 'cannot tell', tone: 'idle' },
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
      const state = CALLED[one.state] ?? CALLED.unknown
      return { task: one.task, name: agentName(one.task), kind, ...state }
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

/** How a channel's threads may be put in order, the first the default (design addendum). */
export const SORTS = [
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
 * How its agent stands, as a row says it: a mark, a word and its tone, and the agent rows' own
 * state mark (`group`, `MARK_GLYPHS`) — working is their turning spinner; null where it has none.
 */
export function agentSaid(thread) {
  if (thread.waiting > 0) return { mark: '◆', said: 'asks you', tone: 'need', group: 'need' }
  // `Idle` beside `working` is an older Tade's, which called every live agent that (`typingOf`).
  if (thread.state === 'working' && thread.doing !== 'Idle')
    return { mark: '◆', said: 'working', tone: 'work', group: 'work' }
  if (thread.agent?.state === 'running')
    return { mark: '◆', said: 'idle', tone: 'idle', group: 'idle' }
  if (thread.agent) return { mark: '◇', said: 'stopped', tone: 'idle', group: 'off' }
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
  if (agent)
    meta.push({
      said: agent.said,
      tone: agent.tone,
      group: agent.group,
      live: agent.said === 'working',
    })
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

/** A channel's group in the sidebar: its newest few, and how many more are on its page. */
export function groupOf(threads, most = 5) {
  const newest = sortedBy(
    threads.filter((one) => one.state !== 'archived'),
    'recent',
  )
  return { shown: newest.slice(0, most), more: Math.max(0, newest.length - most) }
}

/** How many threads Recent shows. */
const RECENT_MOST = 5

/**
 * The sidebar's sections, in order: Recent, Pinned, then each channel. On two columns a channel
 * is a group of its newest threads; on one screen (`one`), as Slack's, the channels are rows under
 * their own heading, each saying its newest thread and when, and opening its page. Where there are
 * several orchestrators (`owners`), each heads the channels that are its, one with none too.
 */
export function sectionsOf(rail, recentBody, listed, { one, now, most = 5, owners = null }) {
  const sections = []
  const recent = (recentBody?.threads ?? []).slice(0, RECENT_MOST).map((each) => each.thread)
  if (recent.length > 0)
    sections.push({ key: 'recent', name: 'Recent', threads: recent, fold: true })
  const pinned = rail.pinned.filter((each) => each.kind === 'thread')
  if (pinned.length > 0)
    sections.push({
      key: 'pinned',
      name: 'Pinned',
      fold: true,
      threads: pinned.map((each) => ({ key: each.key, title: each.name, pinned: true })),
    })
  if (one && rail.channels.length > 0)
    sections.push({ key: 'channels', name: 'Channels', threads: [], fold: false })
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
      sections.push({ key: `owner:${owner.id}`, name: owner.name, owner, threads: [], fold: false })
      continue
    }
    const body = listed(channel.key) ?? null
    const group = groupOf(body?.threads ?? [], most)
    const newest = group.shown[0]
    const facts = newest ? factsOf(newest, now) : null
    const under = facts ? `${facts.title} · ${facts.age}` : body !== null ? 'No threads yet' : ''
    sections.push({
      key: channel.key,
      name: `# ${channel.name}`,
      channel,
      fold: true,
      threads: one ? [] : group.shown,
      more: one ? 0 : group.more,
      under: one ? under : '',
    })
  }
  return sections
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

/** What a channel runs on, for its head: its model and the account it runs as, as the TUI's says it. */
export function channelModelOf(channel, places) {
  const model = channel?.model ?? places?.model ?? null
  if (model === null) return null
  const said = model.label || model.asked || 'Model'
  return model.account ? `${said} · ${model.account}` : said
}

/** The day a line was said on, as a conversation divides them: `Today`, `Yesterday`, `Fri 26 Dec`. */
export function dayOf(at, now) {
  const when = new Date(at)
  if (Number.isNaN(when.getTime())) return ''
  const days = Math.round(
    (new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5,
  )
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

/**
 * Whether a message is long enough to fold behind Show more: past this many characters or lines
 * it opens on its first screenful. Folded, never cut — every word is in the page.
 */
export const LONG_CHARS = 1_800
export const LONG_LINES = 24
export const isLong = (says) =>
  typeof says === 'string' && (says.length > LONG_CHARS || says.split('\n').length > LONG_LINES)

/** A thread of more messages than this opens with its middle folded: its first, then its newest few. */
export const FOLD_OVER = 12
export const FOLD_KEEPS = 5

/**
 * When the first message after the fold was said, or null where the thread is not long enough.
 * What is unread (`firstNew`, or -1) and a question still open (`asks`) are never folded away.
 */
export function foldBefore(messages, firstNew, asks) {
  if (messages.length <= FOLD_OVER) return null
  const open = messages.findIndex((one, n) => n > 0 && one.card !== undefined && asks(one.card))
  const ends = [messages.length - FOLD_KEEPS, firstNew, open].filter((one) => one >= 0)
  const to = Math.min(...ends)
  return to > 2 ? messages[to].at : null
}

/** A reply, indented: an answer to a question, or an agent's words in a thread not its task's. */
export const isReply = (line, thread) =>
  (line.kind === 'said' && line.asked !== undefined) ||
  (line.by === 'agent' && thread?.kind !== 'task')

/**
 * A thread's lines as messages: one author's within five minutes are one. A
 * question is a card drawn **once**: a second naming the same item is left out.
 */
export function messagesOf(view, owners = null, now = Date.now()) {
  const thread = view?.thread ?? null
  const out = []
  const carded = new Set()
  for (const line of view?.lines ?? []) {
    if (line.card !== undefined) {
      if (carded.has(line.card.waiting)) continue
      carded.add(line.card.waiting)
    }
    const author = authorOf(line, thread, owners)
    const reply = isReply(line, thread)
    const before = out.at(-1)
    // What went with it, where a line carries any: drawn as small pictures under its words.
    // A wait on CI says how long it was: `CI passed · waited 6m 40s` (`ThreadLine.waited`).
    const waited = spanSaid(line.waited)
    const says = waited === '' ? line.says : `${line.says} · waited ${waited}`
    const words = { kind: line.kind, says, files: line.files ?? [] }
    if (
      before?.author === author &&
      before.reply === reply &&
      !line.card &&
      !before.card &&
      Date.parse(line.at) - Date.parse(before.at) < 300_000
    )
      before.words.push(words)
    else
      out.push({
        key: `${line.seq}:${line.at}:${out.length}`,
        author,
        by: line.by === 'device' ? 'you' : line.by,
        ...(line.owner && owners?.has(line.owner) ? { owner: owners.get(line.owner) } : {}),
        agent: line.by === 'agent',
        at: line.at,
        clock: clockOf(line.at),
        exact: exactSaid(line.at, now),
        reply,
        words: [words],
        card: line.card,
      })
  }
  return out
}

/**
 * A thread's head, one quiet line under its title: how its agent stands (`state`, drawn with the
 * agent rows' own mark), then what it runs on, how many messages, where it lives, and its bell
 * where it is not the usual one.
 */
export function headOf(thread, channels, owners = null) {
  if (thread === null) return { state: null, where: '' }
  const name = (key) => `#${channels?.find((one) => one.key === key)?.name ?? key}`
  const agent = agentSaid(thread)
  const state = agent
    ? { said: agent.said, tone: agent.tone, group: agent.group }
    : thread.task
      ? { said: thread.state, tone: 'idle', group: thread.state === 'working' ? 'work' : 'idle' }
      : null
  const where = []
  if (thread.model?.label)
    where.push(thread.model.label + (thread.model.pending ? ' after this turn' : ''))
  // Who it runs as, as the TUI's head says it: inherited, it is the account Tade's own work runs as.
  if (thread.model?.account) where.push(thread.model.account)
  if (thread.messages > 0) where.push(`${thread.messages} msgs`)
  if (thread.project !== null) where.push(thread.project)
  // Where there are several orchestrators its channel is said beside whose it is (`answersIn`).
  if (thread.home !== null && !owners) where.push(`in ${name(thread.home)}`)
  for (const one of thread.linkedInto) where.push(`↗ ${name(one)}`)
  const bell = notifySaid(thread)
  if (bell !== '') where.push(bell)
  return { state, where: where.join(' · ') }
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
 * orchestrators: whose it is, the words beside its mark, and what its box says.
 */
export function answersIn(thread, channel, owners) {
  const owner = owners?.get(thread?.owner ?? channel?.owner)
  if (!owner) return null
  const where = thread?.home === null ? '' : ` › # ${channel?.name ?? ''}`
  const agent = thread?.task ? agentName(thread.task) : thread?.agent ? 'its agent' : null
  const box = owner.gone
    ? 'Nobody answers here: say whose the channel is'
    : `Message ${agent ?? owner.name}`
  // What can be asked for in it, said while the box is focused (`hintOf`), never in the box.
  const hint = owner.gone ? '' : agent ? `@tade asks ${owner.name} · / commands` : '/ commands'
  return { owner, said: `${owner.name}${where}`, box, hint }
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

/**
 * The typing row's words (§4.4): its agent's state word, as the agent rows say it, else thinking;
 * '' where nobody is in a turn. `Idle` is an agent between turns whatever the thread's state says:
 * a Tade from before 31 Dec called every live agent `working`, and this drew it thinking for hours.
 */
export function typingOf(thread) {
  if (thread?.state !== 'working') return ''
  const word = (thread.doing ?? '').trim()
  if (word === 'Idle') return ''
  if (word === '') return 'thinking…'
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
