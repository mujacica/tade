import { randomUUID } from 'node:crypto'
import {
  type Askable,
  answererOf,
  CHANNEL_REACH,
  type ChannelAnswers,
  cameFromAway,
  channelAnswer,
  channelIdFor,
  type PlaceKey,
  placeKey,
  saysYes,
  sectionOf,
  TADE,
  TADE_HERE_PLACE,
  type TadeEvent,
  THEIR_WORDS,
  type Thread,
  type ThreadAnswerer,
  type ThreadKey,
  type ThreadLine,
  threadAgentOf,
  threadKind,
  threadTold,
  whoAnswers,
  whyPlainly,
  writtenFor,
} from '@tade/core'
import type { SkillSaid } from '@tade/harnesses-core'
import { ThreadAgentNotStarted, theirLine } from '@tade/workbench'
import { actingAs } from '@tade/workbench/acting-as'
import type { AskedInThread } from '@tade/workbench/thread-asks'
import type { ThreadWords } from '@tade/workbench/thread-words'
import { threadTypedInto } from '../model.ts'
import type { AskedLine } from '../transcript.ts'
import { inThread, labelOf, UNNAMED_THREAD } from './thread-asked.ts'
import { firstWords } from './thread-reads.ts'
import { oldChatOfThread, type Threads, type ThreadsShown } from './threads.ts'

// The orchestrator in threads (THREADS.md §3.4, §8 row 1.4), from the window:
// what the person types in a thread, and what `tade_thread` asks for.
//
// **A line typed in a thread goes to whoever it mentions, else to the thread's answerer**
// (`@tade/core`'s `whoAnswers`, the one rule every surface has): its channel's orchestrator, its
// own agent, a task's, or nobody. The words are one line there — a `said`, or the
// `thread_started` of a new thread — saying whom they ask, and each answer is a `said_back` in the
// same thread naming the line it answers. So what still waits is worked out from the lines, and
// survives a restart (`Thread.asks`).
//
// **Saying something never waits for its answer** (`Asked.answered`): an orchestrator answers one
// thread at a time, each in a turn of its own, and an answer may be an hour. What could not be
// answered is said in the thread, with the line it was, and can be asked again.
//
// **Whoever is asked is told the thread**: what it hangs from and what was said since they last
// answered, as material (`threadTold`).
//
// **`tade_thread` writes the lines the Threads place's buttons write**
// (`Threads.told`): `thread_started`, `place_made`, `place_renamed`,
// `thread_renamed`, `thread_linked`, `thread_moved`, `thread_summary` (the
// orchestrator's alone: a summary beside the words), and for filing a task
// `conversation_attached` into a topic or `thread_linked` into a place — a
// link, never a copy. It refuses what the buttons refuse, and the one thing
// that is the person's alone — making or renaming a channel (`CHANNEL_REACH`)
// — is checked here against what they said (`theirLine`), never in the tool.

/** What `tade_thread` asks, as `host-threads.ts` hands it over. */
export interface ThreadAct {
  act: string
  thread?: string
  place?: string
  title?: string
  name?: string
  text?: string
  task?: string
  into?: string
  said?: string
  /** For `start`: begin it with a thread agent of its own (`here/<topic>`), told `prompt` first. */
  agent?: boolean
  prompt?: string
  harness?: string
  cwd?: string
}

/** A file said with words in a thread: its id, its own name, whether it is a picture, and where it is kept. */
export interface SaidWithFile {
  id: string
  name: string
  picture: boolean
  path: string
}

/** What `tade_threads` asks: which threads, in which place, with which words in the title. */
export interface ThreadList {
  kind?: 'all' | 'waiting' | 'unread'
  in?: string
  q?: string
}

/** One thread as `tade_threads` lists it. */
export interface ThreadListedHere {
  thread: string
  title: string
  home: string
  task: string | null
  unread: number
  waiting: number
  last: string
}

/** What the orchestrator's `tade_thread` and `tade_threads` reach, answered here. */
export interface ThreadTools {
  act(req: ThreadAct): Promise<string>
  list(req: ThreadList): Promise<{ threads: ThreadListedHere[]; more: number }>
}

/** How many threads `tade_threads` hands back at most, newest first; the rest are counted. */
export const THREADS_LISTED = 30

export interface ThreadTalkDeps {
  threads: Threads
  words: ThreadWords
  /** The journal's `said` lines are read from it, for `theirLine`. */
  log: Parameters<typeof theirLine>[0]['log']
  /** The tasks known here, by id: what `file` may file. */
  tasks(): readonly string[]
  /** Who can be asked in a thread, or in a new one of a channel, and why not (`askable.ts`). */
  askable(at: { thread: string | null; channel: string | null }): Promise<Askable[]>
  /** Who answers a new thread in a channel that mentions nobody (`channelAnswersOf`). */
  channelAnswers(channel: string): ChannelAnswers
  /** What agents were asked in threads, whose answers are filed there (`ThreadAsks`). */
  asks: {
    asked(task: string, ask: AskedInThread): unknown
    untold(task: string, seq: number): void
  }
  /** Whether what an orchestrator may have written may be told to an agent (`freelyTold`). */
  freely(task: string, orchestrator: string): Promise<boolean>
  /** The line from which a thread is whose it is now (`Owners.since`); null where it always was. */
  since(thread: string): number | null
  /** Where a file somebody handed over is kept, by its id; null where it is gone. */
  filePath(id: string): Promise<string | null>
  /** The projects open here: a place named by a project's name is its section. */
  projects(): readonly string[]
  /** Steer an agent here, as Send does (`Agents.tellReopening`); throws what that throws. */
  steer(task: string, words: string, skill?: SkillSaid): Promise<string>
  /**
   * Ask an orchestrator, `above` its words as Tade's and made as its turn begins, in a turn of its
   * own (`Orchestrator.askAlone`), with the files that went with them by path, and hand back its
   * answer however long that takes. Throws, in words, where nothing answered.
   */
  ask(
    words: string,
    above: () => Promise<string>,
    thread: string,
    skill?: SkillSaid,
    files?: readonly string[],
    /** Told as its turn begins, which is after every turn before it. */
    began?: () => void,
    /** The question as its conversation draws it, asked for as its turn begins. */
    asked?: () => Pick<AskedLine, 'text' | 'from' | 'in'>,
  ): Promise<string>
  /** Whether an orchestrator is on a turn that is no thread's: what a question then waits behind. */
  busy?(orchestrator: string): boolean
  /** Say something in the main conversation, as Tade did it (`tadeDid`): the thread's owner's, or `as`'s. */
  said(text: string, thread: string, as?: string): void
  /**
   * Start a topic's own agent (`threadAgentIn`): the workbench's, by the
   * topic's key. Throws, in words, what it refuses.
   */
  startAgent(
    thread: string,
    req: { prompt?: string; harness?: string; cwd?: string; instead?: string },
  ): Promise<{ agent: string; harness: string; cwd: string }>
  /**
   * How a topic's own agent stands (`threadAgentsKnown`): running, stopped
   * after it ran, or null where it never had one. Absent, none has.
   */
  agentIn?(thread: string): Promise<'running' | 'stopped' | null>
  /**
   * Bring a chat from before threads back in its thread, under its old id
   * (`bringBackOldChat`), where it is not running: what was done, in words for
   * the thread, or null where it was running already. Absent, a line to one is
   * steered as any task's.
   */
  bringBackChat?(task: string): Promise<{ said: string; resumed: boolean } | null>
  /** Something about a thread that could not even be said in it. */
  lost(err: unknown): void
  /** Whose the threads are, where there are several orchestrators; absent or null, there is one. */
  whose?(): ThreadsWhose | null
}

