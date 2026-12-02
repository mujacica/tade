import { describe, expect, it } from 'vitest'
import { ASK_BOUND, FILE_BYTES, FILES_BOUND } from '../src/asking.ts'
import {
  BYTES_MOST,
  drawnAt,
  FILES_MOST,
  namedFor,
  refusedFor,
  renamed,
  shrinks,
} from '../src/assets/next/attach.js'
import { sendSaid, WORDS_MOST } from '../src/assets/next/composer.js'
import { AGAIN_MOST_MS, AGAIN_MS, outboxOf } from '../src/assets/next/outbox.js'

// A message from the press to the conversation: sent once whatever the signal
// does, in order, and never without its words.

const DEVICE = 'dev_7f3a9c21'

interface Answer {
  status: number
  body: Record<string, unknown> | null
}
const yes: Answer = { status: 200, body: { said: 'asked' } }
const none: Answer = { status: 0, body: null }
const no = (error: string, status = 409): Answer => ({ status, body: { error, said: error } })

/** An outbox with a machine that answers as told, and a clock nobody waits for. */
function world(answers: (Answer | ((path: string) => Answer))[] = []) {
  const asked: { path: string; body: Record<string, unknown> }[] = []
  const timers: { does: () => void; ms: number }[] = []
  let keys = 0
  let rev = 7
  const box = outboxOf({
    ask: (_method, path, body) => {
      asked.push({ path, body })
      const next = answers.shift() ?? yes
      return Promise.resolve(typeof next === 'function' ? next(path) : next)
    },
    sentence: (answer) => String(answer.body?.said ?? 'went wrong'),
    rev: () => rev,
    was: () => 'b0',
    now: () => 1_000_000,
    key: () => {
      keys += 1
      return `key${keys}`
    },
    later: (does, ms) => {
      timers.push({ does, ms })
      return timers.length
    },
    unlater: () => {},
    changed: () => {},
  })
  return {
    box,
    asked,
    timers,
    moveTo: (to: number) => {
      rev = to
    },
    /** Everything waiting on a promise has had its turn. */
    settled: async () => {
      for (let n = 0; n < 40; n += 1) await Promise.resolve()
    },
    states: () => box.all().map((one) => `${one.words}:${one.state}`),
  }
}

const line = (over: Record<string, unknown>) => ({
  id: 'a',
  at: new Date(1_000_500).toISOString(),
  kind: 'asked',
  from: DEVICE,
  text: { words: 'hello' },
  ...over,
})

