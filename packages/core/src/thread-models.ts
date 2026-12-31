import { OWN_SIGN_IN, signsInAs } from './borrows.ts'
import { accountsOfCompany } from './companies.ts'
import {
  type ChannelAnswers,
  type ChannelConfig,
  type Config,
  THREAD_ARCHIVE_DAYS,
} from './config.ts'
import { sendRefused } from './links.ts'
import type { PlaceChannel, ThreadModelTold, ThreadNotify } from './places.ts'
import { accountFor, isAccountOf, isOwnSignIn, orchestratorAccount } from './project.ts'
import { type ResolvedRoute, resolveRoute, sizeModel } from './routes.ts'
import { TADE } from './tade-id.ts'
import { TASK_SIZES, type TaskSize } from './task-size.ts'
import { THINKING_LEVELS, type ThinkingLevel } from './thinking.ts'

// What a thread's own agent runs on, and when a thread tells the person it
// replied (design §5.1, §7.1). The first that says something wins:
//
// 1. the thread's own choice, told like a pin (`thread_model`, `thread_notify`);
// 2. its channel's, `channels.<id>.*` in `config.yaml`;
// 3. every thread's, `threads.*`;
// 4. nothing said: the `medium` size (D3m) — its model, its thinking, its account.
//
// A value is a size (`small`, `medium`, `large`), a route's name or a model id,
// exactly as a size row takes it (`workers.sizes.<size>.model`), so `medium` is
// a value and not a separate setting. Each of model, thinking and account is
// resolved on its own through the same layers: a channel may say only who it
// runs as, and every thread's model still holds there.
//
// **Per channel is config and per thread is told** because the person asked for
// a *setting* per channel, and a thread's choice is a fact about that thread.
// A channel's answers outlive nothing: one naming a channel that is gone is
// read past and said (`goneChannels`), never refused.
//
// Pure: no I/O, no clock reads, no async.

/** Where a thread's model came from: its own choice, its channel's, every thread's, or the default. */
export const THREAD_MODEL_FROM = ['thread', 'channel', 'threads', 'default'] as const
export type ThreadModelFrom = (typeof THREAD_MODEL_FROM)[number]

/** What nothing said means: the `medium` size (decision D3m). */
export const THREAD_SIZE: TaskSize = 'medium'

/** What names a new thread where nothing says: the `small` size (decision D5). */
export const TITLE_SIZE: TaskSize = 'small'

/** `threads.titles` that keeps a thread's first words and asks no model. */
export const TITLES_OFF = 'off'

/** What a thread tells the person by default: every reply, in threads they started or wrote in (D6). */
export const THREAD_NOTIFY_DEFAULT: ThreadNotify = 'all'

/** What a thread's agent runs on, resolved: what every surface draws and what a new turn starts on. */
export interface ThreadModel {
  /** What was asked for, as written — `medium`, a route, a model id — or null where nothing was. */
  asked: string | null
  /** Where `asked` came from. */
  from: ThreadModelFrom
  /** The route it runs on, with its model, provider and thinking laid over. */
  route: ResolvedRoute
  /** The model id a new turn starts on, or null where the harness decides. */
  model: string | null
  /** Short, for a chip: `Opus 5.5`. */
  label: string
  /** The account it runs as by name, or null for the harness's own sign-in. */
  account: string | null
  /** How hard it thinks, or null where the harness decides. */
  thinking: ThinkingLevel | null
}

/** A channel's key (`channel:<id>`) or its id alone, as its config is keyed. */
export function channelConfigId(channel: string | null | undefined): string | null {
  if (!channel) return null
  const id = channel.startsWith('channel:') ? channel.slice('channel:'.length) : channel
  return id === '' || id.includes(':') ? null : id
}

/** One layer's answers, as text: a told thinking level is checked where it is read (`levelOf`). */
type Said = { [K in Exclude<keyof ChannelConfig, 'archive_after_days'>]?: string | undefined }

