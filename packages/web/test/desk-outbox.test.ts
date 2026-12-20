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
import { AGAIN_MOST_MS, AGAIN_MS, lostSaid, outboxOf } from '../src/assets/next/outbox.js'

// A message from the press to the conversation: sent once whatever the signal
// does, in order, and never without its words.

const DEVICE = 'dev_7f3a9c21'

interface Answer {
  status: number
  body: Record<string, unknown> | null
}
const yes: Answer = { status: 200, body: { did: true, said: 'asked' } }
const none: Answer = { status: 0, body: null }
const no = (error: string, status = 409): Answer => ({ status, body: { error, said: error } })

interface Kept {
  key: string
  words: string
  at: number
  files: number
  maybe: boolean
  state: string
  said: string
  inbox?: string[]
}

/** What a browser keeps, shared by every page opened on it. `broken` keeps nothing. */
function browser(broken = false) {
  let held: Kept[] = []
  return {
    draft: () => ({ words: '', files: 0 }),
    setDraft: () => !broken,
    waiting: () => [...held],
    keys: () => (broken ? null : new Set(held.map((one) => one.key))),
    add: (one: Kept) => {
      if (!broken) held.push(one)
      return !broken
    },
    mark: (one: Kept) => {
      held = held.map((each) => (each.key === one.key ? one : each))
      return true
    },
    drop: (key: string) => {
      held = held.filter((each) => each.key !== key)
      return true
    },
  }
}

