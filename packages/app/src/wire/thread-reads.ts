import type { CatchUpAct, LiveIn, ThreadAsk } from '@tade/core'
import {
  type Askable,
  askableFirst,
  byOf,
  channelIdFor,
  DEFAULT_PLACE,
  MENTIONS_ANSWER,
  type OwnerTold,
  readTo,
  type ScheduleHome,
  TADE,
  type TalkIn,
  threadAgentOf,
  type Waiting,
} from '@tade/core'
import { READ_MOST } from '@tade/protocol/place'
import {
  CATCH_UP_CARD_LINES,
  CatchUpSaid,
  ChannelSaid,
  MentionsSaid,
  PlaceSaid,
  PlacesSaid,
  RecentThreadsSaid,
  ThreadSaid,
  ThreadSearchSaid,
  ThreadsSaid,
  ThreadViewSaid,
  threadsAsked,
  UNREAD_THREADS_PAGE,
  UnreadThreadsSaid,
} from '@tade/protocol/threads'
import { cleanText, type From, Moved, NotThere, type Outcome } from '@tade/web'
import { catchUpOut, unreadThreadsOut } from '@tade/web/catch-up-out'
import { channelOut, type JobIn, mentionsOut } from '@tade/web/channel-out'
import type { ThreadReadName, WebThreadReads } from '@tade/web/reads'
import {
  type AgentWordIn,
  DEFAULT_CHANNEL,
  knowsOut,
  type ModelChoiceOut,
  type OwnerOut,
  placeIn,
  placesOut,
  recentThreadsOut,
  type ThreadAgentIn,
  type ThreadCalledState,
  type ThreadKnowsIn,
  type ThreadModelOut,
  type ThreadsIn,
  type ThreadsMore,
  type ThreadWordIn,
  threadOut,
  threadSearchOut,
  threadsOut,
  threadViewOut,
} from '@tade/web/threads-out'
import type {
  ChannelAnswersCall,
  ChannelCall,
  ChannelModelCall,
  ThreadActing,
  ThreadAgentCall,
  ThreadCall,
} from '@tade/web/verbs-threads'
import type { Asked, StartAsk } from './thread-talk.ts'
import { answeringNow } from './thread-updates.ts'
import { agentOfThread, type Threads, type ThreadsShown } from './threads.ts'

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
  /**
   * What is said and asked in threads (`ThreadTalk`): a message in a channel begins one, asked of
   * whoever it mentions; what nobody could answer asked again; and how many a question waits behind.
   */
  start(req: StartAsk): Promise<Asked>
  retry?(thread: string, line: number | null, by: string): Promise<void>
  ahead?(orchestrator: string, line: number): number
  /** Whether an orchestrator is at a question's turn now (`ThreadTalk.answering`). */
  answering?(orchestrator: string, line: number): boolean
  /** The threads an orchestrator is on now, and what it does there (`ThreadTalk.atWork`). */
  talks?(): ReadonlyMap<string, TalkIn>
  /** Who can be asked in a thread, or in a new one of a channel (`askable.ts`). */
  askable?(at: { thread: string | null; channel: string | null }): Promise<Askable[]>
  /** Start a topic's own agent, or bring back the one it had (`threadAgentIn`). */
  startAgent(thread: string, prompt: string): Promise<{ agent: string; back: boolean }>
  /** Stop a topic's own agent (`stopThreadAgent`). */
  stopAgent(thread: string): Promise<void>
  /** Stop the orchestrator answering in a thread now, and whether one was (`Heart.answeringIn`). */
  stopAnswer?(thread: string): Promise<boolean>
  now(): number
  /**
   * The second shape (`threadModels`): what the window resolves of the config
   * and the threads' files. Absent, every read says today's shape and the new
   * reads, the `model` change and a start's model are not offered.
   */
  more?: ThreadReadsMore
}

