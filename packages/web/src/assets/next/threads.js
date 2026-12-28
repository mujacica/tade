// The Threads place's words, pure (`test/desk-threads.test.ts`): out of
// `tade/1`'s answers as `GET /api/threads` hands them over. Read with its
// screen (`threads-screen.js`), never with the first visit.

/** Where the three reads are asked for: `of` names which, the rest is its own query. */
export function threadsPath(of, query = {}) {
  const asked = new URLSearchParams({ of })
  for (const [name, value] of Object.entries(query)) if (value) asked.set(name, value)
  return `/api/threads?${asked}`
}

/** A count, small: none at nought, and never past 99. */
export const smallCount = (n) => (n > 0 ? String(Math.min(n, 99)) : '')

/** The rail: Threads (unread, muted not counted), PINNED, then CHANNELS, `#general` first; a pin of a channel gone left out. */
export function railOf(places) {
  const channels = (places?.channels ?? []).map((one) => ({
    key: one.key,
    glyph: '#',
    name: one.name,
    n: one.muted ? 0 : one.unread,
    muted: one.muted,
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

/** Who said a line, as the conversation names them: an agent by its task where one is known. */
export function authorOf(line, thread) {
  if (line.by !== 'agent') return BY[line.by] ?? line.by
  const task = line.task ?? thread?.task ?? thread?.agent?.id
  return task ? agentName(task) : 'agent'
}

/** What kind of thread it is, in a word: the platform it was begun on (`via`) where it says one. */
const kindSaid = (thread) =>
  thread.chat
    ? 'chat'
    : thread.via
      ? thread.via
      : thread.kind === 'run'
        ? 'automation'
        : thread.agent
          ? 'thread agent'
          : thread.kind

/** How many replies and when the last came, as Slack says it under a message: `3 replies · last reply 5m`. */
export function repliesSaid(n, at, now) {
  if (!(n > 0)) return ''
  const age = agoOf(at, now)
  return `${n} repl${n === 1 ? 'y' : 'ies'}${age && ` · last reply ${age === 'now' ? 'now' : age}`}`
}

/**
 * One thread in a channel's stream, as Slack's: who began it, when, what, then
 * its replies. An older Tade says no first line: its title is the words.
 */
export function rowOf(thread, channel, now, done = false) {
  const first = thread.opening ?? thread.last
  const words = (thread.opening?.says ?? thread.title ?? '').replace(/\s+/g, ' ').trim()
  const where = [kindSaid(thread)]
  if (thread.project !== null) where.push(thread.project)
  if (thread.home !== channel) where.push('linked')
  if (thread.muted) where.push('quiet')
  const title = thread.title || thread.key
  const replies = thread.replies ?? (thread.opening ? 0 : thread.last ? 1 : 0)
  return {
    key: thread.key,
    mark: markOf(thread, done),
    by: first?.by === 'device' ? 'you' : (first?.by ?? 'tade'),
    author: first ? authorOf(first, thread) : 'Tade',
    at: first?.at ?? '',
    clock: first ? clockOf(first.at) : '',
    title,
    says: words || title,
    about: [...(words.startsWith(title) ? [] : [title]), ...where].join(' · '),
    replies: repliesSaid(replies, thread.last?.at, now),
    n: thread.muted ? '' : smallCount(thread.unread),
    loud: thread.unread > 0 && !thread.muted,
  }
}

/** The projects a channel's threads are in, for its filter: each once, in order. */
export const projectsIn = (threads) => [
  ...new Set(threads.map((one) => one.project).filter((one) => one !== null)),
]

/** A channel's stream, oldest first so the newest is by the box, of one project where one is chosen. */
export function rowsOf(threads, channel, project, now, done = () => false) {
  const at = (one) => Date.parse(one.opening?.at ?? one.last?.at ?? '') || 0
  return threads
    .filter((one) => project === '' || one.project === project)
    .sort((a, b) => at(a) - at(b))
    .map((one) => rowOf(one, channel, now, one.task !== null && done(one.task)))
}

/** The threads you are in, across channels: followed, unread or asking, each once, newest first. */
export function yoursOf(lists) {
  const seen = new Map()
  for (const one of lists.flat())
    if (one.followed || one.waiting > 0 || (one.unread > 0 && !one.muted)) seen.set(one.key, one)
  const at = (one) => Date.parse(one.last?.at ?? '') || 0
  return [...seen.values()].sort((a, b) => at(b) - at(a))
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

/** A reply, indented: an answer to a question, or an agent's words in a thread not its task's. */
export const isReply = (line, thread) =>
  (line.kind === 'said' && line.asked !== undefined) ||
  (line.by === 'agent' && thread?.kind !== 'task')

/**
 * A thread's lines as messages: one author's within five minutes are one. A
 * question is a card drawn **once**: a second naming the same item is left out.
 */
export function messagesOf(view) {
  const thread = view?.thread ?? null
  const out = []
  const carded = new Set()
  for (const line of view?.lines ?? []) {
    if (line.card !== undefined) {
      if (carded.has(line.card.waiting)) continue
      carded.add(line.card.waiting)
    }
    const author = authorOf(line, thread)
    const reply = isReply(line, thread)
    const before = out.at(-1)
    const words = { kind: line.kind, says: line.says }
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
        agent: line.by === 'agent',
        at: line.at,
        clock: clockOf(line.at),
        reply,
        words: [words],
        card: line.card,
      })
  }
  return out
}

/** A thread's head: chips — its kind, project and how it stands — then where it lives. */
export function headOf(thread, channels) {
  if (thread === null) return { chips: [], where: '' }
  const name = (key) => `#${channels?.find((one) => one.key === key)?.name ?? key}`
  const chips = [{ said: kindSaid(thread), tone: '' }]
  if (thread.project !== null) chips.push({ said: thread.project, tone: '' })
  const stands = thread.agent
    ? thread.agent.state
    : thread.waiting > 0
      ? 'asks you'
      : thread.state === 'working'
        ? 'working'
        : ''
  const tone = { 'asks you': 'need', running: 'work', working: 'work' }[stands] ?? 'idle'
  if (stands !== '') chips.push({ said: stands, tone })
  const where = []
  if (thread.home !== null) where.push(`in ${name(thread.home)}`)
  for (const one of thread.linkedInto) where.push(`linked into ${name(one)}`)
  return { chips, where: where.join(' · ') }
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
