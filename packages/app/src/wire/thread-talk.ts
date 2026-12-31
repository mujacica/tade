import { randomUUID } from 'node:crypto'
import {
  CHANNEL_REACH,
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
  type ThreadKey,
  threadAgentOf,
  threadKind,
  whyPlainly,
  writtenFor,
} from '@tade/core'
import type { SkillSaid } from '@tade/harnesses-core'
import { ThreadAgentNotStarted, theirLine } from '@tade/workbench'
import { actingAs } from '@tade/workbench/acting-as'
import type { ThreadWords } from '@tade/workbench/thread-words'
import { threadTypedInto } from '../model.ts'
import { addressed } from '../router.ts'
import { oldChatOfThread, type Threads, type ThreadsShown } from './threads.ts'

// The orchestrator in threads (THREADS.md §3.4, §8 row 1.4), from the window:
// what the person types in a thread, and what `tade_thread` asks for.
//
// **A line typed in a thread goes to whom it names** (`addressed`, row 1.6): a
// leading `@tade` the orchestrator, a leading `@<task>` that agent — from any
// thread, a channel too — and otherwise a task's own thread steers its agent
// and every other thread talks to the orchestrator. The person's words are a
// `said` line with the thread and their line `n` (`ThreadWords.say`); the
// orchestrator is told where they were said, above the words and as Tade's
// sentence (`whereSaid`), and its answer is filed back in the same thread as
// a `said_back` (`ThreadWords.reply`). There is still one conversation: the
// strip draws both, and marks the answer with where it went (`↳`).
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
  /** The tasks known here, by id: what `@<task>` may name, and what `file` may file. */
  tasks(): readonly string[]
  /** The projects open here: a place named by a project's name is its section. */
  projects(): readonly string[]
  /** Steer an agent here, as Send does (`Agents.tellReopening`); throws what that throws. */
  steer(task: string, words: string, skill?: SkillSaid): Promise<string>
  /**
   * Ask the thread's orchestrator, `above` its words as Tade's, in a turn of its own
   * (`Orchestrator.askAlone`), with the files that went with them by path, and hand back its
   * answer however long that takes. Throws, in words, where nothing answered.
   */
  ask(
    words: string,
    above: string,
    thread: string,
    skill?: SkillSaid,
    files?: readonly string[],
    /** Told as its turn begins, which is after every turn before it. */
    began?: () => void,
  ): Promise<string>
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
   * after it ran, or null where it never had one. Absent, a topic's bare line
   * is the orchestrator's, as it was before topics had agents.
   */
  agentIn?(thread: string): Promise<'running' | 'stopped' | null>
  /**
   * Bring a chat from before threads back in its thread, under its old id
   * (`bringBackOldChat`), where it is not running: what was done, in words for
   * the thread, or null where it was running already. Absent, a line to one is
   * steered as any task's.
   */
  bringBackChat?(task: string): Promise<{ said: string; resumed: boolean } | null>
  /** Whose the threads are, where there are several orchestrators; absent or null, there is one. */
  whose?(): ThreadsWhose | null
}

/** Whose each thread and channel is, for what one orchestrator is asked, told and may do. */
export interface ThreadsWhose {
  /** Whose a thread is, by id, and what that one is called. */
  of(thread: string): { id: string; name: string }
  /** Why nobody can answer in a thread, or null: its channel's owner is no company here any more. */
  nobody(thread: string): string | null
  hears(id: string, thread: string): boolean
  hearsPlace(id: string, place: string): boolean
}

/** Said of a thread or a channel that is not the asking orchestrator's, whether or not there is one. */
const NOT_HERS = 'there is no such thing here'

/**
 * What a thread the person started from the lower pane is called until its
 * first line names it (`wire/thread-tab.ts`).
 */
export const UNNAMED_THREAD = 'New thread'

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

export class ThreadTalk {
  private readonly deps: ThreadTalkDeps

  constructor(deps: ThreadTalkDeps) {
    this.deps = deps
  }