/** What the window resolves for threads' second shape. */
export interface ThreadReadsMore {
  /** What a topic's agent runs on, a channel's new threads, and every thread's (`threadModelOf`). */
  modelOf(thread: { key: string; home: string; model?: unknown }): ThreadModelOut | null
  channelModel(channel: string): ThreadModelOut
  everyModel(): ThreadModelOut
  /** Whom a channel may belong to, those `told` names that are gone too; null where there is one orchestrator. */
  owners(told: Iterable<OwnerTold>): OwnerOut[] | null
  /** The orchestrator that answers in a thread, by its id. */
  whose(thread: string): string
  /** What a model chip may offer, and the accounts. */
  choices(): { models: ModelChoiceOut[]; accounts: string[] }
  notifyOf(thread: {
    key: string
    home: string
    muted: boolean
    followed: boolean
  }): 'all' | 'asks' | 'none'
  channelNotify(channel: string): 'all' | 'asks' | 'none'
  /** A topic's own agent's state word, where one runs (`threadDoingOf`); null where none does. */
  doingOf?(thread: { key: string; waiting: number }): string | null
  /** How an agent a thread called stands now (`calledStateOf`); absent, a thread names none. */
  calledState?(task: string): ThreadCalledState
  /** What is known of an agent, for its card in the thread that made it. */
  jobOf?(task: string): JobIn
  /** What is known now of work made in a thread (`liveInOf`), for its live message and the marks. */
  liveIn?(task: string): LiveIn
  /** What a topic's own agent knows (design §9.2): read from the journal, the notes and its channel's files. */
  knows?(thread: string): Promise<ThreadKnowsIn>
  /** Start a topic's own agent fresh, told only the thread (`freshThreadAgent`): what it did, in words. */
  fresh?(thread: string, by: string): Promise<string>
  /** A thread's own file, as last read; null where it could not be read; undefined not read yet. */
  words(thread: string): readonly ThreadWordIn[] | null | undefined
  /** Read the files of these threads now, so the next answer has them (bounded by the caller). */
  readWords(threads: readonly string[]): Promise<void>
  /** Tell a thread's model and apply it, between turns (`ThreadModelChange`). */
  changeModel(
    thread: string,
    told: { model: string; account: string; thinking: string },
    by: string,
  ): Promise<{ said: string; pending: boolean }>
  /** Write a channel's default model, through the one path settings are written by. */
  channelModelSet(
    channel: string,
    told: { model: string; account: string; thinking: string },
    by: string,
  ): Promise<string>
  /** What a device handed over, by its id (24 hex): its name and whether a device may draw it; null gone. */
  fileOf(id: string): Promise<{ name: string; picture: boolean; path: string } | null>
}

