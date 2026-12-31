import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import {
  accountsOffered,
  type Config,
  catalogModelLevels,
  channelConfigId,
  channelOwners,
  modelLabel,
  type OwnerTold,
  replyTells,
  routeOfValue,
  TADE,
  TASK_SIZES,
  type ThinkingLevel,
  type ThreadModel,
  type ThreadModelTold,
  type ThreadNotify,
  threadModelOf,
  threadNotifyOf,
} from '@tade/core'
import type { ModelChoiceOut, OwnerOut, ThreadModelOut, ThreadWordIn } from '@tade/web/threads-out'
import { threadFile } from '@tade/workbench/thread-words'
import type { ThreadReadsMore } from './thread-reads.ts'

// What the window resolves for threads' second shape on `tade/1`
// (`threadModels`, design §5.4): what a thread's agent runs on and when it
// tells, out of the config as it is now and what was told of each thread
// (`threadModelOf`, `threadNotifyOf`); what a model chip may offer; and a
// thread's own words, read from its file (`thread.jsonl`) where the journal
// keeps only a line's number — so a list says what was replied and never
// "replied (line N)" (design §4.3).
//
// **A thread's file is read off the window's thread**, asynchronously and
// within a deadline, and kept by its size and when it was written: a thread
// nobody spoke in since is not read again. One that cannot be read is `null`,
// and a list says `''` for its words — what a device draws as "…".

/** How long one file may take to read: a thread's file is a few kilobytes. */
const READ_MS = 2_000

/** How many files are kept read at once: a page of threads and a few more. */
const KEPT_MOST = 400

export interface ThreadMoreDeps {
  home: string
  config(): Config
  /** What a harness thinks at, where no catalog says (`thinksAt`). */
  thinksAt(harness: string): readonly ThinkingLevel[]
  modelLevels?(): Readonly<Record<string, readonly ThinkingLevel[]>> | undefined
  /**
   * The models an account last said it has (`Workbench.modelsOf`), null for
   * the harness's own sign-in; none where its list was never read.
   */
  accountModels?(account: string | null): readonly AccountOffered[]
  /** What was told for a thread (`Places.threads`): its model and notice rule. */
  told(thread: string): { model?: ThreadModelTold; notify?: ThreadNotify } | undefined
  /** Whose the threads in a channel are, where there are several orchestrators (`threadModelOf`). */
  ownerOf?(channel: string): string | undefined
  /** The orchestrator that answers in a thread (`Threads.whose`). */
  whose?(thread: string): string
  /** Whether a model change to this thread waits for its turn's end (`ThreadModelChange`). */
  pending(thread: string): boolean
  /** A channel's mute: a muted channel tells nothing but in threads followed. */
  channelMuted(channel: string): boolean
  changeModel: ThreadReadsMore['changeModel']
  channelModelSet: ThreadReadsMore['channelModelSet']
  fileOf: ThreadReadsMore['fileOf']
  /** A topic agent's state word (`threadDoingOf`), read from memory; absent says none. */
  doingOf?: ThreadReadsMore['doingOf']
  /** What a topic's agent knows (`threadKnowsOf`); absent says none. */
  knows?: ThreadReadsMore['knows']
  /** How an agent a thread called stands (`calledStateOf`); absent says none. */
  calledState?: ThreadReadsMore['calledState']
  /** Start a topic's agent fresh (`freshThreadAgent`); absent offers none. */
  fresh?: ThreadReadsMore['fresh']
  /** Who answers new threads in a channel, said and set, and what an agent's card says (`channelStream`). */
  answersIn?: ThreadReadsMore['answersIn']
  channelAnswersSet?: ThreadReadsMore['channelAnswersSet']
  jobOf?: ThreadReadsMore['jobOf']
}

/** The pictures a device may draw: the kinds a model takes (`images.ts`). */
const PICTURE = /\.(png|jpe?g|gif|webp)$/i

/**
 * A kept file's own name and whether it is a picture, from where it is kept
 * (`web-files.ts`: `<24 hex>-<name>`): the name a device handed it over as.
 */
export function fileNamed(path: string): { name: string; picture: boolean } {
  const kept = basename(path)
  const name = kept.replace(/^[0-9a-f]{24}-/, '') || 'file'
  return { name: name.slice(0, 200), picture: PICTURE.test(name) }
}

/** One model of an account's list, as a chip offers it. */
export interface AccountOffered {
  id: string
  name: string
  thinkingLevels?: readonly ThinkingLevel[]
}

/** A resolved model as the wire says it. */
export function modelOut(resolved: ThreadModel, pending: boolean): ThreadModelOut {
  return {
    asked: resolved.asked === null ? null : resolved.asked.slice(0, 120),
    model: resolved.model === null ? null : resolved.model.slice(0, 120),
    label: resolved.label.slice(0, 40),
    account: resolved.account === null ? null : resolved.account.slice(0, 80),
    thinking: resolved.thinking,
    from: resolved.from,
    pending,
  }
}

/**
 * What a model chip offers: the three sizes, each with what it runs on, then
 * the routes named in the config, then every model the account last said it
 * has (`offered`) — at most 40 — with the thinking levels each takes where
 * its catalog, its account or its harness says.
 */
