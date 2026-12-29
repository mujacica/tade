import { byOf, channelIdFor, type ScheduleHome, threadAgentOf, type Waiting } from '@tade/core'
import { READ_MOST } from '@tade/protocol/place'
import {
  PlaceSaid,
  PlacesSaid,
  ThreadSaid,
  ThreadsSaid,
  ThreadViewSaid,
  threadsAsked,
} from '@tade/protocol/threads'
import { cleanText, type From, Moved, NotThere, type Outcome } from '@tade/web'
import type { WebThreadReads } from '@tade/web/reads'
import {
  type AgentWordIn,
  DEFAULT_CHANNEL,
  placeIn,
  placesOut,
  type ThreadAgentIn,
  type ThreadsIn,
  threadOut,
  threadsOut,
  threadViewOut,
} from '@tade/web/threads-out'
import type {
  ChannelCall,
  ThreadActing,
  ThreadAgentCall,
  ThreadCall,
} from '@tade/web/verbs-threads'
import type { Threads, ThreadsShown } from './threads.ts'

// The threads for a paired device (`tade/1`'s `places`, `threads` and `thread`
// reads, and the `thread`, `channel` and `threadagent` verbs; THREADS.md §7,
// THREADS-FLOW.md §7.3): **the very fold the window's Threads place draws**
// (`Threads.shown`), said in the protocol's words through `@tade/web`'s
// `threads-out.ts`, and every press **the line the window's own button
// writes** (`Threads.told`), as `device <id>` — never a second store, never a
// second meaning.
//
// **Channels only** (Amir, 28 Dec): a device is told PINNED and CHANNELS,
// `#general` the default, and a thread only where it was filed into one.
//
// **Every word is cleaned here** with the keys known on this machine before it
// leaves (`cleanText`), and every answer is held to the protocol's schema and
// to a frame (`READ_MOST`) before it is sent: one that would not fit is cut
// from its far end, and what was cut is counted.

export interface ThreadReadsDeps {
  threads: Threads
  /** What waits on the person (`Decisions.waiting`): a card names its Inbox row. */
  waiting(): readonly Waiting[]
  /** The schedules, for a channel's Automations. */
  schedules(): readonly ScheduleHome[]
  /** Every credential value known here, so none is ever said. */
  known(): readonly string[]
  /** Each topic's own agent (`threadAgentsKnown`), by its thread's key. */
  agents(): Promise<ReadonlyMap<string, ThreadAgentIn>>
  /** What a thread's agent said, as the last look found it (`AgentWords.of`); null not read yet. */
  words(agent: string): readonly AgentWordIn[] | null
  /** Start a topic's own agent, or bring back the one it had (`threadAgentIn`). */
  startAgent(thread: string, prompt: string): Promise<{ agent: string; back: boolean }>
  /** Stop a topic's own agent (`stopThreadAgent`). */
  stopAgent(thread: string): Promise<void>
  now(): number
}

/** The bytes a body is once it rides in a frame, as a JSON string. */
const travels = (body: string): number => new TextEncoder().encode(JSON.stringify(body)).length

/**
 * A body held to a frame: dropped from the far end of `list` (`keep` makes it
 * again with fewer), what was dropped counted by whoever made it.
 */
/**
 * The rows the schema takes, and why any was left out: one thread or channel
 * that does not fit (TADE-21, a `rev` past 64) costs itself, never the list —
 * a whole read refused was a phone's "something went wrong here" for every
 * thread in `#general`. Counted into `left`, and said.
 */
export function sayable<T>(
  rows: readonly T[],
  schema: { safeParse(row: unknown): { success: boolean } },
  what: string,
): { kept: T[]; dropped: number; why: string | null } {
  const kept = rows.filter((row) => schema.safeParse(row).success)
  const dropped = rows.length - kept.length
  const why =
    dropped === 0 ? null : `${dropped} ${what}${dropped === 1 ? '' : 's'} could not be said here`
  return { kept, dropped, why }
}