/** Whose each thread and channel is, for what one orchestrator is asked, told and may do. */
export interface ThreadsWhose {
  /** Whose a thread is, by id, and what that one is called. */
  of(thread: string): { id: string; name: string }
  /** Whose a channel is, by id. */
  ofPlace(place: string): string
  /** Why nobody can answer in a thread, or null: its channel's owner is no company here any more. */
  nobody(thread: string): string | null
  hears(id: string, thread: string): boolean
  hearsPlace(id: string, place: string): boolean
}

/** Said of a thread or a channel that is not the asking orchestrator's, whether or not there is one. */
const NOT_HERS = 'there is no such thing here'

/** A thread's title from the first line said in it: its first words, as far as a title goes. */
export function titleFrom(line: string): string {
  const words = line.trim().split(/\s+/).join(' ')
  return words.length > 60 ? `${words.slice(0, 59).trimEnd()}…` : words
}

/** The lines a yes to the orchestrator's question about a channel is read out of (`channelAnswer`). */
const CHANNEL_ANSWER_TYPES = ['question_asked', 'question_answered', 'said'] as const

/** How far back that question is looked for: further than `LINES_LOOKED_BACK`, as a night can pass before the answer. */
const CHANNEL_LINES_LOOKED_BACK = 400

/** Who wrote an orchestrator's line in a thread, as the Server's `Line` says it. */
const BY_TADE = { author: 'tade', surface: 'tade' } as const

/** How a line in a thread was said, beside its words. */
export interface SaidHow {
  /** A paired device of the person's it was typed on, and the act's key. */
  from?: { device: string; key: string }
  /** The skill the line calls, looked up among whoever answers there's own. */
  skill?: SkillSaid
  files?: readonly SaidWithFile[]
  /** Whom a picker chose, by id. */
  to?: readonly string[]
}

/** A message that begins a thread in a channel. */
export interface StartAsk {
  channel: string
  text: string
  /** `you`, or the device it was typed on, as a line's `by`. */
  by: string
  title?: string
  /** Who answers in it, where one was chosen on the box. */
  with?: ChannelAnswers
  to?: readonly string[]
  model?: { model: string; account: string; thinking: string }
  files?: readonly SaidWithFile[]
  /** The skill its words call, one of its channel's orchestrator's. */
  skill?: SkillSaid
  /** Ask nobody about these words: a thread only made. */
  quiet?: boolean
}

/** What became of words said in a thread: written, whom they ask, and their answers when they come. */
export interface Asked {
  thread: string
  to: readonly string[]
  /** The line they are. */
  seq: number
  /** They were said before, by the same key: nobody is asked again. */
  again: boolean
  /** Settled once everybody asked was told and every orchestrator among them answered. Never throws. */
  answered: Promise<{ answer?: string }>
}

/** One question, as each asked is told it. */
interface Question {
  thread: string
  seq: number
  words: string
  files: readonly string[]
  device?: string
  skill?: SkillSaid
  /** Whose skill it is, by id. */
  skillOf?: string | undefined
  /** Whom it is answered in place of. */
  instead?: string
}

/** A question an orchestrator was asked in a thread, in the order asked. */
interface Asking {
  thread: string
  seq: number
  began: boolean
}

const NOTHING = Promise.resolve({})
const isAgent = (id: string): boolean => id.includes('/')
const why = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Words without the mentions they begin with, which said who they are for and nothing else. */
function withoutMentions(line: string, known: readonly Askable[]): string {
  let words = line.trim()
  for (;;) {
    const found = /^@([\w./-]+?)[.,:;]*(?:\s+|$)/.exec(words)
    const name = found?.[1]?.toLowerCase()
    if (
      !found ||
      !known.some((one) => one.says.toLowerCase() === name || one.id.toLowerCase() === name)
    )
      return words
    words = words.slice(found[0].length).trim()
  }
}

/** An agent is told with words, so it is told where each picture is kept: it reads them there. */
function withPaths(words: string, files: readonly string[]): string {
  if (files.length === 0) return words
  return `${words}\n\n(${files.length === 1 ? 'A picture went' : `${files.length} pictures went`} with this: ${files.join(', ')})`
}

export class ThreadTalk {
  private readonly deps: ThreadTalkDeps
  /** What each orchestrator was asked in threads and has not answered, in the order asked. */
  private readonly questions = new Map<string, Asking[]>()

  constructor(deps: ThreadTalkDeps) {
    this.deps = deps
  }

