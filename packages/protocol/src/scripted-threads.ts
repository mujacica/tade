import type { Outcome } from './frames.ts'
import type { ReadAsk, Readed } from './place.ts'
import {
  CHANNEL_CHANGES,
  type PlaceSaid,
  type PlacesSaid,
  THREAD_AGENT_CHANGES,
  type THREAD_BYS,
  THREAD_CHANGES,
  THREAD_KINDS,
  type ThreadSaid,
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
  agent: { id: string; running: boolean; since: string } | null
  lines: {
    seq: number
    at: string
    by: (typeof THREAD_BYS)[number]
    kind: 'said' | 'notice' | 'card'
    says: string
    card?: { waiting: string; rev: string }
  }[]
  seen: number
}

const rev = (parts: readonly unknown[]): string => parts.join('|').slice(0, 64)

export class ScriptedThreads {
  private readonly channels: Channel[] = [
    { key: 'channel:general', name: 'general', archived: false, muted: false, pinned: false },
  ]
  private readonly threads = new Map<string, HeldThread>()
  private seq = 0
  private minted = 0

  /** A channel a test made, as `place_made` would: its key. */
  channel(name: string): string {
    const key = `channel:${name}`
    if (!this.channels.some((one) => one.key === key))
      this.channels.push({ key, name, archived: false, muted: false, pinned: false })
    return key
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
    } = {},
  ): void {
    const lines: HeldThread['lines'] = (over.lines ?? []).map((says) => ({
      seq: ++this.seq,
      at: new Date(Date.now() + this.seq).toISOString(),
      by: 'tade',
      kind: 'said',
      says,
    }))
    if (over.card)
      lines.push({
        seq: ++this.seq,
        at: new Date(Date.now() + this.seq).toISOString(),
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
      agent: over.agent ? { ...over.agent, since: new Date().toISOString() } : null,
      lines,
      seen: 0,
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

  /** A line said into a thread's conversation (`say`), as the person. */
  said(key: string, text: string): boolean {
    const one = this.threads.get(key)
    if (!one) return false
    one.lines.push({
      seq: ++this.seq,
      at: new Date().toISOString(),
      by: 'you',
      kind: 'said',
      says: text,
    })
    one.followed = true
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
      }
      return { body: JSON.stringify(said), refused: null }
    }
    const one = this.threads.get(asked.thread)
    const said: ThreadViewSaid = one
      ? {
          thread: this.threadSaid(one),
          lines: one.lines.map((line) => ({ ...line })),
          left: 0,
          agentWords: one.agent ? 'read' : 'none',
          why: null,
        }
      : { thread: null, lines: [], left: 0, agentWords: 'none', why: 'there is no such thread' }
    return { body: JSON.stringify(said), refused: null }
  }

  /** One of the three verbs, or null where the name is none of theirs. */
  act(verb: string, body: unknown): Outcome | 'malformed' | null {
    const call = (body ?? {}) as Record<string, unknown>
    const str = (name: string) => (typeof call[name] === 'string' ? (call[name] as string) : '')
    if (call.machine !== 'here' || typeof call.key !== 'string' || typeof call.was !== 'string')
      return verb === 'thread' || verb === 'channel' || verb === 'threadagent' ? 'malformed' : null
    const was = str('was')
    const change = str('change')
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
      if (change === 'start') {
        const channel = this.channels.find((one) => one.key === str('channel') && !one.archived)
        if (!channel || str('title').trim() === '') return 'malformed'
        const key = `topic:s${(++this.minted).toString(16).padStart(7, '0')}`
        this.file(key, { home: channel.key, title: str('title').trim() })
        const text = str('text').trim()
        if (text !== '') this.said(key, text)
        return { did: true, rev: key, said: `started in #${channel.name}` }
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
      if (change === 'rename') one.title = str('title').trim()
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
      else if (change === 'follow' || change === 'unfollow')
        did = flag('followed', change === 'follow')
      else if (change === 'mute' || change === 'unmute') did = flag('muted', change === 'mute')
      else if (change === 'archive' || change === 'restore')
        did = flag('archived', change === 'archive')
      else if (change === 'seen') {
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
        }
        return {
          did: true,
          rev: this.threadSaid(one).rev,
          said: back ? `brought back ${one.agent.id}` : `started ${one.agent.id}`,
        }
      }
      if (!one.agent?.running) return { did: false, rev: now, said: 'it was not running' }
      one.agent.running = false
      return { did: true, rev: this.threadSaid(one).rev, said: 'stopped' }
    }
    return null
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
      rev: rev([one.name, one.pinned, one.muted, one.archived]),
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
      last: last ? { at: last.at, by: last.by, says: last.says.slice(0, 300) } : null,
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
        one.archived,
        one.agent?.running ?? '-',
        one.title,
      ]),
    }
  }
}
