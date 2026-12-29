import { describe, expect, it } from 'vitest'
import { ConfigSchema } from '../src/config.ts'
import { parseConfig } from '../src/config-file.ts'
import type { TadeEvent } from '../src/events.ts'
import { placesFrom } from '../src/places.ts'
import { settingsOf } from '../src/settings.ts'
import { threadArchiveDaysOf, threadsToArchive } from '../src/thread-models.ts'
import { threadFilesOf, threadsFrom } from '../src/threads.ts'

// Threads that went quiet, archived by themselves (design addendum, Amir 29 Dec): how many days
// each channel waits, which threads the sweep may never take, and the fold that brings one back
// the moment anything is said in it — with what went with a line, and its place in its file.

const DAY = 24 * 60 * 60_000
const NOW = Date.parse('2026-12-29T12:00:00.000Z')

let seq = 0
const line = (type: string, detail: Record<string, unknown>, at: number): TadeEvent =>
  ({
    seq: ++seq,
    ts: new Date(at).toISOString(),
    type,
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

const fold = (all: TadeEvent[]) => threadsFrom(all, { places: placesFrom(all), now: NOW })

describe('how many quiet days archive a thread', () => {
  it('is 14 where nothing says, every thread’s where it says, and a channel’s over that', () => {
    const none = ConfigSchema.parse({})
    expect(threadArchiveDaysOf(none, 'channel:general')).toEqual({ days: 14, from: 'default' })
    const every = ConfigSchema.parse({ threads: { archive_after_days: 30 } })
    expect(threadArchiveDaysOf(every, 'channel:general')).toEqual({ days: 30, from: 'threads' })
    const own = ConfigSchema.parse({
      threads: { archive_after_days: 30 },
      channels: { releases: { archive_after_days: 0 } },
    })
    expect(threadArchiveDaysOf(own, 'channel:releases')).toEqual({ days: 0, from: 'channel' })
    expect(threadArchiveDaysOf(own, 'channel:general').days).toBe(30)
  })

  it('parses 0 as never, and refuses a negative or a fraction by its path', () => {
    const off = parseConfig('threads:\n  archive_after_days: 0\n')
    expect(off.ok && off.config.threads.archive_after_days).toBe(0)
    const below = parseConfig('channels:\n  releases:\n    archive_after_days: -1\n')
    expect(!below.ok && below.issues[0]?.path).toBe('channels.releases.archive_after_days')
    const half = parseConfig('threads:\n  archive_after_days: 1.5\n')
    expect(!half.ok && half.issues[0]?.path).toBe('threads.archive_after_days')
  })

  it('is a row of Settings › Threads for every thread and for each channel, 0 offered', () => {
    const config = ConfigSchema.parse({ channels: { releases: { archive_after_days: 3 } } })
    const rows = settingsOf(config, [], {}, null, false, undefined, [
      { id: 'general', name: 'general' },
      { id: 'releases', name: 'releases' },
    ]).flatMap((group) => group.settings)
    const every = rows.find((one) => one.path === 'threads.archive_after_days')
    expect(every).toMatchObject({ value: '14', type: { kind: 'number', unit: 'days', from: 0 } })
    expect(rows.find((one) => one.path === 'channels.releases.archive_after_days')?.value).toBe('3')
    expect(rows.find((one) => one.path === 'channels.general.archive_after_days')?.value).toBe('')
  })
})

describe('which threads the sweep archives', () => {
  const config = ConfigSchema.parse({ channels: { keep: { archive_after_days: 0 } } })
  const quiet = (over: Partial<Parameters<typeof threadsToArchive>[1][number]> = {}) => ({
    key: 'topic:a',
    home: 'channel:general',
    last: NOW - 15 * DAY,
    pinned: false,
    archived: false,
    waiting: 0,
    ...over,
  })

  it('takes one quiet past its days, and never one pinned, asking, archived, kept or recent', () => {
    expect(threadsToArchive(config, [quiet()], NOW)).toEqual(['topic:a'])
    for (const kept of [
      quiet({ pinned: true }),
      quiet({ channelPinned: true }),
      quiet({ waiting: 1 }),
      quiet({ archived: true }),
      quiet({ home: 'channel:keep' }),
      quiet({ last: NOW - 13 * DAY }),
    ])
      expect(threadsToArchive(config, [kept], NOW)).toEqual([])
  })

  it('takes nothing where every thread says 0', () => {
    const off = ConfigSchema.parse({ threads: { archive_after_days: 0 } })
    expect(threadsToArchive(off, [quiet({ last: 0 })], NOW)).toEqual([])
  })
})

describe('the fold of a thread archived by Tade', () => {
  const started = line(
    'thread_started',
    {
      thread: 'topic:q',
      home: 'channel:general',
      title: 'Fan noise',
      said: 'why the fan',
      by: 'you',
    },
    NOW - 20 * DAY,
  )
  const archived = line(
    'thread_archived',
    { thread: 'topic:q', auto: true, by: 'tade' },
    NOW - 5 * DAY,
  )

  it('is archived and says Tade did it, until anything is said in it', () => {
    const before = fold([started, archived]).byKey.get('topic:q')
    expect(before?.archived).toBe(true)
    expect(before?.autoArchived).toBe(true)
    const reply = line(
      'said_back',
      { thread: 'topic:q', n: 2, author: 'agent', surface: 'tade' },
      NOW - DAY,
    )
    const after = fold([started, archived, reply]).byKey.get('topic:q')
    expect(after?.archived).toBe(false)
    expect(after?.autoArchived).toBeUndefined()
    // Its words are line 2 of its file: the fold keeps the number to read them by.
    expect(after?.lines.at(-1)).toMatchObject({ by: 'agent', says: '', n: 2 })
  })

  it('stays archived by a person whatever is said later, until restored', () => {
    const byHand = line('thread_archived', { thread: 'topic:q', by: 'you' }, NOW - 5 * DAY)
    const said = line('said', { thread: 'topic:q', text: 'still?', n: 2 }, NOW - DAY)
    const one = fold([started, byHand, said]).byKey.get('topic:q')
    expect(one?.archived).toBe(true)
    expect(one?.autoArchived).toBeUndefined()
  })
})

describe('what went with a line', () => {
  it('is kept by id on the person’s line, never a path, and a bad one is passed over', () => {
    const files = [
      { id: 'abcdef0123456789abcdef01', name: 'header.png', picture: true },
      { id: '../etc/passwd', name: 'x', picture: true },
      { id: 'abcdef0123456789abcdef02', name: 'notes.txt' },
    ]
    expect(threadFilesOf(files)).toEqual([
      { id: 'abcdef0123456789abcdef01', name: 'header.png', picture: true },
      { id: 'abcdef0123456789abcdef02', name: 'notes.txt', picture: false },
    ])
    const all = [
      line(
        'thread_started',
        { thread: 'topic:p', home: 'channel:general', title: 'Header', said: 'cut off', by: 'you' },
        NOW - DAY,
      ),
      line('said', { thread: 'topic:p', text: 'see this', n: 2, files }, NOW),
    ]
    const said = fold(all).byKey.get('topic:p')?.lines.at(-1)
    expect(said?.files?.map((one) => one.id)).toEqual([
      'abcdef0123456789abcdef01',
      'abcdef0123456789abcdef02',
    ])
  })
})
