import {
  CHANNEL_ANSWERS,
  type ChannelConfig,
  type Config,
  OWN_SIGN_IN,
  THREAD_ARCHIVE_DAYS,
  THREAD_NOTIFY_CHOICES,
  type ThinkingLevel,
} from './config.ts'
import { ownerId, perCompany } from './orchestrators.ts'
import { accountsOffered, ownSignInOn } from './own-sign-in.ts'
import { DEFAULT_CHANNEL } from './places.ts'
import { accountFor, ownSignInName, signsInAs } from './project.ts'
import { catalogModelLevels, resolveRoute } from './routes.ts'
import type { Setting, SettingGroup } from './settings.ts'
import { accountsAbout, modelType, NO_ACCOUNT, ownSignInSaid } from './settings-models.ts'
import { TADE } from './tade-id.ts'
import { TASK_SIZES } from './task-size.ts'
import {
  channelAnswersOf,
  modelLabel,
  routeOfValue,
  THREAD_NOTIFY_DEFAULT,
  THREAD_SIZE,
  TITLE_SIZE,
  TITLES_OFF,
  threadModelOf,
} from './thread-models.ts'

// Settings › Threads (design §5.2): what every thread's own agent runs on, how
// hard it thinks and as whom, what names a new thread, and when a thread tells
// you it replied — then the same four for each channel, over every thread's.
// A thread's own choice is told in the thread (`thread_model`), never here.
//
// `asked` for the orchestrator like every model row (`settingReach`): its own
// words must name the row — "model for threads", "model for #releases".
// Its own file because `settings.ts` is at its budget, the reason
// `settings-keep.ts` gives.

/** A channel as its rows name it: its minted id, which keys its config, and what it is called now. */
export interface ChannelNamed {
  id: string
  name: string
  /** Whose it is (`PlaceChannel.owner`), so its rows say whose account its threads run on. */
  owner?: string | null
}

/**
 * The channels of the Threads area as Settings › Threads names them, archived
 * ones too (their answers still apply where a thread is moved back): ids, which
 * key the config, and names now. Null where the area has not been read yet.
 */
export function channelsNamed(
  area:
    | {
        channels: readonly { key: string; name: string; owner?: string | null }[]
        archived: readonly { key: string; name: string; owner?: string | null }[]
      }
    | null
    | undefined,
): ChannelNamed[] | null {
  if (!area) return null
  return [...area.channels, ...area.archived]
    .filter((one) => one.key.startsWith('channel:'))
    .map((one) => ({
      id: one.key.slice('channel:'.length),
      name: one.name,
      ...(one.owner ? { owner: one.owner } : {}),
    }))
}

/** The channels drawn where nobody said which there are: `#general`, then every one the config answers for. */
function channelsOf(config: Config, given?: readonly ChannelNamed[]): ChannelNamed[] {
  const listed = given ?? []
  const ids = new Set(listed.map((one) => one.id))
  const out: ChannelNamed[] = []
  // `#general` first, always: every machine has it from the start.
  const general = listed.find((one) => one.id === DEFAULT_CHANNEL) ?? {
    id: DEFAULT_CHANNEL,
    name: DEFAULT_CHANNEL,
  }
  out.push(general)
  for (const one of listed) if (one.id !== DEFAULT_CHANNEL) out.push(one)
  // A channel the config answers for and nobody listed is still a row, so it can be found and unset.
  if (given === undefined)
    for (const id of Object.keys(config.channels).sort())
      if (id !== DEFAULT_CHANNEL && !ids.has(id)) out.push({ id, name: id })
  return out
}

/** What a model value is shown as where it is the fallback: `medium — claude-opus-5-5`. */
function valueSaid(config: Config, value: string): string {
  const route = routeOfValue(config, value)
  const model = route.model
    ? (route.model.split('/').at(-1) ?? route.model)
    : modelLabel(null, route.name)
  return value === model ? value : `${value} — ${model}`
}

export function threadsGroup(
  config: Config,
  thinksAt: (harness: string) => readonly ThinkingLevel[],
  modelLevels?: Readonly<Record<string, readonly ThinkingLevel[]>>,
  channels?: readonly ChannelNamed[],
): SettingGroup {
  return {
    id: 'threads',
    title: 'Threads',
    about:
      'What each thread’s own agent starts on, unless the thread says otherwise: its channel’s answer, else every thread’s, else what medium tasks run on. A change reaches a running thread from its next turn.',
    keywords: ['threads', 'channels', 'chat', 'conversation', 'model', 'notifications'],
    settings: [
      ...everyThread(config, thinksAt, modelLevels),
      ...channelsOf(config, channels).flatMap((one) =>
        channelRows(config, one, thinksAt, modelLevels),
      ),
    ],
  }
}