/** The most threads' files one read reads, newest first: a thread's file is a few kilobytes. */
export const WORDS_READ_MOST = 300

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

  /** Whom the channels here may belong to; null where there is one orchestrator. */
  private ownersIn(shown: ThreadsShown): OwnerOut[] | null {
    const { channels, archived } = shown.area
    return (
      this.deps.more?.owners([...channels, ...archived].map((one) => one.owner ?? null)) ?? null
    )
  }

  /** The fold as it stands, with what the projection needs beside it. */
  private async input(): Promise<{ shown: ThreadsShown; input: ThreadsIn }> {
    const shown = await this.deps.threads.ready()
    const places = this.deps.threads.placesTold()
    if (places === null) throw new Error('the threads are being read')
    const known = this.deps.known()
    const m = this.deps.more
    const owners = this.ownersIn(shown)
    const talks = this.deps.talks?.()
    const more: ThreadsMore | undefined =
      m === undefined
        ? undefined
        : {
            modelOf: (thread) =>
              thread.key.startsWith('topic:')
                ? m.modelOf({
                    key: thread.key,
                    home: thread.home,
                    ...(thread.model ? { model: thread.model } : {}),
                  })
                : null,
            channelModel: (channel) => m.channelModel(channel),
            notifyOf: (thread) =>
              m.notifyOf({
                key: thread.key,
                home: thread.home,
                muted: thread.muted,
                followed: thread.followed,
              }),
            channelNotify: (channel) => m.channelNotify(channel),
            automationOf: (id) => this.deps.schedules().find((one) => one.id === id) ?? null,
            ...(owners === null
              ? {}
              : {
                  owners: {
                    ofThread: (thread: string) => m.whose(thread),
                    ofPlace: (place: { owner?: string }) => place.owner ?? TADE,
                    name: (id: string) => owners.find((one) => one.id === id)?.name ?? id,
                  },
                }),
            ...(m.doingOf
              ? {
                  doingOf: (thread: { key: string; waiting: number }) =>
                    m.doingOf?.({ key: thread.key, waiting: thread.waiting }) ?? null,
                }
              : {}),
            ...(m.calledState
              ? { calledState: (task: string) => m.calledState?.(task) ?? 'unknown' }
              : {}),
            ...(m.jobOf ? { jobOf: (task: string) => m.jobOf?.(task) as JobIn } : {}),
            ...(m.liveIn
              ? {
                  liveIn: (task: string) => m.liveIn?.(task) as LiveIn,
                  answering: (ask: ThreadAsk) =>
                    answeringNow(
                      ask,
                      (id, line) => this.deps.answering?.(id, line) ?? false,
                      (task) => m.calledState?.(task) ?? 'unknown',
                    ),
                }
              : {}),
            ahead: (to: string, line: number) => this.deps.ahead?.(to, line) ?? 0,
            talkIn: (thread: string) => talks?.get(thread) ?? null,
            wordsAt: (thread, n) => {
              const file = m.words(thread)
              if (file === undefined || file === null) return null
              return file.find((one) => one.n === n)?.text ?? null
            },
          }
    return {
      shown,
      input: {
        fold: shown.fold,
        area: shown.area,
        places,
        clean: (text) => cleanText(text, known).text,
        agents: await this.deps.agents(),
        now: this.deps.now(),
        ...(more === undefined ? {} : { more }),
      },
    }
  }

  /** The files of the threads a read will say, read first where any line needs its words. */
  private async wordsFor(
    threads: readonly { key: string; lines: readonly { says: string; n?: number }[] }[],
  ) {
    const m = this.deps.more
    if (m === undefined) return
    const need = threads
      .filter((one) => one.lines.some((line) => line.says === '' && line.n !== undefined))
      .map((one) => one.key)
      .slice(0, WORDS_READ_MOST)
    if (need.length > 0) await m.readWords(need)
  }

  async read(name: ThreadReadName, query: string): Promise<string | null> {
    const asked = threadsAsked({ name, task: 'here', n: null, query })
    if (asked === null) return null
    // Search and recent are the second shape's: none where the window gives none.
    if ((asked.name === 'thread search' || asked.name === 'recent threads') && !this.deps.more)
      return null
    if ((asked.name === 'channel' || asked.name === 'mentions') && !this.deps.more) return null
    const first = await this.input()
    if (asked.name === 'mentions') {
      const who =
        (await this.deps.askable?.({ thread: asked.thread, channel: asked.channel })) ?? []
      const out = mentionsOut(askableFirst(who, asked.q), first.input.clean)
      return fitted((most) => {
        const kept = out.who.slice(0, most)
        return MentionsSaid.parse({
          ...out,
          who: kept,
          left: out.left + out.who.length - kept.length,
        })
      }, out.who.length)
    }
    if (asked.name === 'catch up') {
      const held = first.input.fold.byKey.get(asked.thread)
      if (held !== undefined) await this.wordsFor([held])
      const { input } = await this.input()
      const waiting = this.deps.waiting()
      const card = (most: number) => catchUpOut(input, asked.thread, waiting, most)
      // Asked again for fewer where it is too long, so what it reads up to is the last line it shows.
      return fitted((most) => CatchUpSaid.parse(card(most)), CATCH_UP_CARD_LINES)
    }
    // The words of a reply the journal keeps only by number, read from its thread's file first.
    if (asked.name !== 'places') await this.wordsFor(first.shown.fold.threads)
    const { input } = asked.name === 'places' ? first : await this.input()
    if (asked.name === 'channel') {
      const out = channelOut(input, asked.channel, asked.before)
      if (out === null)
        return JSON.stringify(
          ChannelSaid.parse({
            channel: asked.channel,
            roots: [],
            left: 0,
            before: null,
            why: 'there is no such channel here',
          }),
        )
      // Cut from the oldest end, as a page is: asked again for fewer, so its cursor is the first kept.
      return fitted(
        (most) => ChannelSaid.parse(channelOut(input, asked.channel, asked.before, most)),
        out.roots.length,
      )
    }
    if (asked.name === 'unread threads')
      return fitted(
        (most) => UnreadThreadsSaid.parse(unreadThreadsOut(input, asked.after, most)),
        UNREAD_THREADS_PAGE,
      )
    if (asked.name === 'thread search') {
      const m = this.deps.more
      if (m === undefined) return null
      await m.readWords(
        input.fold.threads
          .filter((one) => one.key.startsWith('topic:'))
          .map((one) => one.key)
          .slice(0, WORDS_READ_MOST),
      )
      const out = threadSearchOut(input, asked.q, asked.channel, (key) => m.words(key))
      return fitted((most) => {
        const hits = out.hits.slice(0, most)
        return ThreadSearchSaid.parse({
          ...out,
          hits,
          left: out.left + out.hits.length - hits.length,
        })
      }, out.hits.length)
    }
    if (asked.name === 'recent threads') {
      const out = recentThreadsOut(input, (key) => input.places.threads.get(key)?.lookedAt ?? 0)
      const ok = out.threads.filter((one) => ThreadSaid.safeParse(one.thread).success)
      return fitted(
        (most) =>
          RecentThreadsSaid.parse({
            threads: ok.slice(0, most),
            why:
              ok.length < out.threads.length
                ? `${out.threads.length - ok.length} threads could not be said here`
                : null,
          }),
        ok.length,
      )
    }
    if (asked.name === 'places') {
      const said = placesOut(input)
      const m = this.deps.more
      const owners = this.ownersIn(first.shown)
      const out =
        m === undefined
          ? said
          : {
              ...said,
              ...m.choices(),
              model: m.everyModel(),
              ...(owners === null ? {} : { owners }),
            }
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
    const thread = input.fold.byKey.get(asked.thread)
    const agent = agentOfThread(thread?.key ?? null)
    const words = agent === null ? [] : this.deps.words(agent)
    const view = threadViewOut(input, asked.thread, this.deps.waiting(), words)
    // What its own agent knows, on a topic's view: a sheet's worth, read only when asked.
    const knows =
      view.thread !== null && threadAgentOf(asked.thread) !== null && this.deps.more?.knows
        ? knowsOut(await this.deps.more.knows(asked.thread), input.clean)
        : null
    const out = knows === null ? view : { ...view, knows }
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
      catchup: (act, from) => this.catchUp(act, from),
      ...(this.deps.more === undefined
        ? {}
        : {
            channelmodel: (call: ChannelModelCall, from: From) => this.channelModel(call, from),
            channelanswers: async (call: ChannelAnswersCall) => ({
              did: false,
              rev: call.was,
              said: MENTIONS_ANSWER,
            }),
          }),
    }
  }

  /** One answer of Catch up: the window's own (`Threads.catchUp`), as `device <id>`. */
  private async catchUp(act: CatchUpAct, from: From): Promise<Outcome> {
    const { did, said } = await this.deps.threads.catchUp(act, byOf(from))
    const thread = act.act === 'read' || act.act === 'keep' ? act.thread : null
    return { did, rev: thread === null ? '-' : await this.threadRev(thread), said }
  }

  /** A channel's default model, written as three settings through the one path (`channelmodel`). */
  private async channelModel(call: ChannelModelCall, from: From): Promise<Outcome> {
    const m = this.deps.more
    if (m === undefined) throw new NotThere('this machine says no channel’s model to a device')
    const rev = await this.channelRev(call.channel)
    if (rev === 'gone') throw new NotThere(`there is no channel ${call.channel} here`)
    if (rev !== call.was) throw new Moved('that channel changed since your screen showed it', rev)
    const said = await m.channelModelSet(
      call.channel,
      { model: call.model, account: call.account, thinking: call.thinking },
      byOf(from),
    )
    return { did: true, rev: await this.channelRev(call.channel), said: said.slice(0, 300) }
  }

  private tell(type: string, detail: Record<string, unknown>, from: From): Promise<unknown> {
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
    if (call.change === 'start') return this.start(call, from)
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
        return done('thread_seen', 'seen', { ...readTo(thread), surface: 'device' })
      case 'with':
        return same(MENTIONS_ANSWER)
      case 'retry': {
        const { retry } = this.deps
        if (retry === undefined) throw new NotThere('this machine asks nothing again for a device')
        await retry(thread.key, call.answers ?? null, byOf(from))
        return { did: true, rev: await this.threadRev(thread.key), said: 'asked again' }
      }
      case 'notify':
        return this.notify(thread, call.notify ?? '', from, out.rev)
      case 'model': {
        const m = this.deps.more
        if (m === undefined) throw new NotThere('this machine says no thread’s model to a device')
        if (threadAgentOf(thread.key) === null)
          throw new NotThere(
            `${thread.key} is not a topic, so it has no agent of its own to run on a model`,
          )
        const told = { model: call.model, account: call.account, thinking: call.thinking }
        const was = thread.model ?? {}
        if (
          (was.model ?? '') === told.model &&
          (was.account ?? '') === told.account &&
          (was.thinking ?? '') === told.thinking
        )
          return same('it runs on that already')
        const changed = await m.changeModel(thread.key, told, byOf(from))
        const after = await this.input()
        const now = after.input.fold.byKey.get(thread.key)
        return {
          did: true,
          rev: now ? threadOut(now, after.input).rev : 'gone',
          said: changed.said,
        }
      }
    }
  }

  /**
   * When a thread tells the person a reply came (design §7.3, the bell): Off
   * is a mute (`thread_muted`), whose questions still reach the Inbox; *All
   * replies* follows it too, since a reply tells only in a thread followed
   * (`replyTells`); every answer but Off unmutes it and is told as
   * `thread_notify` (`''` as its channel). The lines the window's own bell writes.
   */
  private async notify(
    thread: { key: string; muted: boolean; followed: boolean },
    notify: '' | 'all' | 'asks' | 'none',
    from: From,
    rev: string,
  ): Promise<Outcome> {
    const told = this.deps.threads.placesTold()?.threads.get(thread.key)?.notify ?? ''
    const lines: [string, Record<string, unknown>][] = []
    if (notify === 'none') {
      if (!thread.muted) lines.push(['thread_muted', {}])
    } else {
      if (told !== notify) lines.push(['thread_notify', { notify }])
      if (thread.muted) lines.push(['thread_unmuted', {}])
      if (notify === 'all' && !thread.followed) lines.push(['thread_followed', {}])
    }
    if (lines.length === 0) return { did: false, rev, said: 'it tells you so already' }
    for (const [type, more] of lines) await this.tell(type, { thread: thread.key, ...more }, from)
    return {
      did: true,
      rev: await this.threadRev(thread.key),
      said: NOTIFY_SAID[notify],
    }
  }

  /**
   * A message typed in a channel on a device, which begins a thread (`ThreadTalk.start`): titled
   * by its first words unless told, on the model it names or its channel's, and asked of whoever
   * it mentions, or its channel's orchestrator. Answered once it is written: what whoever it
   * asked says comes in the thread.
   */
  private async start(call: ThreadCall, from: From): Promise<Outcome> {
    const { input } = await this.input()
    const channel = placeIn(input.area, call.channel)
    if (channel === null || channel.archived)
      throw new NotThere(`there is no channel ${call.channel} here to start it in`)
    // An older device that chose an agent without naming it: sent, its words would ask somebody else.
    // Its `nobody` is a plain message like an empty `to`, which asks the channel's orchestrator.
    const plain = [undefined, 'nobody', 'orchestrator'].includes(call.with)
    if (!plain && !call.to?.length) throw new NotThere(MENTIONS_ANSWER)
    const m = this.deps.more
    const asksMore = call.model !== '' || call.account !== '' || call.thinking !== ''
    if ((asksMore || call.files !== undefined) && m === undefined)
      throw new NotThere('this machine starts no thread on a model or with a picture from a device')
    // Every file it names has to be here still, before anything is written.
    const files: { id: string; name: string; picture: boolean; path: string }[] = []
    for (const id of call.files ?? []) {
      const one = (await m?.fileOf(id)) ?? null
      if (one === null) throw new NotThere('a file that came with it is not here')
      files.push({ id, ...one })
    }
    const asked = await this.deps.start({
      channel: channel.key,
      text: call.text,
      title: call.title,
      by: byOf(from),
      files,
      ...(call.to === undefined ? {} : { to: call.to }),
      ...(asksMore
        ? { model: { model: call.model, account: call.account, thinking: call.thinking } }
        : {}),
    })
    const title = (await this.input()).input.fold.byKey.get(asked.thread)?.title ?? ''
    return {
      did: true,
      rev: asked.thread,
      said: `started “${title}” in #${channel.name}`.slice(0, 300),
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
      const owner = this.ownerAsked(shown, call.owner ?? TADE)
      // The person's own act, pressed on their own device: theirs, as `Threads`' New channel is.
      await this.tell(
        'place_made',
        {
          place: `channel:${id}`,
          name,
          said: call.name,
          ...(owner.id === TADE ? {} : { owner: owner.id }),
        },
        from,
      )
      return {
        did: true,
        rev: `channel:${id}`,
        said: owner.id === TADE ? `made #${name}` : `made #${name}, ${owner.name}’s`,
      }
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
      case 'owner': {
        const owner = this.ownerAsked(shown, call.owner ?? TADE)
        if (owner.id === (channel.owner ?? TADE))
          return { did: false, rev, said: `it is ${owner.name}’s already` }
        if (channel.key === DEFAULT_PLACE)
          throw new NotThere('#general is always Tade’s: make a channel for a company')
        return done('place_owned', `${owner.name} answers in #${channel.name} from now on`, {
          owner: owner.id === TADE ? null : owner.id,
        })
      }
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

  /** The orchestrator a device named for a channel, of those there are; refused in words where there is none such. */
  private ownerAsked(shown: ThreadsShown, id: string): { id: string; name: string } {
    const there = this.ownersIn(shown)?.filter((one) => !one.gone) ?? [{ id: TADE, name: 'Tade' }]
    const found = there.find((one) => one.id === id)
    if (found === undefined) throw new NotThere(`there is no orchestrator ${id} here`)
    return found
  }

  private async channelRev(key: string): Promise<string> {
    const { input } = await this.input()
    const channel = placeIn(input.area, key)
    if (channel === null) return 'gone'
    const out = placesOut({ ...input, area: { ...input.area, channels: [channel], archived: [] } })
    return out.channels[0]?.rev ?? 'gone'
  }

  private async threadAgent(call: ThreadAgentCall, from: From): Promise<Outcome> {
    const { thread, out } = await this.drawn(call.thread, call.was)
    // Its orchestrator answering there is what is going on in it, so that is what stops.
    if (call.change === 'stop' && (await this.deps.stopAnswer?.(thread.key)))
      return {
        did: true,
        rev: await this.threadRev(thread.key),
        said: 'stopped the answer; the thread and its conversation stay',
      }
    if (threadAgentOf(thread.key) === null)
      throw new NotThere(`${thread.key} is not a topic, so it has no agent of its own`)
    if (call.change === 'fresh') {
      const fresh = this.deps.more?.fresh
      if (fresh === undefined) throw new NotThere('this machine starts no thread’s agent fresh')
      if (out.agent === undefined)
        return { did: false, rev: out.rev, said: 'it has no agent to start fresh yet' }
      const said = await fresh(thread.key, byOf(from))
      return { did: true, rev: await this.threadRev(thread.key), said: said.slice(0, 300) }
    }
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

/** A title from the first words, cut at a word to 40 characters (design §3.3). */
export function firstWords(text: string): string {
  const words = text.replace(/\s+/g, ' ').trim()
  if (words.length <= 40) return words
  const cut = words.slice(0, 39)
  const at = cut.lastIndexOf(' ')
  return `${(at > 15 ? cut.slice(0, at) : cut).trimEnd()}…`
}

/** What a bell's answer says it did. */
const NOTIFY_SAID: Record<'' | 'all' | 'asks' | 'none', string> = {
  '': 'tells you as its channel does',
  all: 'tells you of every reply',
  asks: 'tells you only when it asks',
  none: 'muted: its questions still reach the Inbox',
}

/** `#general`'s id, out of its key. */
const DEFAULT_CHANNEL_ID = DEFAULT_CHANNEL.slice('channel:'.length)
