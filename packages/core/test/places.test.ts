import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_URGENCY, EventType, type TadeEvent } from '../src/events.ts'
import { FEED_TYPES, STAYS_HERE } from '../src/feeds.ts'
import { SAMPLED_TYPES } from '../src/journal.ts'
import {
  channelIdFor,
  globMatches,
  PLACE_LINES,
  placeKey,
  placesFrom,
  TADE_HERE_PLACE,
  threadNamed,
  toldOf,
} from '../src/places.ts'

// Where threads live is told, never kept: each channel, rename, pin, mute,
// follow rule and archive is a journal line, and the places are their fold.
// Read from a fixture journal written in the shapes the real one holds — an
// unknown line in it included — never from hand-built `Places`.

const JOURNAL = new URL('../../../test/fixtures/journal/threads.jsonl', import.meta.url)
const lines = (): TadeEvent[] =>
  readFileSync(JOURNAL, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as TadeEvent)

let seq = 1000
const told = (type: string, detail: Record<string, unknown>): TadeEvent =>
  ({
    seq: ++seq,
    ts: '2026-12-27T12:00:00.000Z',
    type,
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

describe('the place lines', () => {
  it('are kinds of line the journal accepts, routine, never sampled, and stay on this machine', () => {
    for (const type of PLACE_LINES) {
      expect(EventType.safeParse(type).success, type).toBe(true)
      if (type === 'conversation_attached') continue
      expect(DEFAULT_URGENCY[type], type).toBe('routine')
      expect((SAMPLED_TYPES as readonly string[]).includes(type), type).toBe(false)
      expect(FEED_TYPES.includes(type), type).toBe(false)
      expect(STAYS_HERE[type], type).toBeTruthy()
    }
  })
})

describe('placesFrom', () => {
  it('folds a journal into channels, #tade-here first, and skips a line it does not know', () => {
    const places = placesFrom(lines())
    expect(places.channels.map((one) => one.key)).toEqual([
      TADE_HERE_PLACE,
      'channel:releases',
      'channel:incidents',
    ])
    expect(places.channels.find((one) => one.id === 'nope')).toBeUndefined()
    const releases = places.channels[1]
    expect(releases?.name).toBe('releases')
    expect(releases?.by).toBe('you')
    expect(releases?.follows).toEqual([
      { kind: 'task', projects: ['tade', 'tade-mobile'], match: 'release-*' },
    ])
    expect(places.channels[2]?.by).toBe('orchestrator')
  })

  it('keeps a channel’s id through a rename, so a follow rule and a link still point at it', () => {
    const places = placesFrom(lines())
    const incidents = places.channels.find((one) => one.id === 'incidents')
    expect(incidents?.name).toBe('incidents-24-7')
    expect(incidents?.key).toBe('channel:incidents')
    expect(incidents?.follows[0]?.match).toBe('sentry.new-errors:*')
  })

  it('round-trips archive and restore, and never archives #tade-here', () => {
    const places = placesFrom(lines())
    expect(places.channels.find((one) => one.id === 'incidents')?.archived).toBe(false)
    const more = placesFrom([
      ...lines(),
      told('place_archived', { place: 'channel:incidents' }),
      told('place_archived', { place: TADE_HERE_PLACE }),
      told('place_archived', { place: 'project:vrolta' }),
    ])
    expect(more.channels.find((one) => one.id === 'incidents')?.archived).toBe(true)
    expect(more.channels[0]?.archived).toBe(false)
    expect(more.archivedSections.has('vrolta')).toBe(true)
    const back = placesFrom([
      ...lines(),
      told('place_archived', { place: 'project:vrolta' }),
      told('place_restored', { place: 'project:vrolta' }),
    ])
    expect(back.archivedSections.has('vrolta')).toBe(false)
  })

  it('makes a channel once: the same id again changes nothing, and a section is never made', () => {
    const places = placesFrom([
      ...lines(),
      told('place_made', { place: 'channel:releases', name: 'other' }),
      told('place_made', { place: 'project:tade', name: 'tade' }),
      told('place_made', { place: 'channel:Bad Id', name: 'x' }),
      told('place_made', { place: 'channel:empty' }),
    ])
    expect(places.channels.find((one) => one.id === 'releases')?.name).toBe('releases')
    expect(places.channels.map((one) => one.id)).toEqual(['general', 'releases', 'incidents'])
  })

  it('reads #tade-here’s old lines as #general’s, rewriting nothing', () => {
    const old = told('thread_started', {
      thread: 'topic:old',
      home: 'channel:tade-here',
      title: 'From before',
    })
    const pin = told('place_pinned', { place: 'channel:tade-here' })
    const places = placesFrom([old, pin])
    expect(places.channels.map((one) => one.key)).toEqual(['channel:general'])
    expect(toldOf(places, 'topic:old').started?.home).toBe('channel:general')
    expect(places.pinned).toEqual(['channel:general'])
    expect(threadNamed(places, 'topic:old')).toEqual({ title: 'From before', home: '#general' })
    // The line itself still says what it said.
    expect(old.detail.home).toBe('channel:tade-here')
  })

  it('pins, mutes, follows and links, each taken back by its own line', () => {
    const base = placesFrom(lines())
    expect(base.pinned).toEqual(['topic:t1'])
    expect(toldOf(base, 'finding:github-tade:n-77').muted).toBe(true)
    expect(toldOf(base, 'task:tade/apns-push-sender').linked).toEqual(['channel:releases'])
    const rule = { kind: 'task', projects: ['tade', 'tade-mobile'], match: 'release-*' }
    const after = placesFrom([
      ...lines(),
      told('place_unpinned', { thread: 'topic:t1' }),
      told('place_pinned', { place: 'channel:incidents' }),
      told('thread_unmuted', { thread: 'finding:github-tade:n-77' }),
      told('thread_unlinked', { thread: 'task:tade/apns-push-sender', into: 'channel:releases' }),
      told('thread_linked', { thread: 'topic:t1', subject: 'pr:tade/618' }),
      told('place_unfollows', { place: 'channel:releases', rule }),
      told('place_muted', { place: 'project:vrolta' }),
    ])
    expect(after.pinned).toEqual(['channel:incidents'])
    expect(toldOf(after, 'finding:github-tade:n-77').muted).toBe(false)
    expect(toldOf(after, 'task:tade/apns-push-sender').linked).toEqual([])
    expect(toldOf(after, 'topic:t1').subjects).toEqual(['pr:tade/618'])
    expect(after.channels.find((one) => one.id === 'releases')?.follows).toEqual([])
    expect(after.mutedSections.has('vrolta')).toBe(true)
  })

  it('moves what was seen only forward, whichever surface looked last', () => {
    const places = placesFrom(lines())
    // The phone's look came after the window's and saw less: it takes nothing back.
    expect(toldOf(places, 'topic:t1').seenUpTo).toBe(Date.parse('2026-12-27T09:30:00.000Z'))
  })

  it('moves a topic and never a task’s thread, whose project is a fact of its task', () => {
    const places = placesFrom([
      ...lines(),
      told('thread_moved', { thread: 'topic:t1', from: 'channel:releases', into: 'project:tade' }),
      told('thread_moved', { thread: 'task:tade/apns-push-sender', into: 'channel:releases' }),
    ])
    expect(toldOf(places, 'topic:t1').movedTo).toBe('project:tade')
    expect(toldOf(places, 'task:tade/apns-push-sender').movedTo).toBeUndefined()
    expect(toldOf(places, 'topic:t1').started?.home).toBe('channel:releases')
  })

  it('reads a task made in a topic as that topic’s', () => {
    expect(placesFrom(lines()).attached.get('tade/release-notes')).toBe('topic:t1')
  })
})

describe('the small rules', () => {
  it('reads a place key, or nothing', () => {
    expect(placeKey('project:tade')).toBe('project:tade')
    expect(placeKey('channel:releases')).toBe('channel:releases')
    expect(placeKey('channel:Releases')).toBeNull()
    expect(placeKey('project:')).toBeNull()
    expect(placeKey(7)).toBeNull()
  })

  it('makes a channel id from a name, numbered past one taken', () => {
    expect(channelIdFor('#Release notes!', [])).toBe('release-notes')
    expect(channelIdFor('releases', ['releases', 'releases-2'])).toBe('releases-3')
    expect(channelIdFor('!!!', [])).toBeNull()
  })

  it('matches a glob whole', () => {
    expect(globMatches('release-*', 'release-0-6-0')).toBe(true)
    expect(globMatches('release-*', 'pre-release-1')).toBe(false)
    expect(globMatches('*-testflight', 'mobile-0-1-0-testflight')).toBe(true)
    expect(globMatches('a*b*c', 'axxbyyc')).toBe(true)
    expect(globMatches('a*b*c', 'axxcyyb')).toBe(false)
    expect(globMatches('exact', 'exact')).toBe(true)
  })
})