describe('a message', () => {
  it('is drawn at once, sent, and taken down when the conversation has it', async () => {
    const at = world()
    at.box.send('hello')
    expect(at.states()).toEqual(['hello:sending'])
    await at.settled()
    expect(at.states()).toEqual(['hello:sent'])
    expect(at.asked).toEqual([
      { path: '/api/ask/ask', body: { was: 'b0', key: 'key1', rev: 7, said: 'hello' } },
    ])
    expect(at.box.unsent()).toBe(false)
    expect(at.box.seen([line({ key: 'other' })], DEVICE)).toBe(false)
    expect(at.box.seen([line({ key: 'key1' })], DEVICE)).toBe(true)
    expect(at.box.all()).toEqual([])
  })

  it('that never arrived goes again with the same key and the newest revision', async () => {
    const at = world([none, no('stale'), yes])
    at.box.send('hello')
    await at.settled()
    expect(at.states()).toEqual(['hello:waiting'])
    expect(at.box.unsent()).toBe(true)
    at.moveTo(9)
    at.box.back()
    await at.settled()
    expect(at.states()).toEqual(['hello:waiting'])
    at.timers.at(-1)?.does()
    await at.settled()
    expect(at.states()).toEqual(['hello:sent'])
    expect(at.asked.map((one) => [one.body.key, one.body.rev])).toEqual([
      ['key1', 7],
      ['key1', 9],
      ['key1', 9],
    ])
  })

  it('waits longer each time there is no connection, and never longer than it says', async () => {
    const at = world(Array.from({ length: 9 }, () => none))
    at.box.send('hello')
    for (let n = 0; n < 8; n += 1) {
      await at.settled()
      at.timers.at(-1)?.does()
    }
    await at.settled()
    expect(at.timers[0]?.ms).toBe(AGAIN_MS)
    expect(at.timers[1]?.ms).toBe(AGAIN_MS * 2)
    expect(at.timers.at(-1)?.ms).toBe(AGAIN_MOST_MS)
  })

  it('typed while another waits goes after it, in the order they were typed', async () => {
    const at = world([none, yes, yes])
    at.box.send('one')
    await at.settled()
    at.box.send('two')
    await at.settled()
    expect(at.asked.map((one) => one.body.said)).toEqual(['one', 'one', 'two'])
    expect(at.states()).toEqual(['one:sent', 'two:sent'])
  })

  it('that was refused keeps its words, and what came after it still goes', async () => {
    const at = world([no('locked', 403), yes, yes])
    at.box.send('one')
    at.box.send('two')
    await at.settled()
    expect(at.states()).toEqual(['one:refused', 'two:sent'])
    expect(at.box.all()[0]?.said).toBe('locked')
    at.box.again('key1')
    await at.settled()
    expect(at.states()).toEqual(['one:sent', 'two:sent'])
    expect(at.asked.at(-1)?.body).toMatchObject({ said: 'one', key: 'key3' })
    at.box.again('key3')
    at.box.again('nobody')
    await at.settled()
    expect(at.asked).toHaveLength(3)
  })

  it('can be taken back to change while the machine does not have it, and not after', async () => {
    const at = world([no('locked', 403), yes])
    at.box.send('one')
    expect(at.box.take('key1')).toBeNull()
    await at.settled()
    expect(at.box.take('key1')?.words).toBe('one')
    expect(at.box.all()).toEqual([])
    at.box.send('two')
    await at.settled()
    expect(at.box.take('key2')).toBeNull()
    expect(at.box.take('nobody')).toBeNull()
    // Its answer was lost, so the machine may have it: changed, it would be said twice.
    const lost = world([none])
    lost.box.send('one')
    await lost.settled()
    expect(lost.box.all()[0]).toMatchObject({ state: 'waiting', maybe: true })
    expect(lost.box.take('key1')).toBeNull()
    const early = world([no('stale')])
    early.box.send('one')
    await early.settled()
    expect(early.box.take('key1')?.words).toBe('one')
  })

  it('that arrived while its answer was lost is not said twice', async () => {
    const at = world([none])
    at.box.send('hello')
    await at.settled()
    expect(at.box.seen([line({ key: 'key1' })], DEVICE)).toBe(true)
    at.timers[0]?.does()
    await at.settled()
    expect(at.asked).toHaveLength(1)
  })

  it('in the conversation before its own answer came back is taken down, and the next goes', async () => {
    const at = world()
    at.box.send('one')
    at.box.seen([line({ key: 'key1' })], DEVICE)
    at.box.send('two')
    await at.settled()
    expect(at.states()).toEqual(['two:sent'])
  })

  it('is known by its words from a Tade that sends no key, and only once, from here, since', async () => {
    const at = world()
    at.box.send('hello')
    at.box.send('hello')
    await at.settled()
    const old = line({ at: new Date(1).toISOString() })
    const other = line({ from: 'device other' })
    expect(at.box.seen([old, other, line({ text: null })], DEVICE)).toBe(false)
    expect(at.box.seen([line({})], DEVICE)).toBe(true)
    expect(at.box.all()).toHaveLength(1)
    expect(at.box.seen([line({ from: `device ${DEVICE}` })], DEVICE)).toBe(true)
    expect(at.box.seen([line({})], DEVICE)).toBe(false)
  })
})