  /**
   * A line the person typed in `thread`, to whoever it mentions or else whoever answers there:
   * written down first, with whom it asks. What refuses it is thrown in words, and nothing is
   * written. What goes wrong once it is written is said in the thread (`answered` never throws).
   */
  async say(thread: string, line: string, how: SaidHow = {}): Promise<Asked> {
    if (threadKind(thread) === null) throw new Error(`${thread} is not a thread`)
    const { from, files = [] } = how
    const shown = await this.shownNow()
    const known = await this.deps.askable({ thread, channel: null })
    const answerer = await this.answererIn(thread, shown)
    const usual = {
      text: '',
      with: answerer,
      owner: this.owner(thread),
      own: threadAgentOf(thread),
    }
    const going = whoAnswers({ ...usual, text: line, picked: how.to, known })
    if (going.refused !== null) throw new Error(going.refused)
    const words = withoutMentions(line, known)
    if (words === '' && files.length === 0) throw new Error('Say something after the mention.')
    const named = files.map(({ id, name, picture }) => ({ id, name, picture }))
    const said = await this.deps.words.say(thread, line.trim(), {
      ...(from === undefined
        ? { key: randomUUID(), surface: 'tade' }
        : { key: from.key, surface: 'device', author: `device ${from.device}` }),
      files: named,
      to: going.to,
    })
    if (typeof said === 'string') throw new Error(said)
    // The same words sent again are asked once: their answer is on its way, or there already.
    if (said.again) return { thread, to: going.to, seq: said.seq, again: true, answered: NOTHING }
    await this.named(thread, words)
    return {
      thread,
      to: going.to,
      seq: said.seq,
      again: false,
      answered: this.askEach(going.to, {
        thread,
        seq: said.seq,
        words,
        files: files.map((one) => one.path),
        ...(from === undefined ? {} : { device: from.device }),
        // A skill is one of the conversation it was looked up in: whoever answers here.
        ...(how.skill ? { skill: how.skill, skillOf: whoAnswers({ ...usual, known }).to[0] } : {}),
      }),
    }
  }

  /** `say`, waited for to the end: who it went to, and what they answered where that is Tade's to say. */
  async typed(
    thread: string,
    line: string,
    /** A paired device of the person's it was typed on (`thread-reads.ts`), and the act's key. */
    from?: { device: string; key: string },
    /** The skill the line calls (`slash-skills.ts`), which goes with it to whoever answers there. */
    skill?: SkillSaid,
    /** What a device handed over with it: on its `said` line by id, and to whoever it is for. */
    files: readonly SaidWithFile[] = [],
    /** Whom a picker chose, by id. */
    to?: readonly string[],
  ): Promise<{ to: string; answer?: string }> {
    const asked = await this.say(thread, line, {
      files,
      ...(from ? { from } : {}),
      ...(skill ? { skill } : {}),
      ...(to ? { to } : {}),
    })
    const { answer } = await asked.answered
    const names = asked.to.map((id) => (isAgent(id) ? id : 'tade'))
    return { to: names.join(', ') || 'nobody', ...(answer === undefined ? {} : { answer }) }
  }

  /**
   * A message typed in a channel: the thread it begins, titled by its first words unless told, and
   * who answers in it — whoever it mentions first, `with` where one was chosen, else as its
   * channel says. Written once whoever it asks may be asked; what refuses it is thrown.
   */
  async start(req: StartAsk): Promise<Asked> {
    const shown = await this.shownNow()
    if (typeof shown === 'string') throw new Error(shown)
    const channel = shown.area.channels.find((one) => one.key === req.channel)
    if (channel === undefined) throw new Error(`There is no channel ${req.channel} here.`)
    const text = req.text.trim()
    const files = req.files ?? []
    const thread = `topic:${randomUUID().slice(0, 8)}` as ThreadKey
    const own = threadAgentOf(thread)
    const known = await this.deps.askable({ thread: null, channel: channel.key })
    const usual = req.with ?? this.deps.channelAnswers(channel.key)
    const going = whoAnswers({
      text,
      picked: req.to,
      with: usual,
      owner: this.ownerOfPlace(channel.key),
      own,
      known,
    })
    if (going.refused !== null) throw new Error(going.refused)
    const words = withoutMentions(text, known)
    const title = req.title?.trim() || firstWords(words || text)
    if (title === '') throw new Error('Say something to begin it with.')
    const to = req.quiet === true || (text === '' && files.length === 0) ? [] : going.to
    const event = await this.deps.threads.told(
      'thread_started',
      {
        thread,
        home: channel.key,
        title,
        said: text || title,
        answerer: req.with ?? answererOf(text, req.to, known, usual, own),
        to,
        ...(files.length > 0
          ? { files: files.map(({ id, name, picture }) => ({ id, name, picture })) }
          : {}),
      },
      req.by,
    )
    const { model } = req
    if (model && (model.model || model.account || model.thinking))
      await this.deps.threads.told('thread_model', { thread, ...model }, req.by)
    return {
      thread,
      to,
      seq: event.seq,
      again: false,
      answered: this.askEach(to, {
        thread,
        seq: event.seq,
        words,
        files: files.map((one) => one.path),
        ...(req.by.startsWith('device ') ? { device: req.by.slice('device '.length) } : {}),
        ...(req.skill ? { skill: req.skill, skillOf: this.ownerOfPlace(channel.key) } : {}),
      }),
    }
  }

  /** Who can be asked in a thread, or in a new one of a channel: what a picker lists. */
  known(at: { thread: string | null; channel: string | null }): Promise<Askable[]> {
    return this.deps.askable(at)
  }

  /** Who answers in a thread from now on, chosen on its box (`thread_with`); refused in words. */
  async answerWith(thread: string, answerer: ThreadAnswerer, by: string): Promise<void> {
    if (threadKind(thread) === null) throw new Error(`${thread} is not a thread`)
    if (answerer === 'agent' && threadAgentOf(thread) === null)
      throw new Error('Only a thread begun in a channel can have an agent of its own.')
    if (isAgent(answerer)) {
      const known = await this.deps.askable({ thread, channel: null })
      const one = known.find((each) => each.id === answerer)
      if (one === undefined) throw new Error(`There is no ${answerer} here to answer.`)
      if (one.why !== null) throw new Error(`${one.name} cannot answer here: ${one.why}`)
    }
    await this.deps.threads.told('thread_with', { thread, answerer }, by)
  }

