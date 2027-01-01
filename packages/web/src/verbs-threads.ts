import type { CatchUpAct } from '@tade/core/pure'
import { z } from 'zod'
import { type From, NotOffered, type Outcome, type WebActing } from './acting.ts'
import { FILE_ID, FILES_BOUND } from './asking.ts'
import type { Scope } from './surface.ts'
import type { Asked, Reading, Verb } from './verbs.ts'

// The verbs about threads and channels (THREADS.md §7.6, THREADS-FLOW.md
// §7.3), in the shape every other verb has: a closed body, this machine as the
// target, the state it expects, and a closure that reaches one method. Pure,
// like `verbs.ts`.
//
// **Each is the act a button is in the window**, written as the window's own
// told line (`Threads.told`, as `device <id>`), so a press on a phone and one
// at the keyboard leave the same line. `was` is the thread's or the channel's
// `rev` as drawn (`threads-out.ts`); a `start` and a `make` assume nothing of
// anything that exists, so theirs is not compared. Words in a thread are a
// `say` on its conversation (`thread:<key>`), never a verb.
//
// **Channels only** (Amir, 28 Dec): a place is a channel, `channel:<id>`.
//
// What a machine does not hold — a server's own Tade until its threads are
// built — has no method here, and is `not_offered`, never a silent yes.

const KEY = /^[A-Za-z0-9_-]{8,64}$/
const Common = {
  machine: z.literal('here'),
  was: z.string().min(1).max(64),
  key: z.string().regex(KEY),
  rev: z.int().nonnegative(),
}

/** Said again from `@tade/protocol`'s `threads.ts`: this package does not import it. */
const THREAD_KINDS = 'task|effort|finding|review|run|asked|topic|general'
const ThreadKey = z
  .string()
  .max(232)
  .regex(new RegExp(`^(?:${THREAD_KINDS}):[!-~]{1,224}$`))
const Channel = z.string().regex(/^channel:[a-z0-9][a-z0-9-]{0,47}$/)

export const THREAD_CHANGES = [
  'start',
  'rename',
  'move',
  'link',
  'unlink',
  'pin',
  'unpin',
  'follow',
  'unfollow',
  'mute',
  'unmute',
  'archive',
  'restore',
  'seen',
  'model',
  'notify',
  'with',
  'retry',
] as const
export const CHANNEL_CHANGES = [
  'make',
  'rename',
  'owner',
  'archive',
  'restore',
  'pin',
  'unpin',
  'mute',
  'unmute',
  'follow',
  'unfollow',
] as const
export const THREAD_AGENT_CHANGES = ['start', 'stop', 'fresh'] as const

/** When a thread tells the person a reply came (`thread_notify`), and `''` as its channel. */
export const THREAD_NOTIFY_TOLD = ['', 'all', 'asks', 'none'] as const

/** A model, an account or a thinking level, as typed: no spaces at its ends, nothing a terminal reads. */
const Said = (most: number) =>
  z
    .string()
    .max(most)
    .regex(/^[\w./:@[\]-]*$/)

/** Who answers a new thread in a channel, and `''` as every thread. */
export const CHANNEL_ANSWERS_TOLD = ['', 'orchestrator', 'agent', 'nobody'] as const

/** Who answers in a thread: the channel's orchestrator, its own agent, nobody, or a task's agent. */
const Answerer = z.union([
  z.enum(['orchestrator', 'agent', 'nobody']),
  z
    .string()
    .max(240)
    .regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/),
])

/** What a thread may begin with. */
const START_MOST = 8_000

