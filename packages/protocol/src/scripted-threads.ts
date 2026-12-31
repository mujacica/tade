import type { AttachmentFile } from './attachments.ts'
import type { Outcome } from './frames.ts'
import type { ReadAsk, Readed } from './place.ts'
import {
  ARCHIVED_PAGE,
  ASKED_MOST,
  CHANNEL_ANSWERS,
  CHANNEL_CHANGES,
  CHANNEL_PAGE,
  type ChannelSaid,
  type MentionSaid,
  type MentionsSaid,
  type ModelChoiceSaid,
  type PlaceSaid,
  type PlacesSaid,
  RECENT_MOST,
  type RecentThreadsSaid,
  THREAD_AGENT_CHANGES,
  type THREAD_BYS,
  THREAD_CHANGES,
  THREAD_HITS_MOST,
  THREAD_KINDS,
  THREAD_NOTIFY,
  type ThreadHitSaid,
  type ThreadKnowsSaid,
  type ThreadModelSaid,
  type ThreadSaid,
  type ThreadSearchSaid,
  type ThreadsSaid,
  type ThreadViewSaid,
  threadsAsked,
} from './threads.ts'

// The threads a scripted backend holds (`scripted.ts`), in memory: channels
// with `#general` first, topics started in them, a thread's lines, and a
// topic's own agent — answering the `places`, `threads` and `thread` reads and
// the `thread`, `channel` and `threadagent` verbs as a real machine does, so
// the protocol's suite runs against it and Tade Mobile's fixtures read it.
//
// **Channels only**: there are no sections, and a thread is in a channel only
// where it was started or filed there. Every verb names what it expects in
// `was` and is refused as moved where that is not what holds now.

interface Channel {
  key: string
  name: string
  archived: boolean
  muted: boolean
  pinned: boolean
  /** Its default model (`channels.<id>.model`), '' as every thread. */
  model: string
  /** Who answers a new thread in it, '' as every thread. */
  answers: '' | (typeof CHANNEL_ANSWERS)[number]
}

/** What a model chip may offer in a scripted Tade: the three sizes. */
export const SCRIPTED_MODELS: readonly ModelChoiceSaid[] = [
  { value: 'small', label: 'Small · Mistral 5 flash', size: 'small', thinking: [] },
  { value: 'medium', label: 'Medium · Opus 5.5', size: 'medium', thinking: ['low', 'high'] },
  { value: 'large', label: 'Large · Opus 5.5', size: 'large', thinking: ['low', 'high', 'max'] },
]

/** What a size or a model id is called on a chip, here. */
const LABELS: Readonly<Record<string, string>> = {
  small: 'Mistral 5 flash',
  medium: 'Opus 5.5',
  large: 'Opus 5.5',
}

interface HeldThread {
  key: string
  home: string
  linked: string[]
  title: string
  task: string | null
  pinned: boolean
  followed: boolean
  muted: boolean
  archived: boolean
  agent: {
    id: string
    running: boolean
    since: string
    busy: boolean
    /** Turns since its conversation began; `told` where it began told the thread (started fresh). */
    turns: number
    told: boolean
  } | null
  /** When it tells the person a reply came, as told: '' as its channel. */
  notify: '' | (typeof THREAD_NOTIFY)[number]
  lines: {
    seq: number
    at: string
    by: (typeof THREAD_BYS)[number]
    kind: 'said' | 'notice' | 'card'
    says: string
    card?: { waiting: string; rev: string }
    files?: AttachmentFile[]
    waited?: number
    from?: string
    to?: string[]
    answers?: number
    job?: string
  }[]
  seen: number
  created: string
  /** Its own model, '' as its channel; and one told while its agent's turn ran. */
  model: string
  pending: boolean
  autoArchived: boolean
  /** Its summary, where one was written beside its words. */
  summary?: string
  /** Who answers in it, and what was asked in it and is not answered yet. */
  with: string
  asks: { line: number; to: string; at: string; failed?: string }[]
  /** Unfollowed by hand: writing in it follows it no more. */
  unfollowed: boolean
  /** When the person last wrote in it or opened it, and which. */
  active: { at: string; how: 'wrote' | 'opened' } | null
}

const rev = (parts: readonly unknown[]): string => parts.join('|').slice(0, 64)

/** A title from the first words, cut at a word to 40 characters (design §3.3). */
const firstWords = (text: string): string => {
  const words = text.replace(/\s+/g, ' ').trim()
  if (words.length <= 40) return words
  const cut = words.slice(0, 39)
  const at = cut.lastIndexOf(' ')
  return `${(at > 15 ? cut.slice(0, at) : cut).trimEnd()}…`
}

/** Tade's own orchestrator, and one that answers only in its own channels. */
const TADE = '@tade'
const ELSEWHERE = 'northwind'
/** The agent a scripted Tade has at work, to be mentioned. */
export const SCRIPTED_AGENT = 'tade/ci-cache'