  /** Ask again what nobody could answer: the line `seq`, or every one there is in the thread. */
  async retry(thread: string, seq: number | null, by: string): Promise<void> {
    const one = (await this.deps.threads.ready()).fold.byKey.get(thread)
    const failed = (one?.asks ?? []).filter(
      (ask) => ask.failed !== undefined && (seq === null || ask.seq === seq),
    )
    if (one === undefined || failed.length === 0)
      throw new Error('Nothing in it waits to be asked again.')
    const known = await this.deps.askable({ thread, channel: null })
    const again = new Map<number, string[]>()
    for (const ask of failed) again.set(ask.seq, [...(again.get(ask.seq) ?? []), ask.to])
    for (const [at, to] of again) {
      const line = [one.root, ...one.lines].find((each) => each?.seq === at)
      if (!line) throw new Error('What was asked is too far back to ask again: say it again.')
      await this.deps.threads.told('thread_retried', { thread, answers: at, to }, by)
      const paths = await Promise.all((line.files ?? []).map((file) => this.deps.filePath(file.id)))
      void this.askEach(to, {
        thread,
        seq: at,
        words: withoutMentions(line.says, known),
        files: paths.filter((path) => path !== null),
      })
    }
  }

  /** How many questions one waits behind for its orchestrator's turn, by its line; 0 where it has begun. */
  ahead(orchestrator: string, seq: number): number {
    const line = this.questions.get(orchestrator) ?? []
    const at = line.findIndex((one) => one.seq === seq)
    if (at < 0 || line[at]?.began) return 0
    return at + (at === 0 || !line[0]?.began ? (this.deps.busy?.(orchestrator) ? 1 : 0) : 0)
  }

  /** Whether a question waits for an orchestrator now, or is being answered. */
  waits(orchestrator: string, seq: number): boolean {
    return this.questions.get(orchestrator)?.some((one) => one.seq === seq) === true
  }

  /** The thread an orchestrator is answering in now, and its channel: the work it makes is that thread's. */
  hearing(orchestrator: string): { thread: string; place: string | null } | null {
    const now = this.questions.get(orchestrator)?.find((one) => one.began)
    if (!now?.thread.startsWith('topic:')) return null
    return {
      thread: now.thread,
      place: this.deps.threads.shown()?.fold.byKey.get(now.thread)?.home ?? null,
    }
  }

  /** The threads as folded, or why they could not be read: a line in one is taken either way. */
  private shownNow(): Promise<ThreadsShown | string> {
    return this.deps.threads.ready().catch((err: unknown) => why(err))
  }

  /** Who answers in a thread: as told, else as it was before anybody said (`answererBefore`). */
  private async answererIn(thread: string, shown: ThreadsShown | string): Promise<ThreadAnswerer> {
    const one = typeof shown === 'string' ? undefined : shown.fold.byKey.get(thread)
    if (thread.startsWith('task:') && one?.with === undefined)
      return thread.slice('task:'.length) as ThreadAnswerer
    // One whose own agent never spoke here has nothing in the fold to say so.
    if ((one?.with ?? 'orchestrator') !== 'orchestrator') return one?.with ?? 'orchestrator'
    const told = this.deps.threads.placesTold()?.threads.get(thread)?.answerer
    return told === undefined && (await this.deps.agentIn?.(thread)) ? 'agent' : 'orchestrator'
  }

  /** The orchestrator a thread is of. */
  private owner(thread: string): string {
    return this.deps.whose?.()?.of(thread).id ?? TADE
  }

  private ownerOfPlace(place: string): string {
    return this.deps.whose?.()?.ofPlace(place) ?? TADE
  }

  /** Ask each, side by side: one that cannot be asked says so in the thread and stops no other. */
  private async askEach(to: readonly string[], ask: Question): Promise<{ answer?: string }> {
    const answers = await Promise.all(
      to.map(async (id) => {
        try {
          if (isAgent(id)) return await this.tellAgent(id, ask)
          return await this.askTade(id, ask)
        } catch (err) {
          await this.trouble(ask, id, why(err)).catch((failed: unknown) => this.deps.lost(failed))
          return ''
        }
      }),
    )
    const answer = answers.find((one) => one !== undefined)
    return answer === undefined ? {} : { answer }
  }

  /** Say in a thread why somebody asked did not answer, on the line that asked them. */
  private async trouble({ thread, seq }: Question, from: string, reason: string): Promise<void> {
    const whose = this.deps.whose?.() ?? null
    const name = isAgent(from)
      ? from === threadAgentOf(thread)
        ? 'This thread’s agent'
        : from.slice(from.indexOf('/') + 1)
      : (whose?.of(thread).name ?? 'Tade')
    const gone = whose?.nobody(thread) ?? null
    const says = gone ?? `${name} could not answer: ${whyPlainly(reason)}`
    const at = whose === null ? {} : { with: whose.of(thread).id }
    await this.deps.threads.told(
      'thread_trouble',
      { thread, why: reason, says, from, answers: seq, ...at },
      'tade',
    )
  }

  /** What was said in a thread that somebody asked in it has not heard, or null for nothing. */
  private async toldThe(
    { thread, seq }: Pick<Question, 'thread'> & { seq: number | null },
    who: string,
    shown: ThreadsShown | string,
    may?: (line: ThreadLine) => boolean,
  ): Promise<string | null> {
    const one = typeof shown === 'string' ? undefined : shown.fold.byKey.get(thread)
    if (one === undefined) return null
    // A reply's words are its thread file's, by its number; one that cannot be read is left out.
    const file = await this.deps.words.read(one.key).catch((err: unknown) => {
      this.deps.lost(err)
      return []
    })
    const byNumber = new Map(file.map((word) => [word.n, word.text]))
    return threadTold(one, {
      who,
      asking: seq,
      since: this.deps.since(thread),
      ...(may ? { may } : {}),
      words: (line) => line.says || (line.n === undefined ? '' : (byNumber.get(line.n) ?? '')),
      name: (line) => this.nameOf(line, one),
    })
  }

  private nameOf(line: ThreadLine, thread: Thread): string {
    if (line.by === 'you' || line.by === 'device') return 'the person'
    if (line.by === 'agent') return line.from ?? line.task ?? thread.task ?? 'an agent'
    if (line.by === 'orchestrator') return this.deps.whose?.()?.of(thread.key).name ?? 'Tade'
    return 'Tade'
  }

