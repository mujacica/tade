import { describe, expect, it } from 'vitest'
import { ConfigSchema } from '../src/config.ts'
import { parseConfig } from '../src/config-file.ts'
import { DEFAULT_URGENCY, EventType, type TadeEvent } from '../src/events.ts'
import { placesFrom } from '../src/places.ts'
import { namedBy, settingReach } from '../src/reach.ts'
import { channelRowToAdd, channelsNamed, settingsOf } from '../src/settings.ts'
import {
  goneChannels,
  modelLabel,
  replyTells,
  threadModelOf,
  threadNotifyOf,
  threadTitlesOf,
} from '../src/thread-models.ts'
import { countsMessage, type ScheduleHome, threadsFrom } from '../src/threads.ts'

// Threads' own model (design §5) and what the fold says about each thread
// (§4.1, §4.3): every case is a config or journal lines in, an answer out,
// through the same folds and resolver every surface reads.

/** The machine of the design: medium on Claude Code's Opus 5.5, small on Mistral through OpenRouter. */
const config = (more: Record<string, unknown> = {}) =>
  ConfigSchema.parse({
    workers: {
      routes: {
        default: { harness: 'durable', thinking: 'high' },
        flash: { harness: 'durable', model: 'openrouter/mistralai/mistral-5-flash' },
      },
      sizes: {
        small: 'openrouter/mistralai/mistral-5-flash',
        medium: { model: 'claude-code/claude-opus-5-5', thinking: 'medium' },
        large: { model: 'claude-code/claude-opus-5-5', thinking: 'max' },
      },
    },
    accounts: { personal: { harness: 'durable' }, work: { harness: 'durable' } },
    ...more,
  })