function fitted<T>(make: (most: number) => T, length: number): string {
  let most = length
  let body = JSON.stringify(make(most))
  while (travels(body) > READ_MOST && most > 0) {
    most = Math.floor(most * 0.7)
    body = JSON.stringify(make(most))
  }
  return body
}

export class ThreadReads implements WebThreadReads {
  private readonly deps: ThreadReadsDeps

  constructor(deps: ThreadReadsDeps) {
    this.deps = deps
  }

  /** The fold as it stands, with what the projection needs beside it. */
  private async input(): Promise<{ shown: ThreadsShown; input: ThreadsIn }> {
    const shown = await this.deps.threads.ready()
    const places = this.deps.threads.placesTold()
    if (places === null) throw new Error('the threads are being read')
    const known = this.deps.known()
    return {
      shown,
      input: {
        fold: shown.fold,
        area: shown.area,
        places,
        clean: (text) => cleanText(text, known).text,
        agents: await this.deps.agents(),
        now: this.deps.now(),
      },
    }
  }

  async read(
    name: 'places' | 'threads' | 'thread' | 'thread search' | 'recent threads',
    query: string,
  ): Promise<string | null> {
    const asked = threadsAsked({ name, task: 'here', n: null, query })
    if (asked === null) return null
    const { input } = await this.input()
    if (asked.name === 'places') {
      const out = placesOut(input)
      const ok = sayable(out.channels, PlaceSaid, 'channel')
      return fitted((most) => {
        const channels = ok.kept.slice(0, most)
        return PlacesSaid.parse({
          ...out,
          channels,
          left: out.left + out.channels.length - channels.length,
          why: out.why ?? ok.why,
        })
      }, ok.kept.length)
    }
    if (asked.name === 'threads') {
      const out = threadsOut(input, asked.channel, asked.q, this.deps.schedules())
      if (out === null)
        return JSON.stringify(
          ThreadsSaid.parse({
            channel: asked.channel,
            threads: [],
            left: 0,
            automations: [],
            why: 'there is no such channel here',
          }),
        )
      const ok = sayable(out.threads, ThreadSaid, 'thread')
      return fitted((most) => {
        const threads = ok.kept.slice(0, most)
        return ThreadsSaid.parse({
          ...out,
          threads,
          left: out.left + out.threads.length - threads.length,
          why: out.why ?? ok.why,
        })
      }, ok.kept.length)
    }
    if (asked.name === 'thread search' || asked.name === 'recent threads') return null
    const thread = input.fold.byKey.get(asked.thread)
    const agent = thread ? agentOf(thread.task, thread.key) : null
    const words = agent === null ? [] : this.deps.words(agent)
    const out = threadViewOut(input, asked.thread, this.deps.waiting(), words)
    // A thread's lines are cut from the oldest end: the newest are what a device opens on.
    return fitted((most) => {
      const lines = out.lines.slice(Math.max(out.lines.length - most, 0))
      return ThreadViewSaid.parse({
        ...out,
        lines,
        left: out.left + out.lines.length - lines.length,
      })
    }, out.lines.length)
  }

  /** The verbs' half: each the window's own button, as `device <id>`. */
  acting(): ThreadActing {
    return {
      thread: (call, from) => this.thread(call, from),
      channel: (call, from) => this.channel(call, from),
      threadagent: (call, from) => this.threadAgent(call, from),
    }
  }

  private tell(type: string, detail: Record<string, unknown>, from: From): Promise<void> {
    return this.deps.threads.told(type, detail, byOf(from))
  }

  /** The thread a verb names, as drawn now, its `was` compared; refused in words where it moved. */
  private async drawn(key: string, was: string) {
    const { input } = await this.input()
    const thread = input.fold.byKey.get(key)
    if (thread === undefined) throw new NotThere(`there is no thread ${key} here`)
    const out = threadOut(thread, input)
    if (out.rev !== was) throw new Moved('that thread changed since your screen showed it', out.rev)
    return { input, thread, out }
  }