const nameOf = (id: string): string =>
  id === TADE
    ? 'Tade'
    : id === ELSEWHERE
      ? 'Northwind'
      : id.startsWith('here/')
        ? 'Agent'
        : id.slice(id.indexOf('/') + 1)

const whoOf = (by: (typeof THREAD_BYS)[number]): string =>
  by === 'you' ? 'You' : by === 'agent' ? 'Agent' : by === 'orchestrator' ? 'Tade' : 'Tade'

export class ScriptedThreads {
  private readonly channels: Channel[] = [
    {
      key: 'channel:general',
      name: 'general',
      archived: false,
      muted: false,
      pinned: false,
      model: '',
      answers: '',
    },
  ]
  private readonly threads = new Map<string, HeldThread>()
  private seq = 0
  /** Every question from now on fails, until it is asked again: what `retry` is for. */
  failing = false
  private minted = 0

  /** A channel a test made, as `place_made` would: its key. */
  channel(name: string): string {
    const key = `channel:${name}`
    if (!this.channels.some((one) => one.key === key))
      this.channels.push({
        key,
        name,
        archived: false,
        muted: false,
        pinned: false,
        model: '',
        answers: '',
      })
    return key
  }

  /**
   * A thread going quiet past its channel's days, as a sweep finds it: archived
   * by Tade (`autoArchived`), never one pinned or one with a card waiting.
   */
  sweep(key: string): boolean {
    const one = this.threads.get(key)
    if (!one || one.archived || one.pinned || one.lines.some((line) => line.card)) return false
    one.archived = true
    one.autoArchived = true
    return true
  }

  /** A thread's agent in the middle of a turn, or done with it: a model told meanwhile waits for its end. */
  busy(key: string, busy: boolean): void {
    const one = this.threads.get(key)
    if (!one?.agent) return
    // A turn ended is one more its conversation remembers.
    if (one.agent.busy && !busy) one.agent.turns += 1
    one.agent.busy = busy
    if (!busy) one.pending = false
  }

  /** A test's thread, filed into a channel: with a card waiting on the person, where `card` names one. */
  file(
    key: string,
    over: {
      home?: string
      title?: string
      task?: string | null
      lines?: readonly string[]
      card?: { says: string; waiting: string; rev: string }
      agent?: { id: string; running: boolean }
      /** Its lines' pictures, by line: the files the first line went with. */
      files?: AttachmentFile[]
    } = {},
  ): void {
    const lines: HeldThread['lines'] = (over.lines ?? []).map((says) => ({
      seq: ++this.seq,
      at: new Date().toISOString(),
      by: 'tade',
      kind: 'said',
      says,
    }))
    if (over.card)
      lines.push({
        seq: ++this.seq,
        at: new Date().toISOString(),
        by: 'agent',
        kind: 'card',
        says: over.card.says,
        card: { waiting: over.card.waiting, rev: over.card.rev },
      })
    this.threads.set(key, {
      key,
      home: over.home ?? 'channel:general',
      linked: [],
      title: over.title ?? key,
      task: over.task ?? null,
      pinned: false,
      followed: false,
      muted: false,
      archived: false,
      agent: over.agent
        ? { ...over.agent, since: new Date().toISOString(), busy: false, turns: 0, told: false }
        : null,
      notify: '',
      lines: lines.map((line, i) =>
        i === 0 && over.files ? { ...line, files: over.files } : line,
      ),
      seen: 0,
      created: new Date().toISOString(),
      model: '',
      pending: false,
      autoArchived: false,
      with: 'orchestrator',
      asks: [],
      unfollowed: false,
      active: null,
    })
  }

  /** Work made in a thread while it was answered: a line that is its card. */
  made(key: string, task: string): void {
    this.threads.get(key)?.lines.push({
      seq: ++this.seq,
      at: new Date().toISOString(),
      by: 'tade',
      kind: 'notice',
      says: `${task} was made here`,
      job: task,
    })
  }

  /** Where an Inbox item's card is, filed: what a glance's or an Inbox row's `thread` says. */
  cardOf(waiting: string): { thread: string; places: string[] } | null {
    for (const one of this.threads.values()) {
      if (one.lines.some((line) => line.card?.waiting === waiting))
        return { thread: one.key, places: [one.home, ...one.linked] }
    }
    return null
  }

  /** A line said into a thread's conversation (`say`), as the person: a new line brings an archived one back. */
  said(
    key: string,
    text: string,
    files?: AttachmentFile[],
    /** Whom it asks, as a picker chose them; read from the words where left out. */
    picked?: readonly string[],
  ): boolean {
    const one = this.threads.get(key)
    if (!one) return false
    const to = this.asked(one, text, picked)
    if (typeof to === 'string') return false
    const at = new Date().toISOString()
    one.lines.push({
      seq: ++this.seq,
      at,
      by: 'you',
      kind: 'said',
      says: text,
      ...(files && files.length > 0 ? { files } : {}),
      to,
    })
    this.ask(one, to)
    if (!one.unfollowed) one.followed = true
    one.active = { at, how: 'wrote' }
    if (one.archived && one.autoArchived) {
      one.archived = false
      one.autoArchived = false
    }
    return true
  }

