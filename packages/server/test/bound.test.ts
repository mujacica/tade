import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import { placesFrom } from '@tade/core/places'
import { until } from '@tade/integrations-core/conformance'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import { ThreadWords } from '@tade/workbench/thread-words'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { BOUND_LINES, BoundBook, boundOf, channelsOf } from '../src/bound.ts'
import { Server } from '../src/server.ts'
import { SURFACE_TYPES, Surfaces } from '../src/surfaces.ts'

// A Tade channel bound to a channel on a platform (THREADS.md §3.6 point 3,
// §8 row 3.4): binding is the person's act, a bound channel's threads are
// posted there and the person's replies come back, and a thread in no bound
// channel never reaches the platform.

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

let seq = 0
const line = (type: TadeEvent['type'], detail: Record<string, unknown>, actor = 'u_1') =>
  ({
    seq: ++seq,
    ts: new Date(Date.UTC(2026, 11, 28, 9, 0, seq)).toISOString(),
    type,
    urgency: 'routine',
    lane: null,
    run: null,
    actor,
    for: 'u_1',
    detail,
  }) as TadeEvent

describe('which threads a binding carries', () => {
  const told = [
    line('place_made', { place: 'channel:releases', name: 'releases' }),
    line('place_made', { place: 'channel:ops', name: 'ops' }),
    line('thread_started', { thread: 'topic:a1', home: 'channel:releases', title: '0.6.0' }),
    line('thread_started', { thread: 'topic:b2', home: 'channel:general', title: 'lunch' }),
    line('thread_linked', { thread: 'topic:b2', into: 'channel:ops' }),
    line('place_follows', {
      place: 'channel:releases',
      rule: { kind: 'task', projects: ['tade'], match: 'release-*' },
    }),
    line('place_bound', { place: 'channel:releases', integration: 'slack', external: 'C1' }),
  ]

  it('carries a thread homed, linked or followed into a bound channel, and nothing else', () => {
    const places = placesFrom(told)
    expect(channelsOf('topic:a1', places, null)).toEqual(['channel:releases'])
    expect(channelsOf('topic:b2', places, null)).toEqual(['channel:general', 'channel:ops'])
    expect(channelsOf('task:tade/release-0-6', places, null)).toEqual(['channel:releases'])
    expect(boundOf('topic:a1', places, null)).toEqual([
      { place: 'channel:releases', integration: 'slack', external: 'C1' },
    ])
    expect(boundOf('task:tade/release-0-6', places, null)).toHaveLength(1)
    // #general and #ops are bound to nothing: nothing of theirs reaches a platform.
    expect(boundOf('topic:b2', places, null)).toEqual([])
    expect(boundOf('task:tade/fix-login', places, null)).toEqual([])
    // A run is where its line landed it.
    expect(boundOf('run:notes:2026-12-28T16:00:00Z', places, 'channel:releases')).toHaveLength(1)
    expect(boundOf('run:notes:2026-12-28T16:00:00Z', places, null)).toEqual([])
  })

  it('carries nothing for an archived channel, or once unbound', () => {
    const archived = placesFrom([...told, line('place_archived', { place: 'channel:releases' })])
    expect(boundOf('topic:a1', archived, null)).toEqual([])
    const unbound = placesFrom([
      ...told,
      line('place_unbound', { place: 'channel:releases', integration: 'slack', external: 'C1' }),
    ])
    expect(boundOf('topic:a1', unbound, null)).toEqual([])
  })

  it('counts a binding only where a person wrote it', () => {
    const book = new BoundBook()
    for (const one of told.slice(0, -1)) book.heard(one, 'u_1')
    book.heard(
      line(
        'place_bound',
        { place: 'channel:releases', integration: 'slack', external: 'C1' },
        'orchestrator:u_1',
      ),
      'u_1',
    )
    expect(book.boundOf('u_1', 'topic:a1')).toEqual([])
    expect(book.whose('slack', 'C1')).toBeNull()
    book.heard(told.at(-1) as TadeEvent, 'u_1')
    expect(book.boundOf('u_1', 'topic:a1')).toHaveLength(1)
    expect(book.whose('slack', 'C1')?.channel.key).toBe('channel:releases')
    // Another person's places are theirs: none of u_1's threads is carried for them.
    expect(book.boundOf('u_2', 'topic:a1')).toEqual([])
  })
})

/** A server, its surface layer, and the person's own Tade's thread words, as a held Tade writes them. */
async function bound() {
  const s = await Server.open({
    home: tmp('tade-bound-'),
    socket: true,
    journal: { batch: { events: 64, ms: 1 } },
  })
  open.push(s)
  const mine = (input: EventInput) => s.append(input.for == null ? { ...input, for: 'u_1' } : input)
  const words = new ThreadWords(s.home, mine)
  const heardSay: Array<{ thread: string; text: string; key: string }> = []
  const make = () =>
    new Surfaces({
      append: (input) => s.append(input),
      subscribe: (listener, types) => s.journal.subscribe(listener, { types: [...types] }),
      conversations: s.conversations,
      turns: s.turns,
      act: async () => ({ outcome: null, again: false, refused: 'no acts here' }),
      was: () => null,
      people: () => s.users,
      doings: () => () => {},
      lines: async () => [],
      origin: () => null,
      // The person's own Tade, taking words a platform thread said: into the thread, as theirs.
      threadSay: async (asker, thread, text, key) => {
        heardSay.push({ thread, text, key })
        return words.say(thread, text, { key, surface: 'device', author: `device ${asker.device}` })
      },
      trouble: () => {},
    })
  const surfaces = make()
  surfaces.start()
  open.push(surfaces)
  await s.linkIdentity('u_1', 'scripted:P1')
  const platform = new ScriptedIntegration()
  await surfaces.add(platform)
  const tell = (type: Exclude<TadeEvent['type'], 'warning'>, detail: Record<string, unknown>) =>
    s.append({ type, actor: 'u_1', for: 'u_1', detail })
  await tell('place_made', { place: 'channel:releases', name: 'releases' })
  await tell('thread_started', { thread: 'topic:a1', home: 'channel:releases', title: '0.6.0' })
  await tell('thread_started', { thread: 'topic:b2', home: 'channel:general', title: 'lunch' })
  return { s, surfaces, platform, words, heardSay, make }
}