/** The rows every thread reads (`threads.*`). */
function everyThread(
  config: Config,
  thinksAt: (harness: string) => readonly ThinkingLevel[],
  modelLevels?: Readonly<Record<string, readonly ThinkingLevel[]>>,
): Setting[] {
  const own = config.threads
  const medium = resolveRoute(config, { size: THREAD_SIZE })
  const resolved = threadModelOf(config, null)
  const harness = resolved.route.harness
  const asMedium = `as ${THREAD_SIZE} tasks`
  const sized = `${asMedium} (${medium.thinking ?? 'the harness decides'})`
  const titles = own.titles
  const titlesFallback = valueSaid(config, TITLE_SIZE)
  return [
    answersRow({
      path: 'threads.answers',
      title: 'Who answers a new thread',
      section: 'Every thread',
      value: own.answers ?? '',
      empty: 'its channel’s orchestrator',
      saidAs: ['who answers a new thread', 'who answers threads', 'threads answered by'],
    }),
    {
      path: 'threads.model',
      title: 'Model for threads',
      section: 'Every thread',
      means: `what a new thread’s agent starts on where its channel says nothing: a size, a route or a model; ${resolved.asked ? `now ${valueSaid(config, resolved.asked)}` : `unset: ${valueSaid(config, THREAD_SIZE)}`}`,
      value: own.model ?? '',
      fallback: valueSaid(config, THREAD_SIZE),
      type: modelType(config, harness, 'threads.model'),
      live: true,
      saidAs: ['model for threads', 'thread model', 'threads model', 'model in threads'],
      saidTogether: [['threads', 'model']],
      keywords: ['thread', 'channel', 'model', 'size', 'medium'],
    },
    thinkingRow({
      path: 'threads.thinking',
      title: 'Thinking for threads',
      section: 'Every thread',
      value: own.thinking ?? '',
      fallback: sized,
      empty: sized,
      model: resolved,
      thinksAt,
      modelLevels,
      saidAs: ['thinking for threads', 'thread thinking', 'threads thinking'],
    }),
    accountRow(config, {
      path: 'threads.account',
      title: 'Account for threads',
      section: 'Every thread',
      value: own.account ?? '',
      harness,
      empty: (who) => `${asMedium} (${who})`,
      saidAs: ['account for threads', 'thread account', 'threads account', 'thread sign-in'],
    }),
    {
      path: 'threads.titles',
      title: 'Name new threads with',
      section: 'Every thread',
      means: `what names a new thread from its first words, in five words at most: a size, a route or a model; ${TITLES_OFF} keeps its first words and asks nothing`,
      value: titles ?? '',
      fallback: titlesFallback,
      type: {
        kind: 'choice',
        options: ['', ...TASK_SIZES, TITLES_OFF],
        list: true,
        about: {
          '': { group: 'Names', note: '', label: `as ${TITLE_SIZE} tasks (${titlesFallback})` },
          [TITLES_OFF]: { group: 'Names', note: '', label: 'off — its first words' },
          ...Object.fromEntries(
            TASK_SIZES.map((size) => [
              size,
              { group: 'Names', note: '', label: valueSaid(config, size) },
            ]),
          ),
        },
      },
      live: true,
      saidAs: [
        'name new threads with',
        'thread titles',
        'thread names',
        'names threads',
        'titles for threads',
      ],
      keywords: ['thread', 'title', 'name', 'rename', 'small model'],
    },
    {
      path: 'threads.archive_after_days',
      title: 'Archive quiet threads after',
      section: 'Every thread',
      means: `days; a thread nothing was said in for this long is archived by itself — never one pinned or one asking you, never deleted, and any new line brings it back; 0 is never`,
      value: String(own.archive_after_days),
      fallback: `${THREAD_ARCHIVE_DAYS} days`,
      type: { kind: 'number', unit: 'days', from: 0 },
      live: true,
      saidAs: [
        'archive quiet threads after',
        'archive threads after',
        'auto archive threads',
        'auto-archive threads',
        'thread archiving',
      ],
      keywords: ['thread', 'archive', 'auto-archive', 'quiet', 'old', 'clean up', 'days'],
    },
    notifyRow({
      path: 'threads.notify',
      title: 'Tell me when a thread replies',
      section: 'Every thread',
      value: own.notify ?? '',
      empty: `${THREAD_NOTIFY_DEFAULT}, in threads you started or wrote in`,
      saidAs: [
        'tell me when a thread replies',
        'thread notifications',
        'thread replies',
        'notify on thread replies',
      ],
    }),
  ]
}

/** Every thread's quiet days, as a fallback says them. */
const archiveSaid = (days: number): string => (days === 0 ? 'never' : `${days} days`)