  private async thread(call: ThreadCall, from: From): Promise<Outcome> {
    if (call.change === 'start') {
      const { input } = await this.input()
      const channel = placeIn(input.area, call.channel)
      if (channel === null || channel.archived)
        throw new NotThere(`there is no channel ${call.channel} here to start it in`)
      const thread = `topic:${crypto.randomUUID().slice(0, 8)}`
      const title = call.title.trim()
      await this.tell(
        'thread_started',
        { thread, home: channel.key, title, said: call.text.trim() || title },
        from,
      )
      return { did: true, rev: thread, said: `started “${title}” in #${channel.name}` }
    }
    const { input, thread, out } = await this.drawn(call.thread, call.was)
    const field = { thread: thread.key }
    const done = async (type: string, said: string, more: Record<string, unknown> = {}) => {
      await this.tell(type, { ...field, ...more }, from)
      const after = await this.input()
      const now = after.input.fold.byKey.get(thread.key)
      return { did: true, rev: now ? threadOut(now, after.input).rev : 'gone', said }
    }
    const same = (said: string): Outcome => ({ did: false, rev: out.rev, said })
    switch (call.change) {
      case 'rename':
        return done('thread_renamed', 'renamed', { title: call.title.trim() })
      case 'move': {
        const into = placeIn(input.area, call.channel)
        if (into === null) throw new NotThere(`there is no channel ${call.channel} here`)
        return done('thread_moved', `moved to #${into.name}`, { from: thread.home, into: into.key })
      }
      case 'link':
      case 'unlink': {
        const into = placeIn(input.area, call.channel)
        if (into === null) throw new NotThere(`there is no channel ${call.channel} here`)
        const linked = thread.linkedInto.includes(into.key)
        if ((call.change === 'link') === linked)
          return same(linked ? 'it shows there already' : 'it was not shown there')
        return done(
          call.change === 'link' ? 'thread_linked' : 'thread_unlinked',
          call.change === 'link' ? `shown in #${into.name} too` : `taken out of #${into.name}`,
          { into: into.key },
        )
      }
      case 'pin':
      case 'unpin':
        if ((call.change === 'pin') === thread.pinned)
          return same(thread.pinned ? 'pinned already' : 'was not pinned')
        return done(call.change === 'pin' ? 'place_pinned' : 'place_unpinned', `${call.change}ned`)
      case 'follow':
      case 'unfollow':
        if ((call.change === 'follow') === thread.followed)
          return same(thread.followed ? 'followed already' : 'was not followed')
        return done(
          call.change === 'follow' ? 'thread_followed' : 'thread_unfollowed',
          call.change === 'follow' ? 'followed' : 'no longer followed',
        )
      case 'mute':
      case 'unmute':
        if ((call.change === 'mute') === thread.muted)
          return same(thread.muted ? 'muted already' : 'was not muted')
        return done(
          call.change === 'mute' ? 'thread_muted' : 'thread_unmuted',
          call.change === 'mute' ? 'muted: its questions still reach the Inbox' : 'unmuted',
        )
      case 'archive':
      case 'restore':
        if ((call.change === 'archive') === thread.archived)
          return same(thread.archived ? 'archived already' : 'was not archived')
        return done(
          call.change === 'archive' ? 'thread_archived' : 'thread_restored',
          call.change === 'archive' ? 'archived' : 'brought back',
        )
      case 'seen':
        if (thread.unread === 0) return same('nothing in it was new')
        return done('thread_seen', 'seen', { upTo: thread.last, surface: 'device' })
    }
  }

