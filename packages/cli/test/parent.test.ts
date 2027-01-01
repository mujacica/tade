import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import {
  type Answers,
  LINE_MOST,
  PARENT_PROTOCOL,
  Parent,
  type Pipes,
  Refused,
} from '../src/parent.ts'

// The app at the other end of `tade serve --parent`, held in process: the
// pipes are stand-ins, so every line it is sent and every line it says is
// read here. `serve-parent.test.ts` runs the same over real pipes to a real
// Tade; this is what each line does, one at a time.

/** Pipes an app made, with what was written to them kept. */
function pipes(opts: { late?: boolean } = {}) {
  const stdin = Object.assign(new EventEmitter(), {
    encoding: null as string | null,
    paused: false,
    setEncoding(encoding: string) {
      this.encoding = encoding
      return this
    },
    pause() {
      this.paused = true
      return this
    },
  })
  const stdout = Object.assign(new EventEmitter(), {
    lines: [] as string[],
    write(text: string, done?: () => void) {
      stdout.lines.push(text)
      // An app that has stopped reading: the write is never said to be out.
      if (done && !opts.late) queueMicrotask(done)
      return true
    },
  })
  const stderr = new EventEmitter()
  const said = () => stdout.lines.map((line) => JSON.parse(line) as Record<string, unknown>)
  return { stdin, stdout, stderr, said, pipes: { stdin, stdout, stderr } as unknown as Pipes }
}

/** A process that only hears, which is all `hearing` asks of one. */
const asProcess = (emitter: EventEmitter) => emitter as unknown as Pick<NodeJS.Process, 'on'>

/** Until every answer already asked for is written: each is a promise or two deep. */
const settled = () => new Promise<void>((done) => setImmediate(done))

const KEY = 'k'.repeat(44)

