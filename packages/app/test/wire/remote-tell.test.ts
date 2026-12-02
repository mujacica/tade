import { LinkError } from '@tade/remotes-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type Machine, NO_DETAIL, type RemoteLine, type RemoteTalk } from '../../src/machines.ts'
import { initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { ANSWER_MOST, answerIn, RemoteTalks, TELL_WAIT_MS } from '../../src/wire/remote-talk.ts'

// `tade_remote_tell` answers at once, so a turn that holds the one
// conversation's lease never waits on a turn that needs it; what the other
// machine's orchestrator said comes to this one's as a message of its own —
// the replies to this very message, whatever else was asked there meanwhile.

const NOW = Date.UTC(2026, 10, 22, 9, 0)
/** This machine, as vps's conversation names who asked. */
const OWN = 'device a1'

let n = 0
function line(kind: RemoteLine['kind'], text: string, over: Partial<RemoteLine> = {}): RemoteLine {
  n += 1
  return {
    id: `l${n}`,
    at: null,
    kind,
    from: kind === 'asked' ? OWN : null,
    text,
    tool: null,
    outcome: null,
    streaming: false,
    there: null,
    read: false,
    call: null,
    ...over,
  }
}

function talk(lines: readonly RemoteLine[], busy = false): RemoteTalk {
  return { lines, rev: 'b0', busy, whose: busy ? OWN : null, mine: true, more: 0 }
}

describe('the answer to what this machine passed on', () => {
  it('is nothing until that line’s own turn has begun', () => {
    const REF = '(message abc)'
    const earlier = [line('asked', 'how is it going'), line('reply', 'fine')]
    expect(answerIn(talk(earlier), REF)).toBeNull()
    // Taken, and waiting for the turn in flight: what that turn says is not the answer.
    const waits = [
      ...earlier,
      line('asked', `passed on ${REF}`, { waits: true }),
      line('reply', 'still on the other thing'),
    ]
    expect(answerIn(talk(waits, true), REF)).toBeNull()
  })

  it('ends where the next turn begins', () => {
    const REF = '(message abc)'
    const lines = [
      line('asked', `passed on ${REF}`),
      line('reply', 'for this'),
      line('asked', 'and then?', { from: 'device b2' }),
      line('reply', 'for b2'),
    ]
    expect(answerIn(talk(lines, true), REF)).toMatchObject({ text: 'for this', over: true })
  })

  it('says a problem there as one', () => {
    const lines = [
      line('asked', 'run the tests (message abc)'),
      line('problem', 'the model refused'),
    ]
    expect(answerIn(talk(lines), '(message abc)')).toMatchObject({
      text: '(problem there: the model refused)',
      replied: true,
      streaming: false,
    })
  })

  it('is cut at a reply’s length', () => {
    const lines = [line('asked', '(message abc)'), line('reply', 'x'.repeat(ANSWER_MOST * 2))]
    const came = answerIn(talk(lines), '(message abc)')
    expect(came?.text).toHaveLength(ANSWER_MOST)
    expect(came?.text.endsWith('…')).toBe(true)
  })
})

/**
 * A window linked to vps, whose conversation is `vps.talk`: what it asks is
 * kept in `sent`, `move` is vps's link saying its projection moved, and
 * `told` is what this machine's orchestrator was told.
 */
function linkedToVps(answers: (n: number) => Promise<{ status: number; body: unknown }> = ok) {
  let vps: Machine = {
    name: 'vps',
    link: 'live',
    rev: 3,
    said: null,
    asOf: NOW,
    heard: true,
    closed: false,
    seen: [],
    projects: [],
    spend: null,
    talk: talk([line('asked', 'how is it going'), line('reply', 'an old answer')]),
    detail: NO_DETAIL,
  }
  let state = initialState()
  const wire = {
    opts: {
      client: {
        events: async () => [{ detail: { text: 'ask the vps what it is running' } }],
      },
    },
    get state() {
      return state
    },
    put: (next: typeof state) => {
      state = next
    },
    now: () => NOW,
    draw: () => {},
  } as unknown as Wiring
  const listeners: Array<(name: string) => void> = []
  const sent: { said: string; key: string; rev: number }[] = []
  const told: string[] = []
  const talks = new RemoteTalks(wire, {
    reach: () => ({
      link: {
        request: async (
          _name: string,
          path: string,
          body: { said: string; key: string; rev: number },
        ) => {
          if (path !== '/api/ask/ask') return ok()
          sent.push({ said: body.said, key: body.key, rev: body.rev })
          return answers(sent.length)
        },
        watch: (listener: (name: string) => void) => {
          listeners.push(listener)
          return () => listeners.splice(listeners.indexOf(listener), 1)
        },
      } as never,
      remote: { session: { device: 'a1' } } as never,
      live: true,
    }),
    machines: () => ({ here: 'this Mac', remotes: [vps] }),
    skew: () => 0,
    orchestrator: () => ({
      started: true,
      note: (text) => told.push(text),
      tell: async (text) => {
        told.push(text)
      },
    }),
  })
  /** vps moved to this, as its link says. */
  const move = (next: Partial<Machine>) => {
    vps = { ...vps, ...next }
    for (const listener of [...listeners]) listener('vps')
  }
  /** The words there of the nth message, as they arrived. */
  const asked = (n: number) => sent[n]?.said ?? ''
  return {
    talks,
    sent,
    told,
    asked,
    move,
    lines: () => vps.talk?.lines ?? [],
    watching: () => listeners.length,
  }
}

async function ok(): Promise<{ status: number; body: unknown }> {
  return { status: 200, body: {} }
}

const ASK = { machine: 'vps', said: 'what is running?', asked: 'ask the vps' }

describe('passing something on to another machine', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is answered at once, though the turn there cannot begin until this one ends', async () => {
    // The laptop and the hub on 2 December: the hub is on a turn, or waits for
    // the lease this very turn holds. The tool call is over all the same.
    const { talks, told, move, asked, lines } = linkedToVps()
    move({ talk: talk(lines(), true) })
    const said = await talks.tell(ASK)
    expect(said).toContain('Passed on to the orchestrator on vps')
    expect(told).toEqual([])

    // This turn ends, the hub's begins, and its answer comes as a message.
    const ours = line('asked', asked(0))
    move({ talk: talk([...lines(), line('reply', 'the turn before'), ours], true) })
    move({ talk: talk([...lines(), line('reply', 'refunds and', { streaming: true })], true) })
    expect(told).toEqual([])
    move({ talk: talk([...lines().slice(0, -1), line('reply', 'refunds and the docs site')]) })
    await vi.waitFor(() => expect(told).toHaveLength(1))
    expect(told[0]).toContain('in its words')
    expect(told[0]?.endsWith('\n\nrefunds and the docs site')).toBe(true)
    expect(told[0]).not.toContain('the turn before')
  })

  it('gives each of two messages its own answer, in whatever order they are answered', async () => {
    const { talks, told, move, asked, lines, watching } = linkedToVps()
    await talks.tell(ASK)
    await talks.tell({ ...ASK, said: 'and what is failing?' })
    const [one, two] = [asked(0), asked(1)]
    move({
      talk: talk(
        [
          ...lines(),
          line('asked', two),
          line('reply', 'the tests'),
          line('asked', one, { waits: true }),
        ],
        true,
      ),
    })
    move({
      talk: talk([...lines().slice(0, -1), line('asked', one), line('reply', 'two agents')]),
    })
    await vi.waitFor(() => expect(told).toHaveLength(2))
    const failing = told.find((text) => text.includes('and what is failing?'))
    const running = told.find((text) => text.includes('what is running?'))
    expect(failing?.endsWith('the tests')).toBe(true)
    expect(running?.endsWith('two agents')).toBe(true)
    expect(watching()).toBe(0)
  })

  it('is still told the answer after the link went and came back', async () => {
    const { talks, told, move, asked, lines } = linkedToVps()
    await talks.tell(ASK)
    move({ talk: talk([...lines(), line('asked', asked(0))], true) })
    move({ link: 'down', said: 'its stream went quiet' })
    move({ link: 'live', said: null, talk: talk([...lines(), line('reply', 'two agents')]) })
    await vi.waitFor(() => expect(told).toHaveLength(1))
    expect(told[0]?.endsWith('two agents')).toBe(true)
  })

  it('says it may have arrived where nobody knows, and the same again is the same message', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let lost = true
    const { talks, sent } = linkedToVps(async () => {
      if (lost) throw new LinkError('timed out', 'vps did not answer within 15s')
      return ok()
    })
    const first = talks.tell(ASK).then(
      () => 'passed on',
      (err: Error) => err.message,
    )
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await first).toContain('may or may not have been said there')
    const tries = sent.length
    expect(tries).toBeGreaterThan(1)
    lost = false
    await talks.tell(ASK)
    expect(new Set(sent.map((one) => `${one.key} ${one.said}`)).size).toBe(1)
    // Known to have arrived: the same words later are another message.
    await talks.tell(ASK)
    expect(sent.at(-1)?.key).not.toBe(sent[0]?.key)
  })

  it('never calls words not sent because its picture had grown old, where a try before may have arrived', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const world = linkedToVps(async (n) => {
      // The first try was heard and its answer lost; a later one is refused for an old picture.
      if (n > 1) return ok()
      world.move({ rev: 40 })
      return { status: 409, body: { error: 'stale', said: 'that was an old screen' } }
    })
    const told = world.talks.tell(ASK)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await told).toContain('Passed on to the orchestrator on vps')
    // One message, asked again with what vps has now.
    expect(world.sent.map((one) => one.key)).toEqual([world.sent[0]?.key, world.sent[0]?.key])
    expect(world.sent.map((one) => one.rev)).toEqual([3, 40])
  })

  it('says nothing was sent only where nothing can have been', async () => {
    const { talks } = linkedToVps(async () => {
      throw new LinkError('failed', 'vps is down: its stream went quiet', false)
    })
    await expect(talks.tell(ASK)).rejects.toThrow('so nothing was sent')
  })

  it('says where the answer will be once it is no longer watched for', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { talks, told, asked, move, lines } = linkedToVps()
    await talks.tell({ ...ASK, said: 'rebuild everything' })
    move({ talk: talk([...lines(), line('asked', asked(0))], true) })
    await vi.advanceTimersByTimeAsync(TELL_WAIT_MS - 1)
    expect(told).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(told[0]).toContain(`within ${TELL_WAIT_MS / 60_000} minutes`)
    expect(told[0]).toContain("vps's tab")
  })
})