export function modelChoices(
  config: Config,
  thinksAt: (harness: string) => readonly ThinkingLevel[],
  modelLevels?: Readonly<Record<string, readonly ThinkingLevel[]>>,
  offered: readonly AccountOffered[] = [],
): ModelChoiceOut[] {
  const levels = (value: string) => {
    const route = routeOfValue(config, value)
    const catalog = catalogModelLevels(route.model, route.provider, modelLevels)
    // What the account says that model takes, where no catalog does.
    const said = route.model
      ? offered.find((one) => one.id === route.model || one.id.endsWith(`/${route.model}`))
          ?.thinkingLevels
      : undefined
    return [...(catalog?.levels ?? (said?.length ? said : thinksAt(route.harness)))].slice(0, 8)
  }
  const sizes = TASK_SIZES.map((size) => {
    const route = routeOfValue(config, size)
    const said = `${size.charAt(0).toUpperCase()}${size.slice(1)} · ${modelLabel(route.model ?? null, route.name)}`
    return { value: size, label: said.slice(0, 60), size, thinking: levels(size) }
  })
  const routes = Object.keys(config.workers.routes)
    .filter((name) => name !== 'default')
    .map((name) => {
      const route = routeOfValue(config, name)
      const said = `${name} · ${modelLabel(route.model ?? null, route.name)}`
      return {
        value: name.slice(0, 120),
        label: said.slice(0, 60),
        size: null,
        thinking: levels(name),
      }
    })
  const named = new Set([...sizes, ...routes].map((one) => one.value))
  const models = offered
    .filter((one) => one.id.length <= 120 && !named.has(one.id))
    .filter((one, at, all) => all.findIndex((other) => other.id === one.id) === at)
    .map((one) => ({
      value: one.id,
      label: one.name.slice(0, 60),
      size: null,
      thinking: levels(one.id),
    }))
  return [...sizes, ...routes, ...models].slice(0, 40)
}

/** A thread file's lines, a torn one skipped: the reader `thread-words.ts` keeps, said again for a read with a deadline. */
function linesOf(text: string): ThreadWordIn[] {
  const out: ThreadWordIn[] = []
  for (const one of text.split('\n')) {
    if (one.trim() === '') continue
    try {
      const line = JSON.parse(one) as Record<string, unknown>
      if (typeof line.n !== 'number' || typeof line.text !== 'string') continue
      out.push({
        n: line.n,
        at: typeof line.at === 'string' ? line.at : '',
        author: typeof line.author === 'string' ? line.author : '',
        text: line.text,
      })
    } catch (cause) {
      if (!(cause instanceof SyntaxError)) throw cause
    }
  }
  return out
}

export class ThreadMore implements ThreadReadsMore {
  private readonly deps: ThreadMoreDeps
  /** Each thread's file as last read, with its length then: read again only once it grew. */
  private readonly files = new Map<string, { size: number; lines: ThreadWordIn[] | null }>()

  readonly doingOf?: ThreadReadsMore['doingOf']
  readonly knows?: ThreadReadsMore['knows']
  readonly fresh?: ThreadReadsMore['fresh']
  readonly calledState?: ThreadReadsMore['calledState']
  readonly answersIn?: ThreadReadsMore['answersIn']
  readonly channelAnswersSet?: ThreadReadsMore['channelAnswersSet']
  readonly jobOf?: ThreadReadsMore['jobOf']

  constructor(deps: ThreadMoreDeps) {
    this.deps = deps
    if (deps.doingOf) this.doingOf = deps.doingOf
    if (deps.knows) this.knows = deps.knows
    if (deps.calledState) this.calledState = deps.calledState
    if (deps.fresh) this.fresh = deps.fresh
    if (deps.answersIn) this.answersIn = deps.answersIn
    if (deps.channelAnswersSet) this.channelAnswersSet = deps.channelAnswersSet
    if (deps.jobOf) this.jobOf = deps.jobOf
  }

  modelOf(thread: { key: string; home: string; model?: unknown }): ThreadModelOut | null {
    const told = this.deps.told(thread.key)?.model
    return modelOut(
      threadModelOf(this.deps.config(), thread.home, told, this.deps.ownerOf?.(thread.home)),
      this.deps.pending(thread.key),
    )
  }

  channelModel(channel: string): ThreadModelOut {
    return modelOut(
      threadModelOf(this.deps.config(), channel, undefined, this.deps.ownerOf?.(channel)),
      false,
    )
  }

  everyModel(): ThreadModelOut {
    return modelOut(threadModelOf(this.deps.config(), null), false)
  }

  choices(): { models: ModelChoiceOut[]; accounts: string[] } {
    const config = this.deps.config()
    const every = threadModelOf(config, null)
    const harness = every.route.harness
    return {
      // The account every thread runs as where nothing says otherwise: its own list.
      models: modelChoices(
        config,
        (one) => this.deps.thinksAt(one),
        this.deps.modelLevels?.(),
        this.deps.accountModels?.(every.account) ?? [],
      ),
      accounts: accountsOffered(config, harness)
        .map((one) => one.slice(0, 80))
        .slice(0, 16),
    }
  }