/** An outbox with a machine that answers as told, and a clock nobody waits for. */
function world(answers: (Answer | ((path: string) => Answer))[] = [], kept = browser()) {
  const asked: { path: string; body: Record<string, unknown> }[] = []
  const timers: { does: () => void; ms: number }[] = []
  let keys = 0
  let rev = 7
  const box = outboxOf({
    kept,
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
    kept,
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
    expect(at.kept.waiting()).toEqual([])
    expect(at.box.seen([line({ key: 'other' })], DEVICE)).toBe(false)
    expect(at.box.seen([line({ key: 'key1' })], DEVICE)).toBe(true)
    expect(at.box.all()).toEqual([])
  })

  it('that never arrived goes again with the same key and the newest revision', async () => {
    const at = world([none, no('stale'), yes])
    at.box.send('hello')
    await at.settled()
    expect(at.states()).toEqual(['hello:waiting'])
    expect(at.kept.waiting()).toMatchObject([{ key: 'key1', maybe: true }])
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

  it('waits, kept, while the machine cannot read its devices, and goes when it can', async () => {
    const at = world([no('unread'), yes])
    at.box.send('hello')
    await at.settled()
    expect(at.states()).toEqual(['hello:waiting'])
    expect(at.kept.waiting()).toMatchObject([{ key: 'key1' }])
    at.timers.at(-1)?.does()
    await at.settled()
    expect(at.states()).toEqual(['hello:sent'])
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

describe('what is kept past the page', () => {
  const file = (name: string) => ({ name, data: 'aGk=', picture: false, shown: null, id: null })

  it('comes back and goes by itself once there is a connection, where it never reached Tade', async () => {
    const first = world([no('stale')])
    first.box.send('hello')
    await first.settled()
    const next = world([yes], first.kept)
    next.box.restore()
    expect(next.states()).toEqual(['hello:waiting'])
    expect(next.asked).toEqual([])
    next.box.back()
    await next.settled()
    expect(next.asked.map((one) => [one.body.key, one.body.said])).toEqual([['key1', 'hello']])
    expect(next.states()).toEqual(['hello:sent'])
    expect(next.kept.waiting()).toEqual([])
    // Asked again, it brings back nothing that is already here.
    first.kept.add({ ...RECORD, key: 'key9' })
    next.box.restore()
    next.box.restore()
    expect(next.box.all().map((one) => one.key)).toEqual(['key9', 'key1'])
  })

  it('keeps the Inbox items handed with it, so a reload before it goes still hands them', async () => {
    const first = world([no('stale')])
    first.box.send('settle these', [], ['asked:q1', 'doc:tade/plan:plan.md'])
    await first.settled()
    expect(first.kept.waiting()[0]?.inbox).toEqual(['asked:q1', 'doc:tade/plan:plan.md'])
    const next = world([yes], first.kept)
    next.box.restore()
    next.box.back()
    await next.settled()
    expect(next.asked.map((one) => [one.body.said, one.body.inbox])).toEqual([
      ['settle these', ['asked:q1', 'doc:tade/plan:plan.md']],
    ])
    // One handed nothing keeps nothing of the sort.
    const plain = world([no('stale')])
    plain.box.send('just words')
    await plain.settled()
    expect(plain.kept.waiting()[0]).not.toHaveProperty('inbox')
  })

  it('that may have been sent is shown as that, and goes only on a press, as the same message', async () => {
    const first = world([none])
    first.box.send('hello')
    await first.settled()
    const next = world([yes], first.kept)
    next.box.restore()
    next.box.back()
    await next.settled()
    expect(next.states()).toEqual(['hello:maybe'])
    // It is not tried again now, so nothing says it is.
    expect(next.box.all()[0]?.said).toBe('')
    expect(next.asked).toEqual([])
    next.box.again('key1')
    await next.settled()
    expect(next.asked.map((one) => one.body.key)).toEqual(['key1'])
    expect(next.states()).toEqual(['hello:sent'])
  })

  it('in the air as the page closed may have been sent too', async () => {
    const kept = browser()
    const first = world([() => ({ status: 200, body: null })], kept)
    // Closed before any answer: what is kept is what was written before it was asked.
    let seen: Kept[] = []
    first.box.send('hello')
    seen = kept.waiting()
    expect(seen).toMatchObject([{ state: 'waiting', maybe: true }])
    await first.settled()
    const next = world([], browser())
    for (const one of seen) next.kept.add(one)
    next.box.restore()
    expect(next.states()).toEqual(['hello:maybe'])
  })

  it('is taken down, here and there, when the conversation has it', async () => {
    const first = world([none])
    first.box.send('hello')
    await first.settled()
    const next = world([], first.kept)
    next.box.restore()
    expect(next.box.seen([line({ key: 'key1' })], DEVICE)).toBe(true)
    expect(next.box.all()).toEqual([])
    expect(next.kept.waiting()).toEqual([])
  })

  it('has no picture or file, says so, and waits for them', async () => {
    const at = world([no('stale')])
    at.box.send('look', [file('a.txt'), file('b.txt')])
    await at.settled()
    expect(at.box.losing()).toBe(true)
    expect(JSON.stringify(at.kept.waiting())).not.toMatch(/aGk=|a\.txt/)
    const next = world([], at.kept)
    next.box.restore()
    next.box.back()
    next.box.again('key1')
    await next.settled()
    expect(next.asked).toEqual([])
    expect(next.box.all()[0]).toMatchObject({ state: 'refused', lost: 2, files: [] })
    expect(next.box.losing()).toBe(false)
    expect(next.kept.waiting()[0]?.files).toBe(2)
    expect(next.box.take('key1')).toMatchObject({ words: 'look', lost: 2 })
    expect(next.kept.waiting()).toEqual([])
    expect(lostSaid(2)).toContain('2 pictures or files')
  })

  it('goes when it is cleared, changed or sent again as another, and never from under one in the air', async () => {
    const at = world([no('locked', 403), no('locked', 403), yes])
    at.box.send('one')
    at.box.clear('key1')
    expect(at.box.all()).toHaveLength(1)
    await at.settled()
    at.box.send('two')
    await at.settled()
    expect(at.kept.waiting().map((one) => [one.key, one.state])).toEqual([
      ['key1', 'refused'],
      ['key2', 'refused'],
    ])
    at.box.clear('key1')
    at.box.clear('nobody')
    expect(at.states()).toEqual(['two:refused'])
    at.box.again('key2')
    expect(at.kept.waiting().map((one) => one.key)).toEqual(['key3'])
    await at.settled()
    expect(at.kept.waiting()).toEqual([])
  })

  it('cleared or sent in another tab does not go from this one', async () => {
    const kept = browser()
    kept.add({ ...RECORD })
    const one = world([], kept)
    const two = world([], kept)
    one.box.restore()
    two.box.restore()
    two.box.sync()
    expect(two.states()).toEqual(['hello:waiting'])
    one.box.clear('key1')
    two.box.back()
    await two.settled()
    expect(two.asked).toEqual([])
    expect(two.box.all()).toEqual([])
  })

  it('is asked about on closing where this browser keeps nothing, and is still sent', async () => {
    const at = world([none, yes], browser(true))
    at.box.send('hello')
    await at.settled()
    expect(at.box.losing()).toBe(true)
    at.box.back()
    await at.settled()
    expect(at.states()).toEqual(['hello:sent'])
    expect(at.box.losing()).toBe(false)
    const keeps = world([none])
    keeps.box.send('hello')
    await keeps.settled()
    expect(keeps.box.losing()).toBe(false)
  })
})

describe('an answer that is not a yes', () => {
  it('from Tade itself, as to /settings, is shown, is not sent, and is kept until it is changed', async () => {
    const said = 'Settings is a panel of the window.'
    const at = world([{ status: 200, body: { did: false, rev: 'b0', said } }, yes])
    at.box.send('/settings')
    at.box.send('next')
    await at.settled()
    expect(at.states()).toEqual(['/settings:answered', 'next:sent'])
    expect(at.box.all()[0]).toMatchObject({ said, maybe: false })
    expect(at.kept.waiting()).toMatchObject([{ words: '/settings', state: 'answered', said }])
    const next = world([], at.kept)
    next.box.restore()
    next.box.back()
    next.box.again('key1')
    await next.settled()
    expect(next.states()).toEqual(['/settings:answered'])
    expect(next.asked).toEqual([])
    expect(next.box.take('key1')?.words).toBe('/settings')
    expect(next.kept.waiting()).toEqual([])
    const wordless = world([{ status: 200, body: { did: false } }])
    wordless.box.send('/quit')
    await wordless.settled()
    expect(wordless.box.all()[0]).toMatchObject({ state: 'answered', said: '' })
  })

  it('that was cut short, or came from something in between, is tried as the same message', async () => {
    const at = world([{ status: 200, body: null }, { status: 502, body: null }, yes])
    at.box.send('hello')
    await at.settled()
    expect(at.box.all()[0]).toMatchObject({ state: 'waiting', maybe: true })
    at.box.back()
    await at.settled()
    expect(at.box.all()[0]).toMatchObject({ state: 'waiting', maybe: true })
    at.box.back()
    await at.settled()
    expect(at.asked.map((one) => one.body.key)).toEqual(['key1', 'key1', 'key1'])
    expect(at.states()).toEqual(['hello:sent'])
  })

  it('that is some page in between’s is not called unsent, and is the same message on a press', async () => {
    for (const odd of [
      { status: 403, body: null },
      { status: 404, body: { error: 'Not found' } },
      { status: 502, body: { error: 'Bad gateway' } },
    ]) {
      const at = world([odd, yes])
      at.box.send('hello')
      await at.settled()
      expect(at.box.all()[0]).toMatchObject({ maybe: true })
      at.box.back()
      at.box.again('key1')
      await at.settled()
      expect(at.asked.map((one) => one.body.key)).toEqual(['key1', 'key1'])
      expect(at.states()).toEqual(['hello:sent'])
    }
  })

  it('that says Tade cannot tell is not called unsent, and is another message only on a press', async () => {
    const at = world([none, no('unsure'), yes])
    at.box.send('hello')
    await at.settled()
    at.box.back()
    await at.settled()
    expect(at.states()).toEqual(['hello:maybe'])
    at.box.again('key1')
    await at.settled()
    expect(at.asked.map((one) => one.body.key)).toEqual(['key1', 'key1', 'key2'])
  })

  it('that refuses one whose first answer was lost is not called unsent either', async () => {
    const at = world([none, no('locked', 403), yes])
    at.box.send('hello')
    await at.settled()
    at.box.back()
    await at.settled()
    expect(at.box.all()[0]).toMatchObject({ state: 'maybe', said: 'locked' })
    at.box.again('key1')
    await at.settled()
    expect(at.asked.map((one) => one.body.key)).toEqual(['key1', 'key1', 'key1'])
  })
})

const RECORD: Kept = {
  key: 'key1',
  words: 'hello',
  at: 1_000_000,
  files: 0,
  maybe: false,
  state: 'waiting',
  said: '',
}
