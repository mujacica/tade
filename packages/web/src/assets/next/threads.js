// The Threads place as the Desk says it (Amir, 28 Dec: "Channels only, one
// default #general"): the rail — THREADS, PINNED, CHANNELS — a channel's threads
// as two-line rows, and one thread's whole conversation. Pure: words in, words
// out, nothing on the page and no clock (`test/desk-threads.test.ts`). Read with
// its screen (`threads-screen.js`), never with the first visit.
//
// What it reads is `tade/1`'s own answers (`@tade/protocol`'s `threads.ts`), as
// `GET /api/threads` hands them over: the window's Threads fold, cleaned there.

/** Where the three reads are asked for: `of` names which, the rest is its own query. */
export function threadsPath(of, query = {}) {
  const asked = new URLSearchParams({ of })
  for (const [name, value] of Object.entries(query)) if (value) asked.set(name, value)
  return `/api/threads?${asked}`
}

/** A count, small: none at nought, and never past 99. */
export const smallCount = (n) => (n > 0 ? String(Math.min(n, 99)) : '')

/**
 * The rail, top to bottom: THREADS (every channel's unread threads, muted ones
 * not counted), PINNED (threads and channels pinned), then CHANNELS —
 * `#general` first, then the channels made. A pin of a channel gone is left out.
 */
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

/**
 * A thread's mark, as the mockup draws it: `?` it asks you, `★` pinned, `✓`
 * its work is done (`done`, its task's row says), `◆` a finding, `○` an
 * automation's run, `·` anything else.
 */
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

/** What kind of thread it is, in a word: the platform it was begun on (`via`, `slack`) where it says one, as the window's row does. */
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

/**
 * One thread as a two-line row, as prominent as an agent's line: its mark,
 * title and age; then its kind, where it lives — its project, and `linked`
 * where its home is not the channel it is drawn in — and who spoke last.
 */
export function rowOf(thread, channel, now, done = false) {
  const where = [kindSaid(thread)]
  if (thread.project !== null) where.push(thread.project)
  if (thread.home !== channel) where.push('linked')
  if (thread.muted) where.push('quiet')
  const last = thread.last?.says.replace(/\s+/g, ' ').trim()
  return {
    key: thread.key,
    mark: markOf(thread, done),
    title: thread.title || thread.key,
    age: agoOf(thread.last?.at, now),
    n: thread.muted ? '' : smallCount(thread.unread),
    // Who spoke last and what, as Slack's list says it; where it lives beside the title.
    said: last ? `${authorOf(thread.last, thread)}: ${last}` : '',
    where: where.join(' · '),
    loud: thread.unread > 0 && !thread.muted,
  }
}

/** The projects a channel's threads are in, for its filter: each once, in order. */
export const projectsIn = (threads) => [
  ...new Set(threads.map((one) => one.project).filter((one) => one !== null)),
]

/**
 * A channel's threads, as its list draws them, newest activity first, as
 * Slack's: of one project where one is chosen. `done` says of a task whether its work is done (its row's group).
 */
export function rowsOf(threads, channel, project, now, done = () => false) {
  const at = (one) => Date.parse(one.last?.at ?? '') || 0
  return threads
    .filter((one) => project === '' || one.project === project)
    .sort((a, b) => at(b) - at(a))
    .map((one) => rowOf(one, channel, now, one.task !== null && done(one.task)))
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
 * A line indented as a reply: an answer to a question, and an agent's words in
 * a thread that is not its task's — they answer the thread rather than start it.
 */
export const isReply = (line, thread) =>
  (line.kind === 'said' && line.asked !== undefined) ||
  (line.by === 'agent' && thread?.kind !== 'task')

/**
 * A thread's lines as a conversation draws them: who and when, then the words;
 * lines by the same author within five minutes are one message. A question
 * still open is a card, drawn **once**: a second naming the same Inbox item is
 * left out, never a second count.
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

/**
 * A thread's head, as the mockups draw it: chips beside its title — its kind,
 * its project, and how it stands, in its tone — then where it lives, under them.
 */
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

/**
 * A thread's presses past Pin and Mute, as the mockups draw them: the channels
 * Link… may file it into — every one it is not in yet — its task's agent to
 * open, and whether its topic's own agent is running, for Stop.
 */
export function pressesOf(thread, channels) {
  const filed = [thread?.home, ...(thread?.linkedInto ?? [])]
  return {
    link: thread ? (channels ?? []).filter((one) => !filed.includes(one.key)) : [],
    open: thread?.task ?? null,
    stop: thread?.agent?.state === 'running',
  }
}

/** A channel's Automations as its tab lists them: each by name, with the project it works in. */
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