/** One channel's six rows (`channels.<id>.*`), each `''` as every thread. */
function channelRows(
  config: Config,
  channel: ChannelNamed,
  thinksAt: (harness: string) => readonly ThinkingLevel[],
  modelLevels?: Readonly<Record<string, readonly ThinkingLevel[]>>,
): Setting[] {
  const own: Partial<ChannelConfig> = config.channels[channel.id] ?? {}
  const at = `channels.${channel.id}`
  const named = `#${channel.name}`
  const section = `In ${named}`
  const resolved = threadModelOf(config, `channel:${channel.id}`)
  const every = threadModelOf(config, null)
  // A company's channel falls back to an account that may carry its threads, never to every thread's.
  const owner = perCompany(config) ? ownerId(config, channel.owner ?? null) : TADE
  const theirs = owner === TADE ? null : threadModelOf(config, null, undefined, owner).account
  const harness = resolved.route.harness
  const asEvery = (said: string) => `as every thread (${said})`
  // Named by the channel's name and by its id, which a rename never moves.
  const names = [...new Set([channel.name, channel.id])]
  const said = (what: string) =>
    names.flatMap((name) => [
      `${what} for #${name}`,
      `${what} in #${name}`,
      `${name} channel ${what}`,
      `#${name} ${what}`,
    ])
  return [
    answersRow({
      path: `${at}.answers`,
      title: `Who answers in ${named}`,
      section,
      scope: channel.id,
      value: own.answers ?? '',
      empty: asEvery(ANSWERS_SAID[channelAnswersOf(config, null).answers]),
      saidAs: said('answers').concat(names.map((name) => `who answers in #${name}`)),
    }),
    {
      path: `${at}.model`,
      title: `Model in ${named}`,
      section,
      scope: channel.id,
      means: `what a new thread’s agent in ${named} starts on: a size, a route or a model; empty is as every thread (${every.label})`,
      value: own.model ?? '',
      fallback: asEvery(
        every.asked ? valueSaid(config, every.asked) : valueSaid(config, THREAD_SIZE),
      ),
      type: modelType(config, harness, `${at}.model`),
      live: true,
      saidAs: said('model'),
      keywords: ['thread', 'channel', channel.name, 'model', 'size'],
    },
    thinkingRow({
      path: `${at}.thinking`,
      title: `Thinking in ${named}`,
      section,
      scope: channel.id,
      value: own.thinking ?? '',
      fallback: asEvery(config.threads.thinking ?? every.thinking ?? 'the harness decides'),
      empty: asEvery(config.threads.thinking ?? every.thinking ?? 'the harness decides'),
      model: resolved,
      thinksAt,
      modelLevels,
      saidAs: said('thinking'),
    }),
    accountRow(config, {
      path: `${at}.account`,
      title: `Account in ${named}`,
      section,
      scope: channel.id,
      value: own.account ?? '',
      harness,
      empty: (who) => theirs ?? asEvery(every.account ?? who),
      saidAs: said('account'),
    }),
    {
      path: `${at}.archive_after_days`,
      title: `Archive quiet threads in ${named} after`,
      section,
      scope: channel.id,
      means: `days; a thread in ${named} nothing was said in for this long is archived by itself, never deleted; 0 is never; empty is as every thread (${archiveSaid(config.threads.archive_after_days)})`,
      value: own.archive_after_days === undefined ? '' : String(own.archive_after_days),
      fallback: `as every thread (${archiveSaid(config.threads.archive_after_days)})`,
      type: { kind: 'number', unit: 'days', from: 0 },
      live: true,
      saidAs: said('archiving').concat(said('archive')),
      keywords: ['thread', 'channel', channel.name, 'archive', 'auto-archive', 'quiet'],
    },
    notifyRow({
      path: `${at}.notify`,
      title: `Replies in ${named}`,
      section,
      scope: channel.id,
      value: own.notify ?? '',
      empty: asEvery(config.threads.notify ?? THREAD_NOTIFY_DEFAULT),
      saidAs: said('replies').concat(said('notifications')),
    }),
  ]
}

interface RowAt {
  path: string
  title: string
  section: string
  scope?: string
  value: string
  saidAs: string[]
}

/** A thinking row, offering what the resolved model can do where its catalog says. */
function thinkingRow(
  row: RowAt & {
    fallback: string
    empty: string
    model: ReturnType<typeof threadModelOf>
    thinksAt: (harness: string) => readonly ThinkingLevel[]
    modelLevels: Readonly<Record<string, readonly ThinkingLevel[]>> | undefined
  },
): Setting {
  const route = row.model.route
  const catalog = catalogModelLevels(route.model, route.provider, row.modelLevels)
  const supported = catalog?.levels ?? row.thinksAt(route.harness)
  return {
    path: row.path,
    title: row.title,
    section: row.section,
    ...(row.scope ? { scope: row.scope } : {}),
    means: `how hard a thread’s agent thinks; empty is ${row.empty}`,
    value: row.value,
    fallback: row.fallback,
    type: {
      kind: 'choice',
      options: ['', ...supported],
      list: true,
      about: {
        '': { group: 'Thinking', note: '', label: row.empty },
        ...Object.fromEntries(
          supported.map((level) => [level, { group: 'Thinking', note: '', label: level }]),
        ),
      },
      ...(catalog ? { only: catalog.id } : {}),
    },
    live: true,
    saidAs: row.saidAs,
    keywords: ['thread', 'thinking', 'reasoning', 'effort'],
  }
}