  owners(told: Iterable<OwnerTold>): OwnerOut[] | null {
    const config = this.deps.config()
    const owners = channelOwners(config, told)
    if (owners === null) return null
    const harness = threadModelOf(config, null).route.harness
    return owners.slice(0, 64).map((one) => ({
      ...one,
      name: one.name.slice(0, 120),
      // Its company's own, and for Tade's those of nobody's company: no other may carry its threads.
      accounts: one.gone
        ? []
        : accountsOffered(config, harness, one.id === TADE ? null : one.id)
            .map((name) => name.slice(0, 80))
            .slice(0, 16),
    }))
  }

  whose(thread: string): string {
    return this.deps.whose?.(thread) ?? TADE
  }

  notifyOf(thread: { key: string; home: string; muted: boolean; followed: boolean }): ThreadNotify {
    return this.notifyAt(thread, thread.key)
  }

  /** The thread's own notice rule is read from what was told of it, by its key. */
  notifyAt(
    thread: { home: string; muted: boolean; followed: boolean },
    key: string | undefined,
  ): ThreadNotify {
    const told = key === undefined ? undefined : this.deps.told(key)?.notify
    return threadNotifyOf(
      this.deps.config(),
      { ...thread, ...(told ? { notify: told } : {}) },
      { muted: this.deps.channelMuted(thread.home) },
    ).notify
  }

  channelNotify(channel: string): ThreadNotify {
    const id = channelConfigId(channel)
    const config = this.deps.config()
    const own = id === null ? undefined : config.channels[id]?.notify
    return own ?? config.threads.notify ?? 'all'
  }

  words(thread: string): readonly ThreadWordIn[] | null | undefined {
    const held = this.files.get(thread)
    return held === undefined ? undefined : held.lines
  }

  async readWords(threads: readonly string[]): Promise<void> {
    for (const thread of threads) {
      let text: string
      try {
        text = await readFile(threadFile(this.deps.home, thread as never), {
          encoding: 'utf8',
          signal: AbortSignal.timeout(READ_MS),
        })
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        // Never written in: no words, which is not a file that could not be read.
        this.files.set(thread, { size: 0, lines: code === 'ENOENT' ? [] : null })
        continue
      }
      const held = this.files.get(thread)
      if (held !== undefined && held.size === text.length && held.lines !== null) continue
      this.files.delete(thread)
      this.files.set(thread, { size: text.length, lines: linesOf(text) })
      while (this.files.size > KEPT_MOST) {
        const oldest = this.files.keys().next().value
        if (oldest === undefined) break
        this.files.delete(oldest)
      }
    }
  }

  changeModel(...args: Parameters<ThreadReadsMore['changeModel']>) {
    return this.deps.changeModel(...args)
  }

  channelModelSet(...args: Parameters<ThreadReadsMore['channelModelSet']>) {
    return this.deps.channelModelSet(...args)
  }

  fileOf(...args: Parameters<ThreadReadsMore['fileOf']>) {
    return this.deps.fileOf(...args)
  }
}

/** A thread as the reply notice reads it, out of the fold. */
export interface RepliedIn {
  key: string
  home: string
  title: string
  muted: boolean
  followed: boolean
  lines: readonly { at: number; by: string; kind: string; says: string; n?: number }[]
}

/**
 * Each thread's newest reply — words its agent or Tade said — and whether it
 * tells (design §7.1, D6: `threadNotifyOf` then `replyTells`), for the push
 * beat's `repliedBetween`. A reply's words are read from its thread's file
 * where the journal keeps only its number; `''` where they could not be.
 */
export function repliedNowOf(
  threads: readonly RepliedIn[],
  facts: {
    config: Config
    told(thread: string): { notify?: ThreadNotify } | undefined
    channelMuted(channel: string): boolean
    channelName(channel: string): string
    /** Whether the person is looking at it now. */
    open(thread: string): boolean
    wordsAt(thread: string, n: number): string | null
  },
): {
  thread: string
  repliedAt: number
  tells: boolean
  open: boolean
  title: string
  channel: string
  says: string
}[] {
  const out = []
  for (const one of threads) {
    const reply = one.lines.findLast(
      (line) => line.kind === 'said' && (line.by === 'agent' || line.by === 'orchestrator'),
    )
    if (reply === undefined) continue
    const told = facts.told(one.key)?.notify
    const answer = threadNotifyOf(
      facts.config,
      {
        home: one.home,
        muted: one.muted,
        followed: one.followed,
        ...(told ? { notify: told } : {}),
      },
      { muted: facts.channelMuted(one.home) },
    )
    const says =
      reply.says !== '' || reply.n === undefined
        ? reply.says
        : (facts.wordsAt(one.key, reply.n) ?? '')
    out.push({
      thread: one.key,
      repliedAt: reply.at,
      tells: replyTells(answer, one),
      open: facts.open(one.key),
      title: one.title,
      channel: one.home.startsWith('channel:') ? `#${facts.channelName(one.home)}` : '',
      says,
    })
  }
  return out
}