/** The layers a thread's answer is read through, innermost first, each with where it is from. */
function layers(
  config: Pick<Config, 'threads' | 'channels'>,
  channel: string | null | undefined,
  told: ThreadModelTold | undefined,
): { from: ThreadModelFrom; said: Said }[] {
  const id = channelConfigId(channel)
  const own = id === null ? undefined : config.channels[id]
  return [
    { from: 'thread', said: told ?? {} },
    { from: 'channel', said: own ?? {} },
    { from: 'threads', said: config.threads },
  ]
}

const isSize = (said: string): said is TaskSize => (TASK_SIZES as readonly string[]).includes(said)

/**
 * The route a value names, as a size row reads one: a size is what that size
 * runs on; a route's name (which wins over a model of that name, `sizeModel`)
 * is that route; anything else is a model put on the default route.
 */
export function routeOfValue(config: Config, said: string): ResolvedRoute {
  if (isSize(said)) return resolveRoute(config, { size: said })
  if (sizeModel(config, said) === undefined) return resolveRoute(config, { route: said })
  const base = resolveRoute(config)
  // A model spelled whole names its own provider: the route's kept one would disagree with it.
  const { provider: _kept, ...rest } = base
  return { ...rest, model: said }
}

/** A told thinking level, where it is one: anything else is read past, as a line of an unknown shape is. */
const levelOf = (said: string | undefined): ThinkingLevel | undefined =>
  THINKING_LEVELS.find((one) => one === said)

/**
 * What a thread's own agent runs on (design §5.1): its own choice, its
 * channel's, every thread's, else the `medium` size. `channel` is the
 * thread's home, `told` what was told for it (`Thread.model`), and `owner` the
 * orchestrator that channel is of where there are several (`ownerId`): its
 * account is then one that may carry that one's threads (`accountOfOwner`).
 */
export function threadModelOf(
  config: Config,
  channel: string | null | undefined,
  told?: ThreadModelTold,
  owner?: string,
): ThreadModel {
  const read = layers(config, channel, told)
  const modelAt = read.find((one) => one.said.model)
  const asked = modelAt?.said.model ?? null
  const value = asked ?? THREAD_SIZE
  const route = routeOfValue(config, value)
  // A size asked for brings its own thinking and account; anything else is as medium tasks are.
  const size = isSize(value) ? value : THREAD_SIZE
  const sized = isSize(value) ? route : resolveRoute(config, { size: THREAD_SIZE })
  const harness = route.harness
  const thinking =
    read.map((one) => levelOf(one.said.thinking)).find((one) => one !== undefined) ??
    route.thinking ??
    sized.thinking ??
    null
  const account =
    owner === undefined
      ? accountOf(config, read, harness, size)
      : accountOfOwner(config, read, harness, size, owner)
  return {
    asked,
    from: modelAt?.from ?? 'default',
    route: { ...route, ...(thinking ? { thinking } : {}) },
    model: route.model ?? null,
    label: modelLabel(route.model ?? null, route.name),
    account,
    thinking,
  }
}

/**
 * Who a thread's agent runs as: the first layer that names an account this
 * harness can run as — one of another harness's is read past rather than
 * started on — else the size's, else the machine's account row.
 */
function accountOf(
  config: Config,
  read: ReturnType<typeof layers>,
  harness: string,
  size: TaskSize,
): string | null {
  const signs = signsInAs(harness)
  for (const { said } of read) {
    const name = said.account
    if (!name) continue
    if (name === OWN_SIGN_IN || isOwnSignIn(config, signs, name)) return null
    if (isAccountOf(config, name, harness)) return name
  }
  return accountFor(config, null, harness, config.workers.sizes[size]?.account)
}

/**
 * Who an owner's thread runs as: the first that may carry it of what the layers name, what
 * new agents run as, the owner's orchestrator's own account and its company's others. A
 * company's thread never leaves its company's accounts, whatever a layer names (`Sender.of`).
 * Where none may, the first answers and the start is refused in words, as any other is.
 */