/** An account row, offering the sign-ins of the harness the resolved model runs on. */
function accountRow(
  config: Config,
  row: RowAt & { harness: string; empty: (who: string) => string },
): Setting {
  const signs = signsInAs(row.harness)
  const names = accountsOffered(config, signs)
  const on = ownSignInOn(config)
  const own = on ? ownSignInSaid(ownSignInName(config, row.harness)) : NO_ACCOUNT
  const medium =
    accountFor(config, null, row.harness, config.workers.sizes[THREAD_SIZE]?.account) ?? own
  const empty = row.empty(medium)
  return {
    path: row.path,
    title: row.title,
    section: row.section,
    ...(row.scope ? { scope: row.scope } : {}),
    means: `which of your sign-ins a thread’s agent runs as; empty is ${empty}`,
    value: row.value,
    fallback: empty,
    type: {
      kind: 'choice',
      options: ['', ...(on ? [OWN_SIGN_IN] : []), ...names],
      list: true,
      about: accountsAbout(names, { '': empty, ...(on ? { [OWN_SIGN_IN]: own } : {}) }),
    },
    live: true,
    saidAs: row.saidAs,
    keywords: ['thread', 'account', 'sign-in', 'subscription'],
  }
}

/** Each default answerer as its row says it. */
const ANSWERS_SAID = {
  orchestrator: 'the channel’s orchestrator',
  agent: 'a new agent for each thread',
  nobody: 'nobody: notes, unless you mention somebody',
} as const

/** Who answers a new thread: the orchestrator, an agent of its own, or nobody. */
function answersRow(row: RowAt & { empty: string }): Setting {
  const about: Record<string, { group: string; note: string; label: string }> = {
    '': { group: 'Answers', note: '', label: row.empty },
  }
  for (const one of CHANNEL_ANSWERS)
    about[one] = { group: 'Answers', note: '', label: ANSWERS_SAID[one] }
  return {
    path: row.path,
    title: row.title,
    section: row.section,
    ...(row.scope ? { scope: row.scope } : {}),
    means: `who answers a new thread whose first message mentions nobody: orchestrator, agent or nobody; whoever you mention with @ answers instead; empty is ${row.empty}`,
    value: row.value,
    fallback: row.empty,
    type: { kind: 'choice', options: ['', ...CHANNEL_ANSWERS], list: true, about },
    live: true,
    saidAs: row.saidAs,
    keywords: ['thread', 'channel', 'answers', 'orchestrator', 'agent', 'notes', 'mention'],
  }
}

/** A notify row: every reply, only when it asks, or never. */
function notifyRow(row: RowAt & { empty: string }): Setting {
  const about: Record<string, { group: string; note: string; label: string }> = {
    '': { group: 'Replies', note: '', label: row.empty },
    all: { group: 'Replies', note: '', label: 'every reply, in threads you started or wrote in' },
    asks: { group: 'Replies', note: '', label: 'only when it asks you' },
    none: { group: 'Replies', note: '', label: 'never; a question still reaches the Inbox' },
  }
  return {
    path: row.path,
    title: row.title,
    section: row.section,
    ...(row.scope ? { scope: row.scope } : {}),
    means: `when a reply in a thread tells you, while you are away from every screen: all, asks or none; empty is ${row.empty}`,
    value: row.value,
    fallback: row.empty,
    type: { kind: 'choice', options: ['', ...THREAD_NOTIFY_CHOICES], list: true, about },
    live: true,
    saidAs: row.saidAs,
    keywords: ['thread', 'notify', 'notification', 'push', 'replies', 'mute'],
  }
}

/** A channel's row not drawn yet, by its path: how a channel's answer is set before it has one. */
const CHANNEL_ROW = /^channels\.([a-z0-9][a-z0-9-]{0,47})\.(model|thinking|account|notify|answers)$/

/**
 * The row a channel that answers nothing yet would have at `path`, or null
 * where it is no such row — the same write and the same reach as one drawn
 * (`rowToAdd`). Named by its id, which is what the path says.
 */
export function channelRowToAdd(config: Config, path: string): Setting | null {
  const found = CHANNEL_ROW.exec(path)
  if (!found?.[1]) return null
  const id = found[1]
  return (
    channelRows(config, { id, name: id }, () => [], undefined).find((one) => one.path === path) ??
    null
  )
}