  /** Whom words in a thread ask, or why they cannot be: whoever they mention, else who answers there. */
  asked(
    one: Pick<HeldThread, 'key' | 'with'>,
    text: string,
    picked?: readonly string[],
  ): string[] | string {
    const known = this.known(one.key)
    const named = [...(picked ?? [])]
    for (const [, name] of text.matchAll(/(?<![\w@.])@([\w./-]+)/g)) {
      const found = known.find((each) => each.says === name || each.id === name)
      if (found && !named.includes(found.id)) named.push(found.id)
    }
    for (const id of named) {
      const found = known.find((each) => each.id === id)
      if (!found) return `There is no ${id} here to ask.`
      if (found.why !== null) return `${found.name} cannot be asked here: ${found.why}`
    }
    if (named.length > ASKED_MOST) return `One message asks at most ${ASKED_MOST}.`
    if (named.length > 0) return named
    if (one.with === 'nobody') return []
    if (one.with === 'orchestrator') return [TADE]
    return [one.with === 'agent' ? `here/${one.key.slice('topic:'.length)}` : one.with]
  }

  /** Why words in a thread cannot be said, or null where they can. */
  refused(key: string, text: string, picked?: readonly string[]): string | null {
    const one = this.threads.get(key)
    const to = one ? this.asked(one, text, picked) : []
    return typeof to === 'string' ? to : null
  }

  /** Whoever the newest line asks answers it at once, in the thread — or fails to, where `failing`. */
  private ask(one: HeldThread, to: readonly string[]): void {
    const line = one.lines.at(-1)?.seq ?? 0
    for (const id of to) {
      // A thread's own agent thinks until a test says its turn is over (`busy`).
      if (id.startsWith('here/')) continue
      this.answer(one, line, id)
    }
  }

  private answer(one: HeldThread, line: number, id: string): void {
    const at = new Date().toISOString()
    one.asks = one.asks.filter((ask) => ask.line !== line || ask.to !== id)
    if (this.failing) {
      const failed = `${nameOf(id)} could not answer: its model could not be reached`
      one.asks.push({ line, to: id, at, failed })
      one.lines.push({ seq: ++this.seq, at, by: 'tade', kind: 'notice', says: failed })
      return
    }
    const asking = one.lines.find((each) => each.seq === line)
    one.lines.push({
      seq: ++this.seq,
      at,
      by: id.includes('/') ? 'agent' : 'orchestrator',
      kind: 'said',
      says: `heard: ${asking?.says ?? ''}`,
      from: id,
      answers: line,
    })
  }

  /** Who may be mentioned here, or why not. */
  private known(thread: string | null): MentionSaid[] {
    const one = thread === null ? undefined : this.threads.get(thread)
    const inThread = (id: string) => one?.lines.some((line) => line.from === id) === true
    const orchestrator = (id: string, says: string, why: string | null): MentionSaid => ({
      id,
      kind: 'orchestrator',
      name: nameOf(id),
      says,
      project: null,
      state: null,
      inThread: inThread(id),
      why,
    })
    return [
      orchestrator(TADE, 'tade', null),
      orchestrator(ELSEWHERE, ELSEWHERE, 'answers only in its own channels'),
      {
        id: SCRIPTED_AGENT,
        kind: 'agent',
        name: nameOf(SCRIPTED_AGENT),
        says: nameOf(SCRIPTED_AGENT),
        project: 'tade',
        state: 'working',
        inThread: inThread(SCRIPTED_AGENT),
        why: null,
      },
    ]
  }

  private withOf(one: Pick<HeldThread, 'with'>): NonNullable<ThreadSaid['with']> {
    const name =
      one.with === 'orchestrator'
        ? 'Tade'
        : one.with === 'agent'
          ? 'Agent'
          : one.with === 'nobody'
            ? 'Nobody'
            : nameOf(one.with)
    return { who: one.with, name }
  }