function accountOfOwner(
  config: Config,
  read: ReturnType<typeof layers>,
  harness: string,
  size: TaskSize,
  owner: string,
): string | null {
  const own =
    owner === TADE
      ? orchestratorAccount(config)
      : (config.groups[owner]?.orchestrator?.account ?? undefined)
  const all = [
    ...read.map(({ said }) => said.account || undefined),
    accountFor(config, null, harness, config.workers.sizes[size]?.account),
    own,
    ...(owner === TADE ? [] : accountsOfCompany(config, owner)),
  ].flatMap((name): (string | null)[] => {
    if (name === undefined) return []
    if (name === null || name === OWN_SIGN_IN || isOwnSignIn(config, signsInAs(harness), name))
      return [null]
    return isAccountOf(config, name, harness) ? [name] : []
  })
  const sender = owner === TADE ? { projects: [] } : { projects: [], of: owner }
  return all.find((name) => sendRefused(config, sender, name) === null) ?? all[0] ?? null
}

/**
 * A model as a chip says it, within 40 characters: its id without the
 * provider, `claude-` and a date, version digits joined by a dot and the
 * first word capitalised — `anthropic/claude-opus-5-5` is `Opus 5.5`,
 * `openrouter/mistralai/mistral-5-flash` `Mistral 5 flash`. Where the
 * harness decides, the route it is on.
 */
export function modelLabel(model: string | null, route = 'default'): string {
  if (!model) return route === 'default' ? 'Default model' : route
  const id = (model.split('/').at(-1) ?? model).replace(/^claude-/, '').replace(/-\d{8}$/, '')
  const words: string[] = []
  for (const part of id.split('-').filter((one) => one !== '')) {
    const last = words.at(-1)
    if (/^\d+$/.test(part) && last !== undefined && /\d$/.test(last))
      words[words.length - 1] = `${last}.${part}`
    else words.push(part)
  }
  const first = words[0] ?? id
  const said = [
    /^gpt$/i.test(first)
      ? first.toUpperCase()
      : `${first.charAt(0).toUpperCase()}${first.slice(1)}`,
    ...words.slice(1),
  ].join(' ')
  return said.length <= 40 ? said : `${said.slice(0, 39)}…`
}

const notifyOf = (said: string | undefined): ThreadNotify | undefined =>
  (['all', 'asks', 'none'] as const).find((one) => one === said)

/** When a thread tells the person a reply came, resolved, and where that was said. */
export interface ThreadNotifyAnswer {
  notify: ThreadNotify
  from: ThreadModelFrom | 'muted'
}

/**
 * When a thread tells the person it replied (design §7): never where it or its
 * channel is muted — a channel's mute spares threads they follow — else its
 * own word (`thread_notify`), its channel's, every thread's, else `all`.
 */
export function threadNotifyOf(
  config: Pick<Config, 'threads' | 'channels'>,
  thread: { home: string; notify?: ThreadNotify; muted: boolean; followed: boolean },
  channel?: Pick<PlaceChannel, 'muted'>,
): ThreadNotifyAnswer {
  if (thread.muted) return { notify: 'none', from: 'muted' }
  if (channel?.muted && !thread.followed) return { notify: 'none', from: 'muted' }
  const told = thread.notify === undefined ? {} : { notify: thread.notify }
  const at = layers(config, thread.home, undefined)
    .map((one, i) => (i === 0 ? { ...one, said: told } : one))
    .find((one) => notifyOf(one.said.notify) !== undefined)
  return { notify: notifyOf(at?.said.notify) ?? THREAD_NOTIFY_DEFAULT, from: at?.from ?? 'default' }
}

/**
 * Whether a reply in this thread tells the person, by its answer (D6): `all`
 * only in threads they started, wrote in or follow — one an automation or the
 * orchestrator made is quiet until they do — and `asks` or `none` never for a
 * reply; a question is the Inbox's whatever this says.
 */