  /** Tell an agent what it was asked: its answer is filed as it gives it (`ThreadAsks`), so none is handed back. */
  private async tellAgent(id: string, ask: Question): Promise<string | undefined> {
    const { thread, seq } = ask
    const own = threadAgentOf(thread) === id
    const words = withPaths(ask.words, ask.files)
    // What Tade may have written goes only to an agent that may be told it: else their words alone.
    const freely = await this.deps.freely(id, this.owner(thread))
    const theirs = (line: ThreadLine) => freely || line.by === 'you' || line.by === 'device'
    const shown = await this.shownNow()
    const heard = await this.toldThe(ask, id, shown, theirs)
    const here = own || thread === `task:${id}`
    const above = [
      here
        ? null
        : `The person asked you this in the thread ${titleIn(thread, shown)} (${thread}), question ${seq}. Answer it there with tade_thread_reply, for somebody reading that thread, then carry on with what you were doing.`,
      heard,
    ].filter((one) => one !== null)
    const message = above.length === 0 ? words : [...above, `${THEIR_WORDS}\n${words}`].join('\n\n')
    const skill = ask.skillOf === id ? ask.skill : undefined
    const asked = { thread, seq, words: message }
    if (own) {
      const standing = (await this.deps.agentIn?.(thread)) ?? null
      if (standing !== 'running') {
        // One that never ran is started on the words; one that stopped is back on its conversation first.
        if (standing === null) this.deps.asks.asked(id, asked)
        const back = await this.startOwn(ask, id, standing === null ? message : undefined)
        if (typeof back === 'string') return back
        if (standing === null) return undefined
        this.deps.said(`brought ${id} back on its conversation, to tell it what you said`, thread)
      }
    } else if (oldChatOfThread(thread) === id) await this.bringBackChat(thread)
    this.deps.asks.asked(id, asked)
    try {
      await this.deps.steer(id, message, skill)
    } catch (err) {
      this.deps.asks.untold(id, seq)
      throw err
    }
    return undefined
  }

  /**
   * Start a thread's own agent, or bring it back. Where it cannot be, the thread says why and its
   * orchestrator answers instead, once: their answer. Null where it is there.
   */
  private async startOwn(ask: Question, id: string, prompt?: string): Promise<string | null> {
    const { thread, seq } = ask
    const whose = this.deps.whose?.() ?? null
    const instead = whose === null ? { instead: 'Tade' } : this.instead(thread)
    try {
      await this.deps.startAgent(thread, { ...instead, ...(prompt ? { prompt } : {}) })
      return null
    } catch (err) {
      this.deps.asks.untold(id, seq)
      if ((await this.deps.agentIn?.(thread)) === 'running') throw err
      // Where there are several orchestrators the workbench says so itself, once for one reason.
      if (!(err instanceof ThreadAgentNotStarted))
        await this.deps.threads.told(
          'thread_trouble',
          {
            thread,
            why: why(err),
            says: `This thread's own agent could not start: ${why(err)} ${instead.instead ?? 'Nobody'} is answering instead.`,
          },
          'tade',
        )
      return this.askTade(this.owner(thread), { ...ask, instead: id })
    }
  }

  /** Who answers in a thread where its own agent cannot, as that is said in it. Nothing where nobody can. */
  private instead(thread: string): { instead?: string } {
    const whose = this.deps.whose?.() ?? null
    return whose === null || whose.nobody(thread) !== null ? {} : { instead: whose.of(thread).name }
  }

  /**
   * Ask an orchestrator, told where the words were said and what of the thread it has not heard,
   * and file its answer there, naming the line it answers.
   */
  private async askTade(id: string, ask: Question): Promise<string> {
    const { thread, seq } = ask
    const place: Asking = { thread, seq, began: false }
    const line = this.questions.get(id) ?? []
    this.questions.set(id, [...line, place])
    try {
      const nobody = this.deps.whose?.()?.nobody(thread) ?? null
      if (nobody !== null) throw new Error(nobody)
      const answer = await this.deps.ask(
        ask.words,
        async () => {
          const shown = await this.shownNow()
          const heard = await this.toldThe(ask, id, shown)
          const where = this.whereSaid(thread, shown)
          // From a phone of theirs: their own words, said so above them as Tade's line.
          const from =
            ask.device === undefined
              ? null
              : cameFromAway({ how: 'owner', device: ask.device, theirs: true })
          return [from, where, heard].filter((one) => one !== null).join('\n\n')
        },
        thread,
        ask.skillOf === id ? ask.skill : undefined,
        ask.files,
        () => {
          place.began = true
        },
        () => ({
          text: ask.words,
          from:
            ask.device === undefined
              ? (this.deps.threads.whoSaid(seq) ?? '')
              : `device ${ask.device}`,
          in: inThread(thread, seq, this.deps.threads.shown(), this.hearsPlaces(thread)),
        }),
      )
      if (answer.trim() === '') throw new Error('it said nothing')
      await this.deps.words.reply(thread, answer, {
        ...BY_TADE,
        from: id,
        answers: seq,
        ...(ask.instead ? { instead: ask.instead } : {}),
      })
      return answer
    } catch (err) {
      if (ask.instead === undefined) throw err
      await this.trouble(ask, ask.instead, why(err))
      return ''
    } finally {
      this.questions.set(
        id,
        (this.questions.get(id) ?? []).filter((one) => one !== place),
      )
    }
  }

  /** Where a line was said, naming only the channels its orchestrator may hear of. */
  private whereSaid(thread: string, shown: ThreadsShown | string): string {
    return whereSaid(thread, shown, this.hearsPlaces(thread))
  }

  /** Which channels a thread's orchestrator may hear of; every one where there is one orchestrator. */
  private hearsPlaces(thread: string): (place: string) => boolean {
    const whose = this.deps.whose?.() ?? null
    if (whose === null) return () => true
    const { id } = whose.of(thread)
    return (place) => whose.hearsPlace(id, place)
  }

  /**
   * A thread's slash command typed on a device (`Threads.commandFrom`), kept in the thread as the
   * person's line, written with the device's key: whether that key wrote it before, so the same
   * act sent twice is done once (`commandSaid`).
   */
  async commandLine(
    thread: string,
    line: string,
    from: { device: string; key: string },
  ): Promise<boolean> {
    const said = await this.deps.words.say(thread, line.trim(), {
      key: from.key,
      surface: 'device',
      author: `device ${from.device}`,
      files: [],
    })
    if (typeof said === 'string') throw new Error(said)
    return said.again
  }