const ThreadBody = z
  .strictObject({
    ...Common,
    change: z.enum(THREAD_CHANGES),
    /** Empty only for `start`, which names its channel in `channel`. */
    thread: z.union([z.literal(''), ThreadKey]),
    /** `start`: where; `move`, `link`, `unlink`: which channel. */
    channel: z.union([z.literal(''), Channel]).default(''),
    /** `start`: what it begins with, or nothing. */
    text: z.string().max(START_MOST).default(''),
    /** `start`, `rename`: its title — for `start`, its first words where none is given. */
    title: z
      .string()
      .max(300)
      .regex(/^[^\p{Cc}]*$/u)
      .default(''),
    /** `start`: with its own agent, told `text` first (design §3.1). */
    agent: z.boolean().default(true),
    /** `start`, `model`: a size, a route or a model id; `''` as its channel. */
    model: Said(120).default(''),
    /** `start`, `model`: an account's name; `''` as its channel. */
    account: Said(80).default(''),
    /** `start`, `model`: a thinking level; `''` as its channel. */
    thinking: Said(40).default(''),
    /** `start`: what went with its words, by the ids `/api/ask/file` gave. */
    files: z.array(z.string().regex(FILE_ID)).min(1).max(FILES_BOUND).optional(),
    /** `notify`: every reply, only when it asks, never (muted), or `''` as its channel. */
    notify: z.enum(THREAD_NOTIFY_TOLD).optional(),
    /** An older device's: who was to answer. Refused in words but for `nobody`: a message says it now. */
    with: Answerer.optional(),
    /** `start`: whom its words ask, by id: exactly these, and nobody where it is empty. */
    to: z.array(z.string().min(1).max(240)).max(4).optional(),
    /** `retry`: the line that asked, by its seq; left out, every one that failed. */
    answers: z.int().nonnegative().optional(),
  })
  .refine((body) =>
    body.change === 'with'
      ? body.with !== undefined
      : body.with === undefined || (body.change === 'start' && !body.with.includes('/')),
  )
  .refine((body) => body.change === 'start' || body.to === undefined)
  .refine((body) => body.change === 'retry' || body.answers === undefined)
  .refine((body) => (body.change === 'start') === (body.thread === ''))
  .refine((body) => body.change !== 'rename' || body.title.trim() !== '')
  .refine((body) => body.change !== 'start' || body.title.trim() !== '' || body.text.trim() !== '')
  .refine((body) => body.change === 'start' || body.files === undefined)
  .refine(
    (body) =>
      ['start', 'model'].includes(body.change) ||
      (body.model === '' && body.account === '' && body.thinking === ''),
  )
  .refine(
    (body) => ['start', 'move', 'link', 'unlink'].includes(body.change) === (body.channel !== ''),
  )
  .refine((body) => body.change !== 'move' || body.thread.startsWith('topic:'))
  .refine((body) => (body.change === 'notify') === (body.notify !== undefined))

/** What a new thread in a channel runs on: three settings, `''` each as every thread. */
const ChannelModelBody = z.strictObject({
  ...Common,
  channel: Channel,
  model: Said(120),
  account: Said(80),
  thinking: Said(40),
})

/** An older device's `channelanswers`: refused in words, since a message says who answers it. */
const ChannelAnswersBody = z.strictObject({
  ...Common,
  channel: Channel,
  answers: z.enum(CHANNEL_ANSWERS_TOLD),
})

const Rule = z.strictObject({
  kind: z.enum(['task', 'finding', 'review', 'effort']),
  projects: z.array(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,99}$/)).max(32),
  match: z.string().max(200).nullable(),
})

const ChannelBody = z
  .strictObject({
    ...Common,
    change: z.enum(CHANNEL_CHANGES),
    /** Empty only for `make`, which names it in `name`. Never `place`, which names a machine on the rail. */
    channel: z.union([z.literal(''), Channel]),
    /** `make`, `rename`: its name, without the `#`. */
    name: z
      .string()
      .max(120)
      .regex(/^[^\p{Cc}]*$/u)
      .default(''),
    /** `follow`, `unfollow`: the rule. */
    rule: Rule.optional(),
    /** `make`, `owner`: the orchestrator it belongs to, `@tade` or a company's group. Left out of a `make`, Tade's. */
    owner: z
      .string()
      .regex(/^[^\p{Cc}]{1,64}$/u)
      .optional(),
  })
  .refine((body) => (body.change === 'make') === (body.channel === ''))
  .refine((body) => !['make', 'rename'].includes(body.change) || body.name.trim() !== '')
  .refine((body) => ['follow', 'unfollow'].includes(body.change) === (body.rule !== undefined))
  .refine((body) =>
    body.change === 'owner'
      ? body.owner !== undefined
      : body.change === 'make' || body.owner === undefined,
  )

const ThreadAgentBody = z.strictObject({
  ...Common,
  change: z.enum(THREAD_AGENT_CHANGES),
  /** A topic's key: only a topic has an agent of its own. */
  thread: ThreadKey.refine((key) => key.startsWith('topic:')),
  /** `start`: what it is told first, or nothing — the person's words, as `steer`'s `said` is. */
  said: z.string().max(8_000).default(''),
})

/** What is new, answered: each by the line the device was told, never by what has come since. */
const CatchUpBody = z
  .strictObject({
    ...Common,
    change: z.enum(['read', 'keep', 'all', 'undo']),
    thread: z.union([z.literal(''), ThreadKey]).default(''),
    line: z.int().nonnegative().optional(),
    id: z.string().regex(KEY).optional(),
  })
  .refine((body) => ['read', 'keep'].includes(body.change) === (body.thread !== ''))
  .refine((body) => (body.change === 'undo') === (body.line === undefined))
  .refine((body) => ['all', 'undo'].includes(body.change) === (body.id !== undefined))