  /** A channel's messages: each thread's first line, in the order said, paged back. */
  private channelSaid(key: string, before: string | null): ChannelSaid {
    const known = this.channels.some((one) => one.key === key)
    const at = (one: HeldThread) =>
      `${String(Date.parse(one.lines[0]?.at ?? '')).padStart(15, '0')}~${String(one.lines[0]?.seq ?? 0).padStart(12, '0')}`
    const all = this.inChannel(key)
      .filter((one) => one.lines.length > 0)
      .map((one) => ({ one, at: at(one) }))
      .filter((each) => before === null || each.at < before)
      .sort((a, b) => (a.at < b.at ? -1 : 1))
    const page = all.slice(-CHANNEL_PAGE)
    return {
      channel: key,
      roots: page.map(({ one }) => {
        const root = one.lines[0] as HeldThread['lines'][number]
        const under = one.lines.slice(1)
        const said = under.filter((line) => line.kind === 'said')
        const asks = one.asks.at(-1)
        const faces = [...new Set(said.flatMap((line) => (line.from ? [line.from] : [])))].slice(-3)
        return {
          thread: one.key,
          title: one.title,
          by: root.by,
          who: whoOf(root.by),
          at: root.at,
          says: root.says.slice(0, 2_000),
          ...(root.files ? { files: root.files } : {}),
          with: this.withOf(one),
          faces: faces.map((id) => ({ id, name: nameOf(id) })),
          replies: said.length,
          replied: said.at(-1)?.at ?? null,
          state: one.lines.some((line) => line.card)
            ? { is: 'asks' as const, who: null }
            : asks
              ? {
                  is: asks.failed ? ('failed' as const) : ('thinking' as const),
                  who: nameOf(asks.to),
                }
              : null,
          unread: one.seen < one.lines.length,
          followed: one.followed,
          muted: one.muted,
          pinned: one.pinned,
          rev: this.threadSaid(one).rev,
        }
      }),
      left: all.length - page.length,
      before: all.length > page.length ? (page[0]?.at ?? null) : null,
      why: known ? null : 'there is no such channel here',
    }
  }

  /** Tade's notice that its agent's wait on CI settled, `ms` after it began (#109). */
  settled(key: string, ms: number): boolean {
    const one = this.threads.get(key)
    if (!one) return false
    one.lines.push({
      seq: ++this.seq,
      at: new Date().toISOString(),
      by: 'tade',
      kind: 'notice',
      says: 'CI passed',
      waited: ms,
    })
    return true
  }

  read(ask: ReadAsk): Readed {
    const asked = threadsAsked(ask)
    if (asked === null) return { body: null, refused: 'that read was not one this machine answers' }
    if (asked.name === 'places') {
      const live = this.channels.filter((one) => !one.archived)
      const said: PlacesSaid = {
        default: 'channel:general',
        pinned: [
          ...this.channels
            .filter((one) => one.pinned)
            .map((one) => ({ kind: 'place' as const, key: one.key })),
          ...[...this.threads.values()]
            .filter((one) => one.pinned && !one.archived)
            .map((one) => ({ kind: 'thread' as const, key: one.key, title: one.title })),
        ],
        channels: live.map((one) => this.placeSaid(one)),
        archived: this.channels.filter((one) => one.archived).map((one) => this.placeSaid(one)),
        left: 0,
        why: null,
        models: [...SCRIPTED_MODELS],
        accounts: ['personal'],
        model: this.modelSaid('', 'default', false),
      }
      return { body: JSON.stringify(said), refused: null }
    }
    if (asked.name === 'threads') {
      const channel = this.channels.find((one) => one.key === asked.channel)
      const words = asked.q.toLowerCase().split(/\s+/).filter(Boolean)
      const inIt = channel ? this.inChannel(channel.key) : []
      const found = inIt.filter((one) =>
        words.every((word) => one.title.toLowerCase().includes(word)),
      )
      const said: ThreadsSaid = {
        channel: asked.channel,
        threads: found.map((one) => this.threadSaid(one)),
        left: inIt.length - found.length,
        automations: [],
        why: channel ? null : 'there is no such channel here',
        archived: channel
          ? [...this.threads.values()]
              .filter(
                (one) =>
                  one.archived && (one.home === channel.key || one.linked.includes(channel.key)),
              )
              .slice(0, ARCHIVED_PAGE)
              .map((one) => this.threadSaid(one))
          : [],
        archivedLeft: 0,
      }
      return { body: JSON.stringify(said), refused: null }
    }
    if (asked.name === 'channel')
      return { body: JSON.stringify(this.channelSaid(asked.channel, asked.before)), refused: null }
    if (asked.name === 'mentions') {
      const q = asked.q.toLowerCase()
      const said: MentionsSaid = {
        who: this.known(asked.thread)
          .filter((one) => `${one.says} ${one.name}`.toLowerCase().includes(q))
          .sort((a, b) => Number(b.inThread) - Number(a.inThread)),
        left: 0,
        why: null,
      }
      return { body: JSON.stringify(said), refused: null }
    }
    if (asked.name === 'thread search') return this.search(asked.q, asked.channel)
    if (asked.name === 'recent threads') {
      const said: RecentThreadsSaid = {
        threads: [...this.threads.values()]
          .filter((one) => one.active !== null)
          .sort((a, b) => (b.active?.at ?? '').localeCompare(a.active?.at ?? ''))
          .slice(0, RECENT_MOST)
          .map((one) => ({
            thread: this.threadSaid(one),
            at: one.active?.at ?? one.created,
            how: one.active?.how ?? 'opened',
          })),
        why: null,
      }
      return { body: JSON.stringify(said), refused: null }
    }
    const one = this.threads.get(asked.thread)
    if (one)
      one.active =
        one.active?.how === 'wrote' ? one.active : { at: new Date().toISOString(), how: 'opened' }
    const said: ThreadViewSaid = one
      ? {
          thread: this.threadSaid(one),
          lines: one.lines.map((line) => ({
            ...line,
            who: line.from ? nameOf(line.from) : whoOf(line.by),
          })),
          asks: one.asks.map((ask) => ({ ...ask, name: nameOf(ask.to) })),
          jobs: one.lines.flatMap((line) =>
            line.job
              ? [
                  {
                    task: line.job,
                    title: nameOf(line.job),
                    state: 'working' as const,
                    doing: 'Running the tests',
                    model: 'Opus 5.5',
                    at: line.at,
                  },
                ]
              : [],
          ),
          left: 0,
          agentWords: one.agent ? 'read' : 'none',
          why: null,
          ...(one.key.startsWith('topic:') ? { knows: this.knowsOf(one) } : {}),
        }
      : { thread: null, lines: [], left: 0, agentWords: 'none', why: 'there is no such thread' }
    return { body: JSON.stringify(said), refused: null }
  }