  /** What a device's command did, under its line, as the window's own commands answer in a notice. */
  async commandAnswer(thread: string, done: string): Promise<void> {
    await this.deps.words.reply(thread, done, BY_TADE)
  }

  /**
   * `/summary` in a thread: the person's act, so their words are what they
   * typed and the ask is Tade's sentence above them — the orchestrator writes
   * the summary with `tade_thread summary`, beside the thread's words.
   */
  async summarise(thread: string): Promise<string> {
    const key = this.threadOf(thread)
    const shown = await this.deps.threads.ready()
    this.deps.said(`asked for a summary of ${titleOf(key, shown)}`, key)
    return this.deps.ask(
      '/summary',
      async () =>
        [
          `${this.whereSaid(key, shown).replace(/; your answer is filed there\.$/, '.')} They asked for a summary of it: read it and file one with tade_thread summary, thread ${key} — a few lines, beside its words, never in place of one.`,
          await this.toldThe({ thread: key, seq: null }, '', shown),
        ]
          .filter((one) => one !== null)
          .join('\n\n'),
      key,
    )
  }

  /**
   * Bring the chat from before threads that `thread` is back, under its old id,
   * and say in the thread what that was: its conversation carried on, or a new
   * one (`bringBackOldChat`). Null where it was running already, or nothing here
   * can bring one back; what it refused is thrown in words.
   */
  async bringBackChat(thread: string): Promise<{ said: string; resumed: boolean } | null> {
    const task = oldChatOfThread(thread)
    if (task === null) throw new Error(`${thread} is not a chat from before threads`)
    const back = (await this.deps.bringBackChat?.(task)) ?? null
    if (back !== null) await this.deps.words.reply(thread, back.said, BY_TADE)
    return back
  }

  /**
   * A thread still called `New thread` takes its title from the first line said in it — as
   * Tade's (`auto: true`), not the person's: nobody chose those words as a title, so the small
   * model's title replaces them a moment later (`thread-titles.ts`).
   */
  private async named(thread: string, text: string): Promise<void> {
    // The threads as folded now: while they are still being read nothing is named, and a line
    // to Tade is never held up by them (`typed` says a failed read where it was said).
    const shown = this.deps.threads.shown()
    if (shown?.fold.byKey.get(thread)?.title !== UNNAMED_THREAD) return
    const title = titleFrom(text)
    if (title !== '')
      await this.deps.threads.told('thread_renamed', { thread, title, auto: true }, 'tade')
  }

  /** What `tade_thread` does, answered here. */
  tools(): ThreadTools {
    return { act: (req) => this.act(req), list: (req) => this.list(req) }
  }

  /** The orchestrator asking now and whose everything is, where there are several; null where nothing is kept apart. */
  private asking(): { id: string; whose: ThreadsWhose } | null {
    const whose = this.deps.whose?.() ?? null
    return whose === null ? null : { id: actingAs() ?? TADE, whose }
  }