let seq = 0
const line = (
  type: string,
  detail: Record<string, unknown>,
  ts = '2026-12-28T12:00:00.000Z',
): TadeEvent =>
  ({
    seq: ++seq,
    ts,
    type,
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

describe('the config of threads', () => {
  it('parses an empty file to nothing said, so medium holds', () => {
    const r = parseConfig('')
    expect(r.ok && r.config.threads).toEqual({ archive_after_days: 14 })
    expect(r.ok && r.config.channels).toEqual({})
  })

  it('takes a size, a route or a model, and a channel by its id', () => {
    const r = parseConfig(
      'threads:\n  model: small\n  notify: asks\n  titles: "off"\nchannels:\n  releases:\n    model: flash\n    thinking: low\n',
    )
    expect(r.ok && r.config.threads).toEqual({
      model: 'small',
      notify: 'asks',
      titles: 'off',
      archive_after_days: 14,
    })
    expect(r.ok && r.config.channels.releases).toEqual({ model: 'flash', thinking: 'low' })
  })

  it('refuses a level, a notify or a channel id that is not one, by its path', () => {
    const level = parseConfig('threads:\n  thinking: loud\n')
    expect(!level.ok && level.issues[0]?.path).toBe('threads.thinking')
    const notify = parseConfig('channels:\n  releases:\n    notify: sometimes\n')
    expect(!notify.ok && notify.issues[0]?.path).toBe('channels.releases.notify')
    const id = parseConfig('channels:\n  Releases!:\n    model: small\n')
    expect(id.ok).toBe(false)
  })

  it('refuses an account nobody added, as a size’s is', () => {
    const r = parseConfig('threads:\n  account: nobody\n')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.issues[0]?.path).toBe('threads.account')
  })
})

describe('threadModelOf: the thread, its channel, every thread, then medium (§5.1)', () => {
  it('is the medium size when nothing is said (D3m)', () => {
    const model = threadModelOf(config(), 'channel:general')
    expect(model).toMatchObject({
      asked: null,
      from: 'default',
      model: 'claude-code/claude-opus-5-5',
      label: 'Opus 5.5',
      thinking: 'medium',
      account: null,
    })
  })

  it('takes every thread’s, then the channel’s over it, then the thread’s own over both', () => {
    const c = config({
      threads: { model: 'large' },
      channels: { releases: { model: 'small', account: 'work' } },
    })
    expect(threadModelOf(c, 'channel:general')).toMatchObject({ from: 'threads', thinking: 'max' })
    const releases = threadModelOf(c, 'channel:releases')
    expect(releases).toMatchObject({ from: 'channel', asked: 'small', label: 'Mistral 5 flash' })
    // A layer may say only one of the three: the account is the channel's whatever the model.
    expect(releases.account).toBe('work')
    const own = threadModelOf(c, 'channel:releases', {
      model: 'claude-code/claude-sonnet-5-5',
      thinking: 'low',
    })
    expect(own).toMatchObject({
      from: 'thread',
      label: 'Sonnet 5.5',
      thinking: 'low',
      account: 'work',
    })
  })

  it('reads a route by its name, and a model put on the default route', () => {
    expect(threadModelOf(config({ threads: { model: 'flash' } }), null).route.name).toBe('flash')
    const model = threadModelOf(config({ threads: { model: 'anthropic/claude-haiku-5-5' } }), null)
    expect(model.route.name).toBe('default')
    expect(model.model).toBe('anthropic/claude-haiku-5-5')
    expect(model.label).toBe('Haiku 5.5')
  })

  it('reads past what a thread was told that is no level or no account of its harness', () => {
    const model = threadModelOf(config(), null, { thinking: 'loud', account: 'nobody' })
    expect(model.thinking).toBe('medium')
    expect(model.account).toBeNull()
  })

  it('reads a channel that is gone past, and says which', () => {
    const c = config({ channels: { gone: { model: 'small' } } })
    expect(threadModelOf(c, 'channel:general').from).toBe('default')
    expect(goneChannels(c, ['general', 'releases'])).toEqual(['gone'])
  })
})

describe('modelLabel', () => {
  it('says a model as a chip does', () => {
    expect(modelLabel('anthropic/claude-opus-5-5')).toBe('Opus 5.5')
    expect(modelLabel('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5')
    expect(modelLabel('openai/gpt-5')).toBe('GPT 5')
    expect(modelLabel(null)).toBe('Default model')
    expect(modelLabel(null, 'flash')).toBe('flash')
    expect(modelLabel(`m/${'x'.repeat(80)}`).length).toBeLessThanOrEqual(40)
  })
})

describe('when a thread tells you it replied (§7, D6)', () => {
  const thread = { home: 'channel:releases', muted: false, followed: true }
  it('is every reply where nothing is said, and only in threads you started, wrote in or follow', () => {
    const answer = threadNotifyOf(config(), thread)
    expect(answer).toEqual({ notify: 'all', from: 'default' })
    expect(replyTells(answer, thread)).toBe(true)
    expect(replyTells(answer, { followed: false })).toBe(false)
  })

  it('takes the thread’s word over its channel’s over every thread’s', () => {
    const c = config({ threads: { notify: 'none' }, channels: { releases: { notify: 'asks' } } })
    expect(threadNotifyOf(c, { ...thread, home: 'channel:general' }).from).toBe('threads')
    expect(threadNotifyOf(c, thread)).toEqual({ notify: 'asks', from: 'channel' })
    expect(threadNotifyOf(c, { ...thread, notify: 'all' })).toEqual({
      notify: 'all',
      from: 'thread',
    })
  })

  it('is never where it is muted, or its channel is and it is not followed', () => {
    expect(threadNotifyOf(config(), { ...thread, muted: true }).notify).toBe('none')
    expect(threadNotifyOf(config(), { ...thread, followed: false }, { muted: true }).notify).toBe(
      'none',
    )
    expect(threadNotifyOf(config(), thread, { muted: true }).notify).toBe('all')
  })
})

describe('what names a new thread (D5)', () => {
  it('is the small size unless said, and nothing at all when off', () => {
    expect(threadTitlesOf(config())?.route.model).toBe('openrouter/mistralai/mistral-5-flash')
    expect(threadTitlesOf(config({ threads: { titles: 'flash' } }))?.route.name).toBe('flash')
    expect(threadTitlesOf(config({ threads: { titles: 'off' } }))).toBeNull()
  })
})

describe('the told lines: thread_model, thread_notify, thread_renamed.auto', () => {
  it('are kinds of line the journal accepts, routine', () => {
    for (const type of ['thread_model', 'thread_notify'] as const) {
      expect(EventType.safeParse(type).success).toBe(true)
      expect(DEFAULT_URGENCY[type]).toBe('routine')
    }
  })

  it("folds a thread’s model, replaced whole by the next line, and `''` as its channel", () => {
    const told = (detail: Record<string, unknown>) =>
      line('thread_model', { thread: 'topic:a', ...detail })
    const one = placesFrom([told({ model: 'small', account: '', thinking: 'low' })])
    expect(one.threads.get('topic:a')?.model).toEqual({ model: 'small', thinking: 'low' })
    const back = placesFrom([
      told({ model: 'small' }),
      told({ model: '', account: '', thinking: '' }),
    ])
    expect(back.threads.get('topic:a')?.model).toBeUndefined()
  })

  it('folds notify, and reads one it does not know as its channel', () => {
    const n = (notify: string) => line('thread_notify', { thread: 'topic:a', notify })
    expect(placesFrom([n('asks')]).threads.get('topic:a')?.notify).toBe('asks')
    expect(placesFrom([n('asks'), n('')]).threads.get('topic:a')?.notify).toBeUndefined()
    expect(placesFrom([n('loud')]).threads.get('topic:a')?.notify).toBeUndefined()
  })

  it('never lets Tade’s title replace one somebody chose (§3.3)', () => {
    const started = (title: string, said: string, by = 'you') =>
      line('thread_started', { thread: 'topic:a', home: 'channel:general', title, said, by })
    const auto = line('thread_renamed', {
      thread: 'topic:a',
      title: 'Fan noise',
      by: 'tade',
      auto: true,
    })
    // Begun with its first words: Tade names it.
    const fromWords = placesFrom([
      started('why is my laptop fan going', 'why is my laptop fan going?'),
      auto,
    ])
    expect(fromWords.threads.get('topic:a')).toMatchObject({ title: 'Fan noise', titled: 'tade' })
    // The orchestrator named it when it began it: that stands.
    const named = placesFrom([started('Laptop noise', 'Laptop noise', 'orchestrator'), auto])
    expect(named.threads.get('topic:a')?.title).toBeUndefined()
    // The person renamed it: that stands, and Tade's later name is read past.
    const renamed = line('thread_renamed', { thread: 'topic:a', title: 'Mine', by: 'you' })
    const mine = placesFrom([started('New thread', ''), renamed, auto])
    expect(mine.threads.get('topic:a')).toMatchObject({ title: 'Mine', titled: 'person' })
  })
})

describe('the fold says messages, automations and titled (§4.1, §4.3)', () => {
  const schedules: ScheduleHome[] = [
    { id: 'disk-check', project: 'here', posts: { thread: 'topic:a' } },
    { id: 'digest', project: 'tade' },
  ]
  const events = (): TadeEvent[] => [
    line(
      'thread_started',
      {
        thread: 'topic:a',
        home: 'channel:general',
        title: 'why is the fan going',
        said: 'why is the fan going?',
        by: 'you',
      },
      '2026-12-28T12:00:00.000Z',
    ),
    line('said', { text: 'and the disk?', thread: 'topic:a' }, '2026-12-28T12:01:00.000Z'),
    line('said_back', { thread: 'topic:a', n: 3, author: 'agent' }, '2026-12-28T12:02:00.000Z'),
    line('said_back', { thread: 'topic:a', n: 4 }, '2026-12-28T12:03:00.000Z'),
    line('thread_model', { thread: 'topic:a', model: 'small', account: '', thinking: '' }),
    line('thread_notify', { thread: 'topic:a', notify: 'asks' }),
    line('thread_started', {
      thread: 'topic:b',
      home: 'channel:general',
      title: 'Laptop noise',
      said: 'Laptop noise',
      by: 'orchestrator',
    }),
  ]
  const fold = () => {
    const all = events()
    return threadsFrom(all, {
      places: placesFrom(all),
      schedules,
      now: Date.parse('2026-12-28T13:00:00.000Z'),
    })
  }

  it('counts the person’s, Tade’s and the agent’s words, and the words it began with', () => {
    const a = fold().byKey.get('topic:a')
    expect(a?.messages).toBe(4)
    // The orchestrator's `start` writes its title as `said`: no message anybody said.
    expect(fold().byKey.get('topic:b')?.messages).toBe(0)
    expect(countsMessage({ type: 'thread_summary', detail: {} })).toBe(false)
  })

  it('says an agent’s reply is the agent’s, and never "replied (line N)" for words not on the line', () => {
    const lines = fold().byKey.get('topic:a')?.lines ?? []
    const replies = lines.filter((one) => one.type === 'said_back')
    expect(replies.map((one) => one.by)).toEqual(['agent', 'orchestrator'])
    expect(replies.map((one) => one.says)).toEqual(['', ''])
    expect(fold().byKey.get('topic:a')?.unread).toBe(2)
  })

  it('counts the schedules posting into it', () => {
    expect(fold().byKey.get('topic:a')?.automations).toBe(1)
    expect(fold().byKey.get('topic:b')?.automations).toBe(0)
  })

  it('says where its title came from', () => {
    expect(fold().byKey.get('topic:a')?.titled).toBe('first-words')
    expect(fold().byKey.get('topic:b')?.titled).toBe('person')
  })

  it('carries what was told for it: its model and when it tells you', () => {
    const a = fold().byKey.get('topic:a')
    expect(a?.model).toEqual({ model: 'small' })
    expect(a?.notify).toBe('asks')
    expect(fold().byKey.get('topic:b')?.model).toBeUndefined()
  })
})

describe('Settings › Threads (§5.2)', () => {
  const rows = (c = config(), channels?: { id: string; name: string }[]) =>
    settingsOf(c, [], {}, null, false, undefined, channels).find((one) => one.id === 'threads')
      ?.settings ?? []

  it('comes right after Models, every thread’s rows then a block per channel, #general first', () => {
    const groups = settingsOf(config())
    expect(groups.findIndex((one) => one.id === 'threads')).toBe(
      groups.findIndex((one) => one.id === 'models') + 1,
    )
    const paths = rows(config(), [
      { id: 'releases', name: 'releases' },
      { id: 'general', name: 'general' },
    ]).map((one) => one.path)
    expect(paths.slice(0, 7)).toEqual([
      'threads.answers',
      'threads.model',
      'threads.thinking',
      'threads.account',
      'threads.titles',
      'threads.archive_after_days',
      'threads.notify',
    ])
    expect(paths.slice(7)).toEqual([
      'channels.general.answers',
      'channels.general.model',
      'channels.general.thinking',
      'channels.general.account',
      'channels.general.archive_after_days',
      'channels.general.notify',
      'channels.releases.answers',
      'channels.releases.model',
      'channels.releases.thinking',
      'channels.releases.account',
      'channels.releases.archive_after_days',
      'channels.releases.notify',
    ])
  })

  it('shows medium as the fallback, and every thread’s answer under a channel’s', () => {
    const model = rows().find((one) => one.path === 'threads.model')
    expect(model?.fallback).toBe('medium — claude-opus-5-5')
    expect(model?.type.kind).toBe('model')
    const titles = rows().find((one) => one.path === 'threads.titles')
    expect(titles?.fallback).toBe('small — mistral-5-flash')
    const channel = rows(config(), [{ id: 'releases', name: 'ship-it' }]).find(
      (one) => one.path === 'channels.releases.model',
    )
    expect(channel?.title).toBe('Model in #ship-it')
    expect(channel?.fallback).toBe('as every thread (medium — claude-opus-5-5)')
  })

  it('names the area’s channels by id, archived ones too, and none before the area is read', () => {
    const area = {
      channels: [
        { key: 'channel:general', name: 'general' },
        { key: 'channel:releases', name: 'ship-it' },
      ],
      archived: [{ key: 'channel:old', name: 'old' }],
    }
    expect(channelsNamed(area)).toEqual([
      { id: 'general', name: 'general' },
      { id: 'releases', name: 'ship-it' },
      { id: 'old', name: 'old' },
    ])
    expect(channelsNamed(null)).toBeNull()
    const paths = rows(config(), channelsNamed(area) ?? []).map((one) => one.path)
    expect(paths).toContain('channels.old.model')
  })

  it('draws a channel the config names that nobody listed, so it can be found and unset', () => {
    const paths = rows(config({ channels: { incidents: { model: 'small' } } })).map(
      (one) => one.path,
    )
    expect(paths).toContain('channels.incidents.model')
    expect(channelRowToAdd(config(), 'channels.ops.notify')?.title).toBe('Replies in #ops')
    expect(channelRowToAdd(config(), 'channels.ops.colour')).toBeNull()
  })

  it('is asked, named by the person’s own words for that row and never an ordinary line', () => {
    for (const row of rows(config(), [{ id: 'releases', name: 'releases' }]))
      expect(settingReach(row.path).reach, row.path).toBe('asked')
    const find = (path: string) =>
      rows(config(), [{ id: 'releases', name: 'releases' }]).find((one) => one.path === path)
    const every = find('threads.model')
    const releases = find('channels.releases.model')
    if (!every || !releases) throw new Error('no row')
    expect(namedBy(every, ['put the model for threads on small'])).not.toBeNull()
    expect(namedBy(releases, ['set the model for #releases to large'])).not.toBeNull()
    expect(namedBy(releases, ['use a cheaper model for refunds'])).toBeNull()
    expect(namedBy(every, ['how are the threads looking today?'])).toBeNull()
  })
})