  private async channel(call: ChannelCall, from: From): Promise<Outcome> {
    const { input, shown } = await this.input()
    if (call.change === 'make') {
      const taken = [...shown.area.channels, ...shown.area.archived].map((one) =>
        one.key.slice('channel:'.length),
      )
      const id = channelIdFor(call.name, taken)
      if (id === null) throw new NotThere('a channel needs a name with a letter or a digit in it')
      const name = call.name.trim().replace(/^#+/, '')
      // The person's own act, pressed on their own device: theirs, as `Threads`' New channel is.
      await this.tell('place_made', { place: `channel:${id}`, name, said: call.name }, from)
      return { did: true, rev: `channel:${id}`, said: `made #${name}` }
    }
    const channel = placeIn(input.area, call.channel)
    if (channel === null) throw new NotThere(`there is no channel ${call.channel} here`)
    const out = placesOut({ ...input, area: { ...input.area, channels: [channel], archived: [] } })
    const rev = out.channels[0]?.rev ?? ''
    if (rev !== call.was) throw new Moved('that channel changed since your screen showed it', rev)
    const place = { place: channel.key }
    const done = async (type: string, said: string, more: Record<string, unknown> = {}) => {
      await this.tell(type, { ...place, ...more }, from)
      return { did: true, rev: await this.channelRev(channel.key), said }
    }
    switch (call.change) {
      case 'rename':
        return done('place_renamed', `renamed to #${call.name.trim()}`, {
          name: call.name.trim().replace(/^#+/, ''),
        })
      case 'archive':
        if (channel.key === `channel:${DEFAULT_CHANNEL_ID}`)
          throw new NotThere('#general is renamed, never archived: what is nobody’s lands there')
        return done('place_archived', 'archived')
      case 'restore':
        return done('place_restored', 'brought back')
      case 'pin':
        return done('place_pinned', 'pinned')
      case 'unpin':
        return done('place_unpinned', 'unpinned')
      case 'mute':
        return done('place_muted', 'muted: its questions still reach the Inbox')
      case 'unmute':
        return done('place_unmuted', 'unmuted')
      case 'follow':
      case 'unfollow':
        return done(
          call.change === 'follow' ? 'place_follows' : 'place_unfollows',
          call.change === 'follow' ? 'follows those threads' : 'stopped following them',
          { rule: call.rule },
        )
    }
  }

  private async channelRev(key: string): Promise<string> {
    const { input } = await this.input()
    const channel = placeIn(input.area, key)
    if (channel === null) return 'gone'
    const out = placesOut({ ...input, area: { ...input.area, channels: [channel], archived: [] } })
    return out.channels[0]?.rev ?? 'gone'
  }

  private async threadAgent(call: ThreadAgentCall, _from: From): Promise<Outcome> {
    const { thread, out } = await this.drawn(call.thread, call.was)
    if (threadAgentOf(thread.key) === null)
      throw new NotThere(`${thread.key} is not a topic, so it has no agent of its own`)
    if (call.change === 'start') {
      if (out.agent?.state === 'running')
        return { did: false, rev: out.rev, said: 'it runs already' }
      const started = await this.deps.startAgent(thread.key, call.said.trim())
      return {
        did: true,
        rev: await this.threadRev(thread.key),
        said: started.back
          ? `brought back ${started.agent} on its conversation`
          : `started ${started.agent}: an agent with no task, which costs like any agent`,
      }
    }
    if (out.agent?.state !== 'running')
      return { did: false, rev: out.rev, said: 'it was not running' }
    await this.deps.stopAgent(thread.key)
    return {
      did: true,
      rev: await this.threadRev(thread.key),
      said: 'stopped; the thread and its conversation stay',
    }
  }

  private async threadRev(key: string): Promise<string> {
    const { input } = await this.input()
    const thread = input.fold.byKey.get(key)
    return thread ? threadOut(thread, input).rev : 'gone'
  }
}

/** `#general`'s id, out of its key. */
const DEFAULT_CHANNEL_ID = DEFAULT_CHANNEL.slice('channel:'.length)

/** The agent whose words a thread draws: its task's, or its topic's own (`here/<topic>`). */
function agentOf(task: string | null, key: string): string | null {
  if (task !== null && task !== '') return task
  return threadAgentOf(key)
}