  /** The threads, newest first, as `tade_threads` asks for them. */
  private async list(req: ThreadList): Promise<{ threads: ThreadListedHere[]; more: number }> {
    const asking = this.asking()
    const hears = (thread: string) => asking === null || asking.whose.hears(asking.id, thread)
    const shown = await this.deps.threads.ready()
    const place = req.in ? this.placeOf(req.in, shown) : null
    const words = (req.q ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const found = shown.fold.threads
      .filter((one) => !one.archived && hears(one.key))
      .filter((one) => place === null || one.home === place || one.linkedInto.includes(place))
      .filter((one) => req.kind !== 'waiting' || one.waiting > 0)
      .filter((one) => req.kind !== 'unread' || one.unread > 0)
      .filter((one) => words.every((word) => one.title.toLowerCase().includes(word)))
      .sort((a, b) => b.last - a.last)
    return {
      threads: found.slice(0, THREADS_LISTED).map((one) => ({
        thread: one.key,
        title: one.title,
        home:
          asking === null || asking.whose.hearsPlace(asking.id, one.home)
            ? labelOf(one.home, shown)
            : '',
        // A task another's topic was given is not named to whoever answers there.
        task: one.task !== null && hears(`task:${one.task}`) ? one.task : null,
        unread: one.unread,
        waiting: one.waiting,
        last: new Date(one.last).toISOString(),
      })),
      more: Math.max(0, found.length - THREADS_LISTED),
    }
  }

  private async act(req: ThreadAct): Promise<string> {
    const shown = await this.deps.threads.ready()
    const told = (type: string, detail: Record<string, unknown>, task: string | null = null) =>
      this.deps.threads.told(type, detail, 'orchestrator', task)
    const asking = this.asking()
    const say = (text: string) => {
      this.deps.said(
        text,
        req.thread ?? (req.task ? `task:${req.task}` : 'topic:'),
        asking === null ? undefined : asking.id,
      )
      return text
    }
    const mine = (thread: string) => {
      if (asking !== null && !asking.whose.hears(asking.id, thread)) throw new Error(NOT_HERS)
    }
    if (req.thread) mine(req.thread)
    if (req.task) mine(`task:${req.task}`)
    switch (req.act) {
      case 'start': {
        const title = (req.title ?? '').trim()
        if (title === '') throw new Error('start needs a title for the thread')
        const home = req.place ? this.placeOf(req.place, shown) : this.ownPlace(shown)
        const thread = `topic:${randomUUID().slice(0, 8)}` as ThreadKey
        await told('thread_started', { thread, home, title, said: title })
        const text = (req.text ?? '').trim()
        if (text !== '') await this.deps.words.reply(thread, text, BY_TADE)
        const started = `started the thread "${title}" (${thread}) in ${labelOf(home, shown)}`
        if (req.agent !== true) return say(started)
        // The thread stays though its agent was refused: the refusal is said, never the thread undone.
        const agent = await this.deps
          .startAgent(thread, {
            ...(req.prompt ? { prompt: req.prompt } : {}),
            ...(req.harness ? { harness: req.harness } : {}),
            ...(req.cwd ? { cwd: req.cwd } : {}),
          })
          .catch((err: unknown) => {
            say(started)
            throw new Error(
              `${started}, but its agent did not start: ${err instanceof Error ? err.message : String(err)}`,
            )
          })
        return say(
          `${started}, with ${agent.agent} in it (${agent.harness}, in ${agent.cwd}): an agent with no task and nothing to commit, which costs like any agent; tade_thread stop with thread ${thread} ends it`,
        )
      }
      case 'post': {
        const thread = this.threadOf(req.thread)
        const text = (req.text ?? '').trim()
        if (text === '') throw new Error('post needs the words to say there')
        await this.deps.words.reply(thread, text, BY_TADE)
        return say(`said in ${titleOf(thread, shown)}: ${firstLine(text)}`)
      }
      case 'read': {
        const thread = this.threadOf(req.thread)
        const words = await this.toldThe({ thread, seq: null }, '', shown)
        if (words === null) throw new Error(`nothing is said in ${thread} yet`)
        return `${titleIn(thread, shown)} (${thread})\n\n${words.slice(words.indexOf('\n') + 1)}`
      }
      case 'summary': {
        const thread = this.threadOf(req.thread)
        const text = (req.text ?? '').trim()
        if (text === '') throw new Error('summary needs the words of the summary')
        // As of the newest line it covers: what the thread's head reads it against.
        const upTo = shown.fold.byKey.get(thread)?.last ?? Date.now()
        await this.deps.words.summary(thread, text, upTo, BY_TADE)
        return say(`summed up ${titleOf(thread, shown)}: ${firstLine(text)}`)
      }
      case 'channel': {
        const name = (req.name ?? '').trim().replace(/^#+/, '')
        const taken = shown.area.channels.concat(shown.area.archived).map((one) => one.key)
        const id = channelIdFor(
          name,
          taken.map((key) => key.slice(key.indexOf(':') + 1)),
        )
        if (id === null) throw new Error('A channel needs a name with a letter or a digit in it.')
        const asked = await this.channelAsked(req.said, name, id)
        await told('place_made', {
          place: `channel:${id}`,
          name,
          said: asked,
          // One a company's orchestrator makes is that company's.
          ...(asking === null || asking.id === TADE ? {} : { owner: asking.id }),
        })
        return say(`made the channel #${name} (channel:${id})`)
      }
      case 'rename': {
        if (req.place && !req.thread) {
          const place = this.placeOf(req.place, shown)
          if (!place.startsWith('channel:'))
            throw new Error('Only a channel is renamed: a section is its project’s.')
          const name = (req.name ?? '').trim().replace(/^#+/, '')
          if (name === '') throw new Error('A channel needs a name.')
          await this.asked(req.said, `renaming ${labelOf(place, shown)}`)
          await told('place_renamed', { place, name })
          return say(`renamed ${labelOf(place, shown)} to #${name}`)
        }
        const thread = this.threadOf(req.thread)
        const title = (req.title ?? '').trim()
        if (title === '') throw new Error('A thread needs a title.')
        await told('thread_renamed', { thread, title })
        return say(`renamed ${thread} to "${title}"`)
      }
      case 'link': {
        const thread = this.threadOf(req.thread)
        const into = this.placeOf(req.place ?? '', shown)
        await told('thread_linked', { thread, into })
        return say(`${titleOf(thread, shown)} now shows in ${labelOf(into, shown)} too`)
      }
      case 'move': {
        const thread = this.threadOf(req.thread)
        if (!thread.startsWith('topic:'))
          throw new Error(
            "Only a topic moves: a task's thread is its project's. link shows it in another place.",
          )
        const into = this.placeOf(req.place ?? '', shown)
        const from = shown.fold.byKey.get(thread)?.home ?? null
        await told('thread_moved', { thread, from, into })
        return say(`moved ${titleOf(thread, shown)} to ${labelOf(into, shown)}`)
      }
      case 'file': {
        const task = (req.task ?? '').trim()
        if (!this.deps.tasks().includes(task))
          throw new Error(
            `${task || 'no task'} is not a task here: name it by its id, like tade/fix-login`,
          )
        const into = (req.into ?? '').trim()
        if (into.startsWith('topic:')) {
          mine(into)
          if (!shown.fold.byKey.has(into)) throw new Error(`${into} is not a thread here`)
          const place = shown.fold.byKey.get(into)?.home ?? null
          await told('conversation_attached', { integration: 'tade', thread: into, place }, task)
          return say(`${task} is now in the thread ${titleOf(into, shown)}`)
        }
        const place = this.placeOf(into, shown)
        await told('thread_linked', { thread: shown.fold.threadOfTask(task), into: place })
        return say(`${task} now shows in ${labelOf(place, shown)}`)
      }
      default:
        throw new Error(
          `${req.act || 'nothing'} is not something tade_thread does: start, post, read, summary, channel, rename, link, move, file`,
        )
    }
  }

  /** A place as somebody named it — `#releases`, `channel:…`, an open project — as its key, or why not. */
  async place(named: string): Promise<PlaceKey> {
    // A person names any there is; only an orchestrator is kept to its own.
    const asking = actingAs() === null ? null : this.asking()
    return this.placeOf(named, await this.deps.threads.ready(), asking)
  }

  /** A thread a schedule is told to post in, where whoever asks may hear of it. */
  async topic(named: string): Promise<string> {
    const asking = actingAs() === null ? null : this.asking()
    await this.deps.threads.ready()
    if (asking !== null && !asking.whose.hears(asking.id, named)) throw new Error(NOT_HERS)
    return named
  }

  /** A thread's key as given, or why it is none. */
  private threadOf(key: string | undefined): ThreadKey {
    const thread = (key ?? '').trim()
    if (threadKind(thread) === null)
      throw new Error(
        `${thread || 'no thread'} is not a thread's key: task:tade/fix, topic:…, general:tade`,
      )
    return thread as ThreadKey
  }

  /** Where a thread goes that names no channel: #general, which is Tade's, or a company's own first one. */
  private ownPlace(shown: ThreadsShown): PlaceKey {
    const asking = this.asking()
    if (asking === null || asking.id === TADE) return TADE_HERE_PLACE
    const own = this.channelsOf(shown, false)[0]
    if (own === undefined)
      throw new Error(
        'You have no channel yet: make one with tade_thread channel, on their words, and start it there',
      )
    return own.key
  }

  /** The channels there are to whoever asks: its own, where there are several orchestrators. */
  private channelsOf(shown: ThreadsShown, archived = true, asking = this.asking()) {
    const all = archived ? [...shown.area.channels, ...shown.area.archived] : shown.area.channels
    return asking === null
      ? [...all]
      : all.filter((one) => asking.whose.hearsPlace(asking.id, one.key))
  }

  /** A channel as named, by id or name — channels only: a project is no place now. */
  private placeOf(named: string, shown: ThreadsShown, asking = this.asking()): PlaceKey {
    const said = named.trim().replace(/^#/, '')
    if (said === '') throw new Error('Name a channel: #general, #releases.')
    const channels = this.channelsOf(shown, true, asking)
    const channel = channels.find(
      (one) => one.key === said || one.key === `channel:${said}` || one.name === said,
    )
    if (channel) return channel.key
    // An open project's name, as an older prompt says it: #general, the project kept as its filter.
    const key = placeKey(said)
    const project = key === null ? said : key.startsWith('project:') ? key.slice(8) : null
    if (
      project !== null &&
      this.deps.projects().includes(project) &&
      asking?.whose.hearsPlace(asking.id, sectionOf(project)) !== false
    )
      return sectionOf(project)
    if (asking !== null)
      throw new Error(
        `${NOT_HERS}: your channels are ${channels.map((one) => `#${one.name}`).join(', ') || 'none yet'}`,
      )
    throw new Error(
      `${named.trim()} is no channel here: channels ${channels.map((one) => `#${one.name}`).join(', ') || 'none'}. A project is a filter on a channel, never a place.`,
    )
  }

  /**
   * The person's words making `#name` (THREADS-FLOW.md §3.4), or why not: their
   * answer to the orchestrator's own question naming it (`channelAnswer`) — a
   * yes makes it, a no or "#general" refuses it and says where the work goes
   * instead — or else a line of theirs asking for it. A bare yes names no
   * channel, so it counts only as the answer to a question that named this one.
   */
  private async channelAsked(said: string | undefined, name: string, id: string): Promise<string> {
    // A failed read refuses the channel, saying why: never read as nothing answered.
    const lines = await this.deps.log.read({
      types: [...CHANNEL_ANSWER_TYPES],
      limit: CHANNEL_LINES_LOOKED_BACK,
    })
    const answer = channelAnswer(name, id, this.saidToIt(lines))
    if (answer?.yes === true) return answer.answer
    if (answer?.yes === false)
      throw new Error(
        `they answered "${answer.answer.trim()}" to making #${name}, so it is not made: put what it was for in #general (posts place #general), and never ask again for the same channel`,
      )
    const line = await this.asked(said, `making the channel #${name}`)
    // "yes", "ok do it": an answer to something, never a request naming this channel.
    if (saysYes(line) !== null && !line.toLowerCase().includes(name.toLowerCase()))
      throw new Error(
        `"${line.trim()}" names no channel: ${CHANNEL_REACH.because}, so ask them once with tade_ask, naming #${name} and the schedule, with the options yes · put it in #general · no — their answer to that is what makes it`,
      )
    return line
  }

  /** What of these lines was said with the orchestrator asking: another's words ask nothing of it. */
  private saidToIt(lines: readonly TadeEvent[]): TadeEvent[] {
    const asking = this.asking()
    if (asking === null) return [...lines]
    const its = (one: TadeEvent) => (writtenFor(one) ?? TADE) === asking.id
    const asked = new Set(
      lines.flatMap((one) =>
        one.type === 'question_asked' && its(one) ? [String(one.detail.id)] : [],
      ),
    )
    return lines.filter((one) =>
      one.type === 'question_answered' ? asked.has(String(one.detail.id)) : its(one),
    )
  }

  /** The person's own line asking for something only they ask for, or why not. */
  private asked(said: string | undefined, what: string): Promise<string> {
    const { log } = this.deps
    return theirLine(
      { log: { ...log, read: async (filter) => this.saidToIt(await log.read(filter)) } },
      said ?? '',
      `asking for ${what}`,
      `${CHANNEL_REACH.because}: pass the line of theirs that asks for it, word for word, as said — and where they have not said one, ask them`,
    )
  }
}

/**
 * The thread a line typed now is said in: the one open in the Threads place,
 * or null — no thread open, nothing said, or a slash command, which is the
 * window's own act and never words in a thread.
 */
export function threadTyping(
  state: { side: string; threads: { thread: string | null } },
  said: string,
): string | null {
  if (said.trim() === '' || said.trimStart().startsWith('/')) return null
  return threadTypedInto(state)
}

/**
 * Where a line was said, as Tade tells the orchestrator above the person's
 * words (THREADS.md §3.4): the thread, its home and where it is linked, and
 * that the answer is filed there. Tade's sentence, never theirs.
 */
export function whereSaid(
  thread: string,
  shown: ThreadsShown | string,
  /** Which channels it may be told of; every one unless given. */
  hears: (place: string) => boolean = () => true,
): string {
  if (typeof shown === 'string')
    return `Said in the thread ${thread} (where it is homed cannot be said: ${shown}); your answer is filed there.`
  const one = shown.fold.byKey.get(thread)
  if (!one) return `Said in the thread ${thread}; your answer is filed there.`
  const [home, ...linked] = one.channels.filter(hears).map((key) => labelOf(key, shown))
  return `Said in the thread "${one.title}" (${thread}), in ${home ?? '#general'}${
    linked.length > 0 ? `, also in ${linked.join(', ')}` : ''
  }; your answer is filed there.`
}

/** A thread's title in quotes where the threads could be read, else its key. */
const titleIn = (thread: string, shown: ThreadsShown | string): string =>
  typeof shown === 'string' ? thread : titleOf(thread, shown)

function titleOf(thread: string, shown: ThreadsShown): string {
  const title = shown.fold.byKey.get(thread)?.title
  return title ? `"${title}"` : thread
}

const firstLine = (text: string): string => {
  const line = text.split('\n')[0] ?? ''
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}