describe('its files', () => {
  const file = (name: string) => ({ name, data: 'aGk=', picture: false, shown: null, id: null })

  it('go first, once each, and the words name them', async () => {
    const id = (path: string): Answer => ({ status: 200, body: { id: `${path.length}abc` } })
    const at = world([id, none, yes])
    at.box.send('look', [file('a.txt')])
    await at.settled()
    at.box.back()
    await at.settled()
    expect(at.asked.map((one) => one.path)).toEqual([
      '/api/ask/file',
      '/api/ask/ask',
      '/api/ask/ask',
    ])
    expect(at.asked[2]?.body.files).toEqual(['13abc'])
    expect(at.states()).toEqual(['look:sent'])
  })

  it('that are refused, or come back with no id, refuse the message by name', async () => {
    const at = world([no('too_big', 413), { status: 200, body: {} }])
    at.box.send('look', [file('a.txt')])
    await at.settled()
    expect(at.box.all()[0]).toMatchObject({ state: 'refused', said: 'too_big' })
    at.box.send('again', [file('b.txt')])
    await at.settled()
    expect(at.box.all()[1]).toMatchObject({ state: 'refused', said: 'b.txt was not taken.' })
    expect(at.asked.every((one) => one.path === '/api/ask/file')).toBe(true)
  })

  it('are held to what the machine takes, each with its reason', () => {
    expect([FILES_MOST, BYTES_MOST, WORDS_MOST]).toEqual([FILES_BOUND, FILE_BYTES, ASK_BOUND])
    expect(refusedFor({ name: 'a.txt', size: 10, type: 'text/plain' }, 0)).toBe('')
    expect(refusedFor({ name: 'a.txt', size: 10, type: '' }, FILES_MOST)).toContain('10 go with')
    expect(refusedFor({ name: '', size: 0, type: '' }, 0)).toContain('That file was not added')
    expect(refusedFor({ name: 'a.mov', size: BYTES_MOST + 1, type: 'video/mp4' }, 0)).toContain(
      'over 10 MB',
    )
    // A picture is drawn smaller first, so its weight now is not the one that goes.
    expect(refusedFor({ name: 'a.jpg', size: BYTES_MOST + 1, type: 'image/jpeg' }, 0)).toBe('')
  })

  it('that are large pictures are drawn smaller, and a moving one never is', () => {
    expect(drawnAt(4_000, 3_000)).toEqual({ width: 2_000, height: 1_500 })
    expect(drawnAt(300, 200)).toEqual({ width: 300, height: 200 })
    expect(drawnAt(100_000, 1)).toEqual({ width: 2_000, height: 1 })
    expect(shrinks('image/png', 100, 4_000, 10)).toBe(true)
    expect(shrinks('image/png', 5_000_000, 10, 10)).toBe(true)
    expect(shrinks('image/png', 100, 10, 10)).toBe(false)
    expect(shrinks('image/gif', 5_000_000, 4_000, 10)).toBe(false)
    expect(renamed('IMG_1.HEIC')).toBe('IMG_1.jpg')
    expect(renamed('.png')).toBe('picture.jpg')
    expect(namedFor({ name: 'image.png', type: 'image/png' }, 3)).toBe('pasted-3.png')
    expect(namedFor({ name: '', type: 'image/jpeg' }, 1)).toBe('pasted-1.jpg')
    expect(namedFor({ name: 'mine.png', type: 'image/png' }, 1)).toBe('mine.png')
  })
})

describe('the box', () => {
  it('says why what is typed does not go, and cuts none of it', () => {
    expect(sendSaid('hello', 0)).toEqual({ goes: true, said: '' })
    expect(sendSaid('  ', 0)).toEqual({ goes: false, said: '' })
    expect(sendSaid('', 1)).toEqual({ goes: false, said: 'Add a few words to say what it is.' })
    expect(sendSaid('x'.repeat(WORDS_MOST), 0).goes).toBe(true)
    expect(sendSaid('x'.repeat(WORDS_MOST + 12), 0)).toEqual({
      goes: false,
      said: '12 characters too long to send. Nothing is cut.',
    })
  })
})