  /** One of the three verbs, or null where the name is none of theirs. */
  act(verb: string, body: unknown): Outcome | 'malformed' | null {
    const call = (body ?? {}) as Record<string, unknown>
    const str = (name: string) => (typeof call[name] === 'string' ? (call[name] as string) : '')
    if (call.machine !== 'here' || typeof call.key !== 'string' || typeof call.was !== 'string')
      return verb === 'thread' ||
        verb === 'channel' ||
        verb === 'threadagent' ||
        verb === 'channelmodel' ||
        verb === 'channelanswers'
        ? 'malformed'
        : null
    const was = str('was')
    const change = str('change')
    if (verb === 'channelmodel') {
      const one = this.channels.find((each) => each.key === str('channel'))
      if (!one) return { did: false, rev: 'gone', said: 'there is no such channel' }
      const now = this.placeSaid(one).rev
      if (was !== now)
        return { did: false, rev: now, said: 'that channel changed since your screen showed it' }
      if (one.model === str('model')) return { did: false, rev: now, said: 'as it was' }
      one.model = str('model')
      return {
        did: true,
        rev: this.placeSaid(one).rev,
        said: `new threads in #${one.name} run on ${LABELS[one.model || 'medium'] ?? one.model}`,
      }
    }
    if (verb === 'channelanswers') {
      const one = this.channels.find((each) => each.key === str('channel'))
      if (!one) return { did: false, rev: 'gone', said: 'there is no such channel' }
      const now = this.placeSaid(one).rev
      if (was !== now)
        return { did: false, rev: now, said: 'that channel changed since your screen showed it' }
      const answers = ['', ...CHANNEL_ANSWERS].find((each) => each === call.answers)
      if (answers === undefined) return 'malformed'
      one.answers = answers as Channel['answers']
      return { did: true, rev: this.placeSaid(one).rev, said: `set who answers in #${one.name}` }
    }
    if (verb === 'channel') {
      if (!(CHANNEL_CHANGES as readonly string[]).includes(change)) return 'malformed'
      if (change === 'make') {
        const name = str('name').trim().replace(/^#+/, '')
        const id = name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
        if (id === '') return 'malformed'
        if (this.channels.some((one) => one.key === `channel:${id}`))
          return { did: false, rev: `channel:${id}`, said: 'it is there already' }
        this.channels.push({
          key: `channel:${id}`,
          name,
          archived: false,
          muted: false,
          pinned: false,
          model: '',
          answers: '',
        })
        return { did: true, rev: `channel:${id}`, said: `made #${name}` }
      }
      const one = this.channels.find((each) => each.key === str('channel'))
      if (!one) return { did: false, rev: 'gone', said: 'there is no such channel' }
      const now = this.placeSaid(one).rev
      if (was !== now)
        return { did: false, rev: now, said: 'that channel changed since your screen showed it' }
      if (change === 'archive' && one.key === 'channel:general')
        return { did: false, rev: now, said: '#general is renamed, never archived' }
      if (change === 'rename') one.name = str('name').trim().replace(/^#+/, '')
      if (change === 'archive' || change === 'restore') one.archived = change === 'archive'
      if (change === 'pin' || change === 'unpin') one.pinned = change === 'pin'
      if (change === 'mute' || change === 'unmute') one.muted = change === 'mute'
      return { did: true, rev: this.placeSaid(one).rev, said: `${change}d` }
    }
    if (verb === 'thread') {
      if (!(THREAD_CHANGES as readonly string[]).includes(change)) return 'malformed'
      // `notify` goes with the `notify` change and no other (`ThreadActBody`).
      if ((change === 'notify') !== (call.notify !== undefined)) return 'malformed'
      if ((change === 'with') !== (call.with !== undefined) && change !== 'start')
        return 'malformed'
      if (change === 'start') {
        const channel = this.channels.find((one) => one.key === str('channel') && !one.archived)
        const text = str('text').trim()
        // Its title: the one given, else its first words (design §3.3), cut at a word to 40.
        const title = str('title').trim() || firstWords(text)
        if (!channel || title === '') return 'malformed'
        const key = `topic:s${(++this.minted).toString(16).padStart(7, '0')}`
        const picked = Array.isArray(call.to) ? (call.to as string[]) : undefined
        const usual = str('with') || channel.answers || 'orchestrator'
        const to = this.asked({ key, with: usual }, text, picked)
        if (typeof to === 'string') return { did: false, rev: '-', said: to }
        this.file(key, { home: channel.key, title })
        const held = this.threads.get(key)
        const mentions = this.asked({ key, with: 'nobody' }, text, picked)[0]
        if (held) {
          held.model = str('model')
          held.with = mentions === undefined ? usual : mentions === TADE ? 'orchestrator' : mentions
        }
        const files = Array.isArray(call.files)
          ? (call.files as unknown[])
              .filter((id): id is string => typeof id === 'string')
              .map((id) => ({ id, name: `${id.slice(0, 6)}.png`, picture: true }))
          : undefined
        // Its own agent, told the words, where it is who they ask — unless it says nobody is.
        const own = `here/${key.slice('topic:'.length)}`
        if (held && call.agent !== false && (to.includes(own) || str('model') !== ''))
          held.agent = {
            id: own,
            running: true,
            since: new Date().toISOString(),
            busy: true,
            turns: 0,
            told: false,
          }
        if (held && call.agent === false) held.with = 'nobody'
        if (text !== '') this.said(key, text, files, picked)
        return {
          did: true,
          rev: key,
          said: `started in #${channel.name}`,
        }
      }
      const one = this.threads.get(str('thread'))
      if (!one) return { did: false, rev: 'gone', said: 'there is no such thread' }
      const now = this.threadSaid(one).rev
      if (was !== now)
        return { did: false, rev: now, said: 'that thread changed since your screen showed it' }
      const flag = (name: 'pinned' | 'followed' | 'muted' | 'archived', on: boolean) => {
        if (one[name] === on) return false
        one[name] = on
        return true
      }
      let did = true
      if (change === 'model') {
        did = one.model !== str('model')
        one.model = str('model')
        // A running agent in its turn switches once the turn ends.
        if (did && one.agent?.running && one.agent.busy) one.pending = true
      } else if (change === 'rename') one.title = str('title').trim()
      else if (change === 'move') {
        if (!one.key.startsWith('topic:')) return 'malformed'
        one.home = str('channel')
      } else if (change === 'link') {
        did = !one.linked.includes(str('channel'))
        if (did) one.linked.push(str('channel'))
      } else if (change === 'unlink') {
        did = one.linked.includes(str('channel'))
        one.linked = one.linked.filter((each) => each !== str('channel'))
      } else if (change === 'pin' || change === 'unpin') did = flag('pinned', change === 'pin')
      else if (change === 'follow' || change === 'unfollow') {
        did = flag('followed', change === 'follow')
        one.unfollowed = change === 'unfollow'
      } else if (change === 'with') {
        did = one.with !== str('with')
        one.with = str('with')
      } else if (change === 'retry') {
        const failed = one.asks.filter(
          (ask) => ask.failed && (call.answers === undefined || ask.line === call.answers),
        )
        if (failed.length === 0)
          return { did: false, rev: now, said: 'Nothing in it waits to be asked again.' }
        this.failing = false
        for (const ask of failed) this.answer(one, ask.line, ask.to)
      } else if (change === 'mute' || change === 'unmute') did = flag('muted', change === 'mute')
      else if (change === 'archive' || change === 'restore') {
        did = flag('archived', change === 'archive')
        one.autoArchived = false
      } else if (change === 'notify') {
        const notify = call.notify
        if (notify !== '' && !(THREAD_NOTIFY as readonly unknown[]).includes(notify))
          return 'malformed'
        const told = notify as HeldThread['notify']
        // Off is mute (design §7.3); every other answer unmutes it.
        const muted = told === 'none'
        did = one.notify !== told || one.muted !== muted
        one.notify = told
        one.muted = muted
      } else if (change === 'seen') {
        did = one.seen < one.lines.length
        one.seen = one.lines.length
      }
      return { did, rev: this.threadSaid(one).rev, said: did ? `${change} done` : 'as it was' }
    }
    if (verb === 'threadagent') {
      if (!(THREAD_AGENT_CHANGES as readonly string[]).includes(change)) return 'malformed'
      const key = str('thread')
      if (!key.startsWith('topic:')) return 'malformed'
      const one = this.threads.get(key)
      if (!one) return { did: false, rev: 'gone', said: 'there is no such thread' }
      const now = this.threadSaid(one).rev
      if (was !== now)
        return { did: false, rev: now, said: 'that thread changed since your screen showed it' }
      if (change === 'start') {
        if (one.agent?.running) return { did: false, rev: now, said: 'it runs already' }
        const back = one.agent !== null
        one.agent = {
          id: `here/${key.slice('topic:'.length)}`,
          running: true,
          since: one.agent?.since ?? new Date().toISOString(),
          busy: false,
          turns: one.agent?.turns ?? 0,
          told: one.agent?.told ?? false,
        }
        return {
          did: true,
          rev: this.threadSaid(one).rev,
          said: back ? `brought back ${one.agent.id}` : `started ${one.agent.id}`,
        }
      }
      if (change === 'fresh') {
        if (!one.agent) return { did: false, rev: now, said: 'it never had an agent' }
        // Its conversation set aside whole; a new one, told only the thread, its words kept.
        one.agent = { ...one.agent, running: true, busy: false, turns: 0, told: true }
        one.agent.since = new Date().toISOString()
        return {
          did: true,
          rev: this.threadSaid(one).rev,
          said: 'started fresh, told the thread so far; its old conversation is kept',
        }
      }
      if (!one.agent?.running) return { did: false, rev: now, said: 'it was not running' }
      one.agent.running = false
      return { did: true, rev: this.threadSaid(one).rev, said: 'stopped' }
    }
    return null
  }

  /** What was said in its threads, archived ones too: titles and lines with every word, newest first. */
  private search(q: string, channel: string | null): Readed {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const hits: ThreadHitSaid[] = []
    for (const one of this.threads.values()) {
      if (channel !== null && one.home !== channel && !one.linked.includes(channel)) continue
      const base = {
        thread: one.key,
        title: one.title,
        channel: one.home,
        archived: one.archived,
      }
      const found = (text: string) => words.every((word) => text.toLowerCase().includes(word))
      const span = (text: string) => {
        const from = text.toLowerCase().indexOf(words[0] ?? '')
        return { from: Math.max(from, 0), length: from < 0 ? 0 : (words[0] ?? '').length }
      }
      if (found(one.title))
        hits.push({
          ...base,
          in: 'title',
          n: null,
          at: one.lines.at(-1)?.at ?? one.created,
          by: null,
          who: null,
          snippet: one.title.slice(0, 300),
          span: span(one.title.slice(0, 300)),
        })
      one.lines.forEach((line, i) => {
        if (!found(line.says)) return
        const snippet = line.says.replace(/\s+/g, ' ').slice(0, 300)
        hits.push({
          ...base,
          in: 'line',
          n: i + 1,
          at: line.at,
          by: line.by,
          who: line.by === 'you' ? 'You' : line.by === 'agent' ? 'Agent' : 'Tade',
          snippet,
          span: span(snippet),
        })
      })
    }
    hits.sort((a, b) => b.at.localeCompare(a.at))
    const said: ThreadSearchSaid = {
      q,
      channel,
      hits: hits.slice(0, THREAD_HITS_MOST),
      left: Math.max(hits.length - THREAD_HITS_MOST, 0),
      unread: 0,
      why: null,
    }
    return { body: JSON.stringify(said), refused: null }
  }

  /** What a topic's own agent knows, as the *What it knows* sheet draws it (design §9.2). */
  private knowsOf(one: HeldThread): ThreadKnowsSaid {
    return {
      conversation: one.agent
        ? {
            harness: 'scripted',
            kept: true,
            told: one.agent.told,
            turns: one.agent.turns,
            since: one.agent.since,
          }
        : null,
      notes: [{ text: 'Answer in short sentences.', from: null }],
      notesLeft: 0,
      summaries: [...this.threads.values()]
        .filter((each) => each.key !== one.key && each.home === one.home && each.summary)
        .slice(0, 5)
        .map((each) => ({ thread: each.key, title: each.title, summary: each.summary ?? '' })),
      summary: one.summary ? { says: one.summary, at: one.created } : null,
      fresh: one.agent ? null : 'it has no agent to start fresh yet',
    }
  }

  /** A summary written beside a thread's words, as the small model's `thread_summary`. */
  summarise(key: string, says: string): void {
    const one = this.threads.get(key)
    if (one) one.summary = says
  }

  /** What a thread or a channel runs on, as said here. */
  private modelSaid(
    asked: string,
    from: ThreadModelSaid['from'],
    pending: boolean,
  ): ThreadModelSaid {
    const value = asked || 'medium'
    return {
      asked: asked || null,
      model: value === 'small' ? 'openrouter/mistralai/mistral-5-flash' : 'claude-opus-5-5',
      label: LABELS[value] ?? value.slice(0, 40),
      account: 'personal',
      thinking: null,
      from,
      pending,
    }
  }

  private inChannel(key: string): HeldThread[] {
    return [...this.threads.values()]
      .filter((one) => !one.archived && (one.home === key || one.linked.includes(key)))
      .sort((a, b) => (b.lines.at(-1)?.seq ?? 0) - (a.lines.at(-1)?.seq ?? 0))
  }

  private placeSaid(one: Channel): PlaceSaid {
    const threads = this.inChannel(one.key)
    return {
      key: one.key,
      name: one.name,
      unread: one.muted
        ? 0
        : threads.filter((each) => each.seen < each.lines.length && !each.muted).length,
      waiting: threads.reduce(
        (sum, each) => sum + each.lines.filter((line) => line.card).length,
        0,
      ),
      threads: threads.length,
      muted: one.muted,
      archived: one.archived,
      pinned: one.pinned,
      follows: [],
      model: this.modelSaid(one.model, one.model ? 'channel' : 'default', false),
      notify: 'all',
      answers: {
        who: one.answers || 'orchestrator',
        name: this.withOf({ with: one.answers || 'orchestrator' }).name,
        from: one.answers ? 'channel' : 'default',
      },
      unreadFollowed: one.muted
        ? 0
        : threads.filter((each) => each.seen < each.lines.length && each.followed && !each.muted)
            .length,
      newest: (() => {
        const line = threads[0]?.lines.findLast((each) => each.kind === 'said')
        return line
          ? {
              at: line.at,
              by: line.by,
              who: line.from ? nameOf(line.from) : whoOf(line.by),
              says: line.says.slice(0, 300),
            }
          : null
      })(),
      rev: rev([one.name, one.pinned, one.muted, one.archived, one.answers]),
    }
  }

  private threadSaid(one: HeldThread): ThreadSaid {
    const last = one.lines.at(-1)
    const waiting = one.lines.filter((line) => line.card).length
    const kind = THREAD_KINDS.find((kind) => one.key.startsWith(`${kind}:`))
    if (kind === undefined) throw new Error(`not a thread key: ${one.key}`)
    return {
      key: one.key,
      kind,
      home: one.home,
      linkedInto: one.linked,
      project: one.task ? (one.task.split('/')[0] ?? null) : null,
      title: one.title,
      task: one.task,
      subjects: [],
      last: last
        ? { at: last.at, by: last.by, who: whoOf(last.by), says: last.says.slice(0, 300) }
        : null,
      ...(one.lines[0]
        ? {
            opening: {
              at: one.lines[0].at,
              by: one.lines[0].by,
              who: whoOf(one.lines[0].by),
              says: one.lines[0].says.slice(0, 300),
            },
          }
        : {}),
      messages: one.lines.filter((line) => line.kind === 'said').length,
      automations: 0,
      titled: 'person',
      with: this.withOf(one),
      notify: one.muted ? 'none' : one.notify || 'all',
      ...(one.agent?.running
        ? { doing: one.lines.at(-1)?.card ? 'Waits for you' : one.agent.busy ? 'Thinking' : 'Idle' }
        : {}),
      sort: {
        active: last?.at ?? one.created,
        created: one.created,
        title: one.title.toLowerCase().slice(0, 300),
      },
      ...(one.autoArchived ? { autoArchived: true as const } : {}),
      ...(one.key.startsWith('topic:')
        ? {
            model: (() => {
              const channel = this.channels.find((each) => each.key === one.home)
              const asked = one.model || channel?.model || ''
              return this.modelSaid(
                asked,
                one.model ? 'thread' : channel?.model ? 'channel' : 'default',
                one.pending,
              )
            })(),
          }
        : {}),
      unread: Math.max(one.lines.length - one.seen, 0),
      waiting,
      state: one.archived
        ? 'archived'
        : waiting > 0
          ? 'waiting'
          : one.agent?.running
            ? 'working'
            : 'open',
      pinned: one.pinned,
      followed: one.followed,
      muted: one.muted,
      ...(one.agent
        ? {
            agent: {
              id: one.agent.id,
              state: one.agent.running ? ('running' as const) : ('stopped' as const),
              harness: 'scripted',
              cwd: '~',
              since: one.agent.since,
            },
          }
        : {}),
      rev: rev([
        one.home,
        one.linked.join(','),
        one.pinned,
        one.followed,
        one.muted,
        one.notify,
        one.with,
        one.archived,
        one.agent?.running ?? '-',
        one.agent?.told ?? '-',
        one.title,
      ]),
    }
  }
}