describe('the app at the other end of the pipes', () => {
  it('reads its lines as text, and says each thing on a line of its own', () => {
    const p = pipes()
    const parent = new Parent(p.pipes)
    expect(p.stdin.encoding).toBe('utf8')
    parent.say({ type: 'starting', protocol: PARENT_PROTOCOL, version: '1', pid: 7, home: '/h' })
    parent.say({ type: 'ready', address: 'http://127.0.0.1:1', why: null })
    expect(p.stdout.lines.every((line) => line.endsWith('\n'))).toBe(true)
    expect(p.said().map((one) => one.type)).toEqual(['starting', 'ready'])
  })

  it('refuses what is asked before Tade is up, and answers it after', async () => {
    const p = pipes()
    const parent = new Parent(p.pipes)
    p.stdin.emit('data', '{"id":"1","do":"where"}\n')
    await settled()
    expect(p.said()).toEqual([
      { type: 'answer', id: '1', ok: false, code: 'not_ready', said: expect.any(String) },
    ])
    const asked: unknown[] = []
    parent.answerWith(async (ask) => {
      asked.push(ask)
      return { address: 'http://127.0.0.1:9', why: null }
    })
    p.stdin.emit('data', '{"id":"2","do":"where"}\n')
    await settled()
    expect(asked).toEqual([{ id: '2', do: 'where' }])
    expect(p.said()[1]).toEqual({
      type: 'answer',
      id: '2',
      ok: true,
      address: 'http://127.0.0.1:9',
      why: null,
    })
  })

  it('keeps the id and type of its own line whatever the answer says', async () => {
    const p = pipes()
    const parent = new Parent(p.pipes)
    parent.answerWith((async () => ({ type: 'ready', id: 'other', ok: false })) as Answers)
    p.stdin.emit('data', '{"id":"mine","do":"needs"}\n')
    await settled()
    expect(p.said()).toEqual([{ type: 'answer', id: 'mine', ok: true }])
  })

  it('says a refusal by its word, and anything else thrown as failed', async () => {
    const p = pipes()
    const parent = new Parent(p.pipes)
    parent.answerWith(async (ask) => {
      if (ask.do === 'pair') throw new Refused('revoked', 'that key was taken off the devices')
      throw new Error('the page would not load')
    })
    p.stdin.emit('data', `${JSON.stringify({ id: 'a', do: 'pair', key: KEY, label: 'Mac' })}\n`)
    p.stdin.emit('data', '{"id":"b","do":"sign-in","press":{"start":true}}\n')
    await settled()
    expect(p.said()).toEqual([
      {
        type: 'answer',
        id: 'a',
        ok: false,
        code: 'revoked',
        said: 'that key was taken off the devices',
      },
      { type: 'answer', id: 'b', ok: false, code: 'failed', said: 'the page would not load' },
    ])
  })

  it('puts a line together from the pieces it arrives in, and passes over blank ones', async () => {
    const p = pipes()
    const parent = new Parent(p.pipes)
    const asked: string[] = []
    parent.answerWith(async (ask) => {
      asked.push(ask.id)
      return {}
    })
    p.stdin.emit('data', '{"id":"one",')
    p.stdin.emit('data', '"do":"where"}\n\n   \n{"id":"two","do":"where"}')
    await settled()
    expect(asked).toEqual(['one'])
    p.stdin.emit('data', '\n')
    await settled()
    expect(asked).toEqual(['one', 'two'])
    expect(p.said()).toHaveLength(2)
  })

  describe('what it refuses as malformed', () => {
    it('a line that is not JSON, with no id to answer to', async () => {
      const p = pipes()
      new Parent(p.pipes)
      p.stdin.emit('data', 'where?\n')
      await settled()
      expect(p.said()).toEqual([
        { type: 'answer', id: null, ok: false, code: 'malformed', said: 'that line is not JSON' },
      ])
    })

    it('what cannot be asked, naming where it is wrong and answering its id where it has one', async () => {
      const p = pipes()
      new Parent(p.pipes)
      p.stdin.emit(
        'data',
        `${JSON.stringify({ id: 'p', do: 'pair', key: 'short', label: 'Mac' })}\n`,
      )
      p.stdin.emit('data', '{"id":"x","do":"where","extra":1}\n')
      p.stdin.emit('data', '{"do":"format the disk"}\n')
      p.stdin.emit('data', 'null\n')
      await settled()
      const said = p.said()
      expect(said.map((one) => [one.id, one.code])).toEqual([
        ['p', 'malformed'],
        ['x', 'malformed'],
        [null, 'malformed'],
        [null, 'malformed'],
      ])
      expect(said[0]?.said).toMatch(/^key: /)
      expect(said.every((one) => one.ok === false)).toBe(true)
    })

    it('a line longer than any it takes, once, and the next line is read as usual', async () => {
      const p = pipes()
      const parent = new Parent(p.pipes)
      parent.answerWith(async () => ({ here: true }))
      p.stdin.emit('data', `${'x'.repeat(LINE_MOST + 1)}\n{"id":"after","do":"where"}\n`)
      await settled()
      expect(p.said()).toEqual([
        {
          type: 'answer',
          id: null,
          ok: false,
          code: 'malformed',
          said: expect.stringMatching(/at most/),
        },
        { type: 'answer', id: 'after', ok: true, here: true },
      ])
    })

    it('a line still too long before it ends, said once however many pieces it comes in', async () => {
      const p = pipes()
      const parent = new Parent(p.pipes)
      parent.answerWith(async () => ({}))
      const piece = 'y'.repeat(LINE_MOST / 2 + 1)
      p.stdin.emit('data', piece)
      p.stdin.emit('data', piece)
      p.stdin.emit('data', piece)
      p.stdin.emit('data', piece)
      // The rest of that line is passed over, not read as a line of its own.
      p.stdin.emit('data', `${piece}\n{"id":"next","do":"where"}\n`)
      await settled()
      expect(p.said().map((one) => [one.id, one.ok])).toEqual([
        [null, false],
        ['next', true],
      ])
    })
  })

  describe('stopping', () => {
    it('answers a stop and stops, whether or not Tade was up to ask', async () => {
      const p = pipes()
      const parent = new Parent(p.pipes)
      let stops = 0
      parent.stopWith(() => stops++)
      p.stdin.emit('data', '{"id":"s","do":"stop"}\n')
      await settled()
      expect(p.said()).toEqual([{ type: 'answer', id: 's', ok: true }])
      expect(stops).toBe(1)
      // Asked again, or the app gone after it: still one stop.
      p.stdin.emit('data', '{"id":"t","do":"stop"}\n')
      p.stdin.emit('end')
      await settled()
      expect(stops).toBe(1)
    })

    it('stops at once where the stop came before anything could act on it', async () => {
      const p = pipes()
      const parent = new Parent(p.pipes)
      p.stdin.emit('data', '{"id":"s","do":"stop"}\n')
      await settled()
      let stops = 0
      parent.stopWith(() => stops++)
      expect(stops).toBe(1)
    })

    it.each([
      ['its input ending', (p: ReturnType<typeof pipes>) => p.stdin.emit('end')],
      ['its input closing', (p: ReturnType<typeof pipes>) => p.stdin.emit('close')],
      [
        'its input failing',
        (p: ReturnType<typeof pipes>) => p.stdin.emit('error', new Error('EPIPE')),
      ],
      [
        'its output failing',
        (p: ReturnType<typeof pipes>) => p.stdout.emit('error', new Error('EPIPE')),
      ],
      [
        'the log failing',
        (p: ReturnType<typeof pipes>) => p.stderr.emit('error', new Error('EPIPE')),
      ],
    ])('takes %s as the app gone: it stops, and writes to it no more', (_, goes) => {
      const p = pipes()
      const parent = new Parent(p.pipes)
      let stops = 0
      parent.stopWith(() => stops++)
      goes(p)
      expect(stops).toBe(1)
      parent.say({ type: 'stopped' })
      expect(p.stdout.lines).toEqual([])
    })
  })

  describe('a start that failed', () => {
    it('is said last, with the Tade that has the home, and lets go of the input', async () => {
      const p = pipes()
      const parent = new Parent(p.pipes)
      const held = { pid: 42, version: '1.2.3', address: null }
      await parent.failed('home_held', 'another Tade has this home open', held)
      expect(p.said()).toEqual([
        { type: 'failed', code: 'home_held', said: 'another Tade has this home open', held },
      ])
      expect(p.stdin.paused).toBe(true)
      parent.say({ type: 'stopped' })
      await parent.last({ type: 'stopped' })
      expect(p.stdout.lines).toHaveLength(1)
    })

    it('does not wait on an app that has stopped reading', async () => {
      const p = pipes({ late: true })
      const parent = new Parent(p.pipes)
      await parent.last({ type: 'stopping', again: false }, 5)
      expect(p.said()).toEqual([{ type: 'stopping', again: false }])
    })

    it('is said where the run throws, and thrown on for the log', async () => {
      const p = pipes()
      const parent = new Parent(p.pipes)
      const proc = new EventEmitter()
      await expect(
        parent.hearing(async () => {
          throw new Error('the config would not load')
        }, asProcess(proc)),
      ).rejects.toThrow('the config would not load')
      await settled()
      expect(p.said()).toEqual([
        { type: 'failed', code: 'error', said: 'the config would not load', held: null },
      ])
    })

    it('is said where nobody could catch it before Tade was up, and not after', async () => {
      const early = pipes()
      const before = new Parent(early.pipes)
      const proc = new EventEmitter()
      await before.hearing(async () => {
        proc.emit('uncaughtExceptionMonitor', 'a string thrown')
      }, asProcess(proc))
      await settled()
      expect(early.said()).toEqual([
        { type: 'failed', code: 'error', said: 'a string thrown', held: null },
      ])

      const late = pipes()
      const after = new Parent(late.pipes)
      const again = new EventEmitter()
      await after.hearing(async () => {
        after.say({ type: 'ready', address: null, why: 'listening nowhere' })
        again.emit('uncaughtExceptionMonitor', new Error('later'))
      }, asProcess(again))
      await settled()
      expect(late.said().map((one) => one.type)).toEqual(['ready'])
    })
  })
})