/** The answer as `@tade/core` takes it; null only for a body its refinements already refused. */
function catchUpActOf(body: z.infer<typeof CatchUpBody>): CatchUpAct | null {
  const { change, thread, line, id } = body
  if (change === 'undo') return id === undefined ? null : { act: 'undo', id }
  if (line === undefined) return null
  if (change === 'read') return { act: 'read', thread, upTo: line }
  if (change === 'keep') return { act: 'keep', thread, from: line }
  return id === undefined ? null : { act: 'all', upTo: line, id }
}

export type ThreadCall = Omit<z.infer<typeof ThreadBody>, 'machine' | 'key' | 'rev'>
export type ChannelCall = Omit<z.infer<typeof ChannelBody>, 'machine' | 'key' | 'rev'>
export type ThreadAgentCall = Omit<z.infer<typeof ThreadAgentBody>, 'machine' | 'key' | 'rev'>
export type ChannelAnswersCall = Omit<z.infer<typeof ChannelAnswersBody>, 'machine' | 'key' | 'rev'>
export type ChannelModelCall = Omit<z.infer<typeof ChannelModelBody>, 'machine' | 'key' | 'rev'>

/**
 * What a machine that holds threads adds to its acting half: each optional, so
 * one that holds none — a Server's own Tade until its threads are built —
 * refuses them as `not_offered` rather than pretending.
 */
export interface ThreadActing {
  thread?(call: ThreadCall, from: From): Promise<Outcome>
  channel?(call: ChannelCall, from: From): Promise<Outcome>
  threadagent?(call: ThreadAgentCall, from: From): Promise<Outcome>
  channelmodel?(call: ChannelModelCall, from: From): Promise<Outcome>
  channelanswers?(call: ChannelAnswersCall, from: From): Promise<Outcome>
  catchup?(act: CatchUpAct, from: From): Promise<Outcome>
}

/** Why a machine took no thread verb: it holds no threads a device may change. */
export const NO_THREAD_ACTS = 'this machine keeps no threads a device may change'

function verbOf<T extends { was: string; key: string; rev: number }>(spec: {
  name: string
  needs: Scope
  about: string
  body: z.ZodType<T>
  fields: (call: T) => Record<string, unknown>
  said: (call: T) => string
  run: (call: T) => Asked['run']
}): Verb {
  return {
    name: spec.name,
    needs: spec.needs,
    about: spec.about,
    on: 'machine',
    read(sent): Reading {
      const got = spec.body.safeParse(sent)
      if (!got.success) return { ok: false }
      const call = got.data
      return {
        ok: true,
        asked: {
          verb: spec.name,
          task: '',
          project: '',
          machine: true,
          was: call.was,
          key: call.key,
          rev: call.rev,
          payload: JSON.stringify(spec.fields(call)),
          said: spec.said(call),
          run: spec.run(call),
        },
      }
    },
  }
}

const reach = <K extends keyof ThreadActing>(
  acting: WebActing,
  name: K,
): NonNullable<ThreadActing[K]> => {
  const one = (acting as WebActing & ThreadActing)[name]
  if (typeof one !== 'function') throw new NotOffered(NO_THREAD_ACTS)
  return one.bind(acting) as NonNullable<ThreadActing[K]>
}

const THREAD_SAID: Record<(typeof THREAD_CHANGES)[number], string> = {
  start: 'started a thread',
  rename: 'renamed a thread',
  move: 'moved a thread',
  link: 'showed a thread in a channel',
  unlink: 'took a thread out of a channel',
  pin: 'pinned a thread',
  unpin: 'unpinned a thread',
  follow: 'followed a thread',
  unfollow: 'stopped following a thread',
  mute: 'muted a thread',
  unmute: 'unmuted a thread',
  archive: 'archived a thread',
  restore: 'brought a thread back',
  seen: 'looked at a thread',
  model: 'chose what a thread runs on',
  notify: 'chose when a thread tells you it replied',
  with: 'chose who answers in a thread',
  retry: 'asked again in a thread',
}

/**
 * What a thread's own buttons do, and a topic started in a channel. `steer`:
 * it changes where things are drawn and what is followed, never what work does.
 */
export const THREAD: Verb = verbOf({
  name: 'thread',
  needs: 'steer',
  about: 'start a thread in a channel, or pin, mute, follow, move, link or archive one',
  body: ThreadBody,
  fields: ({
    change,
    thread,
    channel,
    text,
    title,
    agent,
    model,
    account,
    thinking,
    files,
    notify,
    with: answerer,
    to,
    answers,
  }) => ({
    change,
    thread,
    channel,
    text,
    title,
    agent,
    model,
    account,
    thinking,
    files: files ?? null,
    notify: notify ?? null,
    with: answerer ?? null,
    to: to ?? null,
    answers: answers ?? null,
  }),
  said: ({ change }) => THREAD_SAID[change],
  run:
    ({ key: _key, rev: _rev, machine: _machine, ...call }): Asked['run'] =>
    (acting, from) =>
      reach(acting, 'thread')(call, from),
})