export function replyTells(answer: ThreadNotifyAnswer, thread: { followed: boolean }): boolean {
  return answer.notify === 'all' && thread.followed
}

/**
 * Who answers a new thread in `channel` where its first message mentions nobody: its channel's
 * `answers`, else every thread's, else the channel's orchestrator, which knows the projects and
 * can start work — a thread's own agent can do neither.
 */
export function channelAnswersOf(
  config: Pick<Config, 'threads' | 'channels'>,
  channel: string | null | undefined,
): { answers: ChannelAnswers; from: Exclude<ThreadModelFrom, 'thread'> } {
  const id = channelConfigId(channel)
  const own = id === null ? undefined : config.channels[id]?.answers
  if (own !== undefined) return { answers: own, from: 'channel' }
  const every = config.threads.answers
  return every === undefined
    ? { answers: 'orchestrator', from: 'default' }
    : { answers: every, from: 'threads' }
}

/** What names a new thread: the route its small call goes to, or null where `off` keeps the first words. */
export function threadTitlesOf(
  config: Config,
): { asked: string | null; route: ResolvedRoute } | null {
  const asked = config.threads.titles ?? null
  if (asked === TITLES_OFF) return null
  return { asked, route: routeOfValue(config, asked ?? TITLE_SIZE) }
}

/**
 * The channels the config answers for that are not among `ids` — gone, or
 * never made — whose answers are read past (`GONE`'s rule: ignored and said,
 * never refused). Sorted, for a sentence.
 */
export function goneChannels(config: Pick<Config, 'channels'>, ids: Iterable<string>): string[] {
  const here = new Set(ids)
  return Object.keys(config.channels)
    .filter((id) => !here.has(id))
    .sort()
}

/** How many quiet days archive a thread by itself, resolved, and where that was said. */
export interface ThreadArchiveAnswer {
  /** 0 is never. */
  days: number
  from: Exclude<ThreadModelFrom, 'thread'>
}

/**
 * How many quiet days archive a thread in `channel` by itself (design addendum):
 * its channel's `archive_after_days`, else every thread's, else
 * `THREAD_ARCHIVE_DAYS`; 0 is never. A channel gone from the config is read
 * past, as every channel answer is.
 */
export function threadArchiveDaysOf(
  config: Pick<Config, 'threads' | 'channels'>,
  channel: string | null | undefined,
): ThreadArchiveAnswer {
  const id = channelConfigId(channel)
  const own = id === null ? undefined : config.channels[id]?.archive_after_days
  if (own !== undefined) return { days: own, from: 'channel' }
  // Parsed, every thread's always says: the default is that value unchanged.
  const every = config.threads.archive_after_days ?? THREAD_ARCHIVE_DAYS
  return { days: every, from: every === THREAD_ARCHIVE_DAYS ? 'default' : 'threads' }
}

/** A thread as the archive sweep reads it. */
export interface QuietThread {
  key: string
  home: string
  /** When anything last happened in it (ms). */
  last: number
  pinned: boolean
  archived: boolean
  /** What waits on the person in it: a thread with a question open is never archived. */
  waiting: number
  /** Its channel is pinned: never archived either, as the thread's own pin. */
  channelPinned?: boolean
}

const DAY_MS = 24 * 60 * 60_000

/**
 * The threads the sweep archives now, by Tade (`thread_archived`, `auto: true`):
 * quiet for their channel's days, never pinned, never with a question open,
 * never archived already, never where the days are 0. Pure: `now` is handed in.
 */
export function threadsToArchive(
  config: Pick<Config, 'threads' | 'channels'>,
  threads: readonly QuietThread[],
  now: number,
): string[] {
  const out: string[] = []
  for (const one of threads) {
    if (one.archived || one.pinned || one.channelPinned || one.waiting > 0) continue
    const { days } = threadArchiveDaysOf(config, one.home)
    if (days <= 0) continue
    if (now - one.last >= days * DAY_MS) out.push(one.key)
  }
  return out
}