const BY_TADE = { author: 'tade', surface: 'tade' }

describe('a bound channel, on a Tade Server', () => {
  it('posts nothing of a channel nobody bound', async () => {
    const { surfaces, platform, words } = await bound()
    await words.reply('topic:a1', 'Release notes drafted.', BY_TADE)
    await surfaces.settled()
    expect(platform.calls.filter((one) => one === 'say')).toEqual([])
  })

  it('is bound by the person’s command, posts its threads there, and takes their replies back', async () => {
    const { s, surfaces, platform, words, heardSay } = await bound()
    platform.command('bind #releases', 'P1', 'C9')
    await until('the answer', () => platform.answers.length === 1)
    expect(platform.answers[0]?.text).toContain('Bound')
    const [made] = await s.journal.read({ types: ['place_bound'] })
    expect(made).toMatchObject({
      actor: 'u_1',
      for: 'u_1',
      detail: { place: 'channel:releases', integration: 'scripted', external: 'C9' },
    })

    await words.reply('topic:a1', 'Release notes drafted.', BY_TADE)
    // A thread in #general, which is bound to nothing, still reaches nobody.
    await words.reply('topic:b2', 'Tacos.', BY_TADE)
    await surfaces.settled()
    const head = platform.shown({ integration: 'scripted', place: 'C9', thread: '' })
    expect(head).toHaveLength(1)
    expect(head[0]?.text).toContain('0.6.0')
    expect(head[0]?.text).toContain('#releases')
    const at = { integration: 'scripted', place: 'C9', thread: head[0]?.external ?? '' }
    expect(platform.shown(at).map((one) => one.text)).toEqual(['Release notes drafted.'])

    // The person replies in that thread: said in the Tade thread, and not posted back.
    platform.reply(at, 'ship it on friday', 'P1')
    await until('their words in Tade', () => heardSay.length === 1)
    expect(heardSay[0]).toMatchObject({ thread: 'topic:a1', text: 'ship it on friday' })
    const said = await until('the said line', async () =>
      (await s.journal.read({ types: ['said'] })).find((one) => one.detail.thread === 'topic:a1'),
    )
    expect(said.for).toBe('u_1')
    await surfaces.settled()
    expect(platform.shown(at)).toHaveLength(1)
    // Words said in Tade itself are posted, as theirs.
    await words.say('topic:a1', 'and tag it', { key: 'k-typed-1', surface: 'tade' })
    await surfaces.settled()
    expect(platform.shown(at).map((one) => one.text)).toEqual([
      'Release notes drafted.',
      '*You, in Tade:* and tag it',
    ])

    // Somebody else's reply there is passed over, never said in the person's thread.
    platform.reply(at, 'me too', 'P2')
    await surfaces.settled()
    expect(heardSay).toHaveLength(1)
    await until('passed over', async () =>
      (await s.journal.read({ types: ['surface_passed'] })).some((one) =>
        String(one.detail.why).includes('bound thread'),
      ),
    )

    // Unbound: nothing more is posted there.
    platform.command('unbind', 'P1', 'C9')
    await until('the unbind answer', () => platform.answers.length === 2)
    expect(platform.answers[1]?.text).toContain('Unbound')
    await words.reply('topic:a1', 'Tagged.', BY_TADE)
    await surfaces.settled()
    expect(platform.shown(at)).toHaveLength(2)
  })

  it('keeps its binding and its platform thread across a restart', async () => {
    const { s, surfaces, platform, words, make } = await bound()
    platform.command('bind #releases', 'P1', 'C9')
    await until('the answer', () => platform.answers.length === 1)
    await words.reply('topic:a1', 'Release notes drafted.', BY_TADE)
    await surfaces.settled()
    await surfaces.close()
    // Started again, from the journal alone, on the same platform.
    const again = make()
    again.remember(await s.journal.read({ types: [...BOUND_LINES] }))
    again.remember(await s.journal.read({ types: [...SURFACE_TYPES] }))
    again.start()
    open.push(again)
    await again.add(platform)
    await words.reply('topic:a1', 'Tagged.', BY_TADE)
    await again.settled()
    const head = platform.shown({ integration: 'scripted', place: 'C9', thread: '' })
    expect(head).toHaveLength(1)
    const at = { integration: 'scripted', place: 'C9', thread: head[0]?.external ?? '' }
    expect(platform.shown(at).map((one) => one.text)).toEqual(['Release notes drafted.', 'Tagged.'])
  })

  it('binds nothing for a channel the person does not have, or a place shared with another organisation', async () => {
    const { s, platform } = await bound()
    platform.command('bind #nowhere', 'P1', 'C9')
    await until('the answer', () => platform.answers.length === 1)
    expect(platform.answers[0]?.text).toContain('no channel called #nowhere')
    platform.sharedPlaces.add('C7')
    platform.command('bind #releases', 'P1', 'C7')
    await until('the second answer', () => platform.answers.length === 2)
    expect(platform.answers[1]?.text).toContain('shared with another organisation')
    expect(await s.journal.read({ types: ['place_bound'] })).toEqual([])
  })
})