const CHANNEL_SAID: Record<(typeof CHANNEL_CHANGES)[number], string> = {
  make: 'made a channel',
  rename: 'renamed a channel',
  owner: 'said whose a channel is',
  archive: 'archived a channel',
  restore: 'brought a channel back',
  pin: 'pinned a channel',
  unpin: 'unpinned a channel',
  mute: 'muted a channel',
  unmute: 'unmuted a channel',
  follow: 'had a channel follow threads',
  unfollow: 'had a channel stop following threads',
}

/**
 * A channel made, renamed, archived, pinned, muted or following: `steer`, as
 * the thread's own are — it changes where things are drawn, and never what work does.
 */
export const CHANNEL: Verb = verbOf({
  name: 'channel',
  needs: 'steer',
  about:
    'make, rename, archive, pin or mute a channel, or say whose it is and which threads it follows',
  body: ChannelBody,
  fields: ({ change, channel, name, rule, owner }) => ({
    change,
    channel,
    name,
    rule: rule ?? null,
    owner: owner ?? null,
  }),
  said: ({ change }) => CHANNEL_SAID[change],
  run:
    ({ was, change, channel, name, rule, owner }): Asked['run'] =>
    (acting, from) =>
      reach(acting, 'channel')(
        {
          was,
          change,
          channel,
          name,
          ...(rule ? { rule } : {}),
          ...(owner === undefined ? {} : { owner }),
        },
        from,
      ),
})

/**
 * A topic's own agent started — or brought back on its conversation — or
 * stopped (THREADS-FLOW.md §7.3): `agents`, as starting and stopping any agent
 * is, because one costs like any agent.
 */
export const THREAD_AGENT: Verb = verbOf({
  name: 'threadagent',
  needs: 'agents',
  about:
    'start a thread’s own agent, or bring back the one it had, stop it, or start it fresh told only the thread',
  body: ThreadAgentBody,
  fields: ({ change, thread, said }) => ({ change, thread, said }),
  said: ({ change }) =>
    change === 'start'
      ? 'started a thread’s agent'
      : change === 'fresh'
        ? 'started a thread’s agent fresh'
        : 'stopped a thread’s agent',
  run:
    ({ was, change, thread, said }): Asked['run'] =>
    (acting, from) =>
      reach(acting, 'threadagent')({ was, change, thread, said }, from),
})

/**
 * What a new thread in a channel runs on (`channels.<id>.model`, `.account`,
 * `.thinking`): a setting, so at the `projects` scope the `set` verb has, and
 * written through the one path settings are written by.
 */
export const CHANNEL_MODEL: Verb = verbOf({
  name: 'channelmodel',
  needs: 'projects',
  about: 'choose what new threads in a channel run on: a setting',
  body: ChannelModelBody,
  fields: ({ channel, model, account, thinking }) => ({ channel, model, account, thinking }),
  said: () => 'chose what a channel’s threads run on',
  run:
    ({ was, channel, model, account, thinking }): Asked['run'] =>
    (acting, from) =>
      reach(acting, 'channelmodel')({ was, channel, model, account, thinking }, from),
})

/** Who answers a new thread in a channel, as an older device may still ask: there is no such setting now. */
export const CHANNEL_ANSWERS: Verb = verbOf({
  name: 'channelanswers',
  needs: 'projects',
  about: 'refused: a message says who it asks',
  body: ChannelAnswersBody,
  fields: ({ channel, answers }) => ({ channel, answers }),
  said: () => 'chose who answers in a channel',
  run:
    ({ was, channel, answers }): Asked['run'] =>
    (acting, from) =>
      reach(acting, 'channelanswers')({ was, channel, answers }, from),
})

const CATCH_UP_SAID = {
  read: 'marked a thread read',
  keep: 'kept a thread unread',
  all: 'marked every thread read',
  undo: 'took back marking every thread read',
} as const

/** What is new in the threads, marked read or kept unread: `steer`, as following and muting one are. */
export const CATCH_UP: Verb = verbOf({
  name: 'catchup',
  needs: 'steer',
  about: 'mark what is new in threads read, or keep it unread',
  body: CatchUpBody,
  fields: ({ change, thread, line, id }) => ({
    change,
    thread,
    line: line ?? null,
    id: id ?? null,
  }),
  said: ({ change }) => CATCH_UP_SAID[change],
  run:
    (call): Asked['run'] =>
    async (acting, from) => {
      const act = catchUpActOf(call)
      if (act === null) throw new NotOffered(NO_THREAD_ACTS)
      return reach(acting, 'catchup')(act, from)
    },
})

export const THREAD_VERBS: readonly Verb[] = [
  THREAD,
  CHANNEL,
  THREAD_AGENT,
  CHANNEL_MODEL,
  CHANNEL_ANSWERS,
  CATCH_UP,
]