  /**
   * A line the person typed in `thread`: to the agent it names or the thread
   * is, or to the orchestrator with where it was said, its answer filed back
   * in the thread. Resolves once it has been handed on and, for the
   * orchestrator, answered; what went wrong is thrown in words.
   */
  async typed(
    thread: string,
    line: string,
    /** A paired device of the person's it was typed on (`thread-reads.ts`), and the act's key. */
    from?: { device: string; key: string },
    /** The skill the line calls (`slash-skills.ts`), which goes with it to whoever it is for. */
    skill?: SkillSaid,
    /** What a device handed over with it: on its `said` line by id, and to whoever it is for. */
    files: readonly SaidWithFile[] = [],
  ): Promise<{ to: 'tade' | string; answer?: string }> {
    if (threadKind(thread) === null) throw new Error(`${thread} is not a thread`)
    const addressedTo = addressed(line, thread, this.deps.tasks())
    const to = addressedTo.to
    if (addressedTo.text === '') throw new Error('Say something after the mention.')
    const named = files.map(({ id, name, picture }) => ({ id, name, picture }))
    await this.deps.words.say(
      thread,
      line.trim(),
      from === undefined
        ? { key: randomUUID(), surface: 'tade', files: named }
        : { key: from.key, surface: 'device', author: `device ${from.device}`, files: named },
    )
    await this.named(thread, addressedTo.text)
    // An agent is steered with words, so it is told where each picture is kept: it reads them there.
    const text =
      files.length === 0
        ? addressedTo.text
        : `${addressedTo.text}\n\n(${files.length === 1 ? 'A picture went' : `${files.length} pictures went`} with this: ${files.map((one) => one.path).join(', ')})`
    if (to.to === 'agent') {
      // A chat from before threads, typed to in its own thread: brought back
      // first under its old id, and what that was — its conversation carried
      // on, or a new one — said in the thread before the words reach it.
      if (oldChatOfThread(thread) === to.task) await this.bringBackChat(thread)
      await this.deps.steer(to.task, text, skill)
      return { to: to.task }
    }
    // A bare line in a topic with an agent of its own steers it, as a task's
    // thread steers its task's — bringing it back on its conversation first
    // where it stopped (THREADS-FLOW.md §4.4). `@tade` still asks Tade.
    const own = mentionsTade(line) ? null : threadAgentOf(thread)
    const standing = own && this.deps.agentIn ? await this.deps.agentIn(thread) : null
    if (own !== null && standing !== null) {
      // One that cannot come back says why in the thread, and its orchestrator answers instead.
      const back =
        standing !== 'stopped' ||
        (await this.deps.startAgent(thread, this.instead(thread)).then(
          () => true,
          (err: unknown) => {
            if (err instanceof ThreadAgentNotStarted) return false
            throw err
          },
        ))
      if (back) {
        if (standing === 'stopped')
          this.deps.said(
            `brought ${own} back on its conversation, to tell it what you said`,
            thread,
          )
        await this.deps.steer(own, text, skill)
        return { to: own }
      }
    }
    const answer = await this.answered(
      thread,
      addressedTo.text,
      from,
      skill,
      files.map((one) => one.path),
    )
    return { to: 'tade', answer }
  }

  /** Who answers in a thread where its own agent cannot, as that is said in it. Nothing where nobody can. */
  instead(thread: string): { instead?: string } {
    const whose = this.deps.whose?.() ?? null
    return whose === null || whose.nobody(thread) !== null ? {} : { instead: whose.of(thread).name }
  }

  /**
   * The words a thread began with, answered by its orchestrator because its own agent did not
   * start (`ThreadAgentNotStarted`): said there already, and why the agent is not there too, so
   * they are asked once and answered once.
   */
  async answerInstead(
    thread: string,
    words: string,
    files: readonly string[] = [],
  ): Promise<string> {
    return this.answered(thread, words, undefined, undefined, files)
  }

  /**
   * Ask whoever's the thread is, told where the words were said, and file the answer there.
   * Where nobody answered, the thread says why, and nothing is filed as an answer.
   */
  private async answered(
    thread: string,
    words: string,
    from?: { device: string },
    skill?: SkillSaid,
    files: readonly string[] = [],
  ): Promise<string> {
    const whose = this.deps.whose?.() ?? null
    const trouble = async (why: string, says: string) => {
      const at = whose === null ? {} : { with: whose.of(thread).id }
      await this.deps.threads.told('thread_trouble', { thread, why, says, ...at }, 'tade')
    }
    const nobody = whose?.nobody(thread) ?? null
    if (nobody !== null) {
      await trouble(nobody, nobody)
      return ''
    }
    // Where it was said goes above their words either way; threads that could not be read are said so.
    const shown = await this.deps.threads.ready().then(
      (one) => one,
      (err: unknown) => (err instanceof Error ? err.message : String(err)),
    )
    // From a phone of theirs: their own words, said so above them as Tade's line (`cameFromAway`).
    const where = this.whereSaid(thread, shown)
    const above =
      from === undefined
        ? where
        : `${cameFromAway({ how: 'owner', device: from.device, theirs: true })}\n\n${where}`
    let answer: string
    try {
      answer = await this.deps.ask(words, above, thread, skill, files)
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      const name = whose?.of(thread).name ?? 'Tade'
      await trouble(why, `${name} could not answer: ${whyPlainly(why)}`)
      return ''
    }
    if (answer.trim() !== '') await this.deps.words.reply(thread, answer, BY_TADE)
    return answer
  }

  /** Where a line was said, naming only the channels its orchestrator may hear of. */
  private whereSaid(thread: string, shown: ThreadsShown | string): string {
    const whose = this.deps.whose?.() ?? null
    if (whose === null) return whereSaid(thread, shown)
    const { id } = whose.of(thread)
    return whereSaid(thread, shown, (place) => whose.hearsPlace(id, place))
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
      `${this.whereSaid(key, shown).replace(/; your answer is filed there\.$/, '.')} They asked for a summary of it: read it and file one with tade_thread summary, thread ${key} — a few lines, beside its words, never in place of one.`,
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
          `${req.act || 'nothing'} is not something tade_thread does: start, post, summary, channel, rename, link, move, file`,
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

/** Whether a line begins by naming Tade: `@tade …` is the orchestrator's wherever it is typed. */
function mentionsTade(line: string): boolean {
  return /^\s*@tade(?:[\s.,:;]|$)/i.test(line)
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

/** A channel's name as somebody reads it: `#releases`. */
function labelOf(key: string, shown: ThreadsShown): string {
  const all = [...shown.area.channels, ...shown.area.archived]
  const known = all.find((one) => one.key === key)
  return known ? `#${known.name}` : `#${key.slice(key.indexOf(':') + 1)}`
}

function titleOf(thread: string, shown: ThreadsShown): string {
  const title = shown.fold.byKey.get(thread)?.title
  return title ? `"${title}"` : thread
}

const firstLine = (text: string): string => {
  const line = text.split('\n')[0] ?? ''
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}
