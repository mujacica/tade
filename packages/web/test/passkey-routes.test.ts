import { mkdtemp, rm } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { ConfigSchema } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { appendDevice, type Device, readDevices } from '../src/devices.ts'
import { type Answered, Passkeys } from '../src/passkeyed.ts'
import { CHALLENGE_MS, ENROL_MS, PROVE_TRIES, PROVE_WINDOW_MS } from '../src/passkeys.ts'
import type { Told } from '../src/serving.ts'
import { type Origin, type Surface, surfaceOf } from '../src/surface.ts'
import { provedFor, verbFor } from '../src/verbs.ts'
import { userIdOf } from '../src/webauthn.ts'
import { type Ceremony, SoftAuthenticator } from './authenticator.ts'

// The passkey's two routes by themselves, with real keys, real signatures and
// the real device file. `passkey.test.ts` holds them behind Caddy's socket, the
// guard and the sessions, which takes a setgid folder that not every machine
// allows (`setgid.ts`); these need none, so they are held wherever the suite
// runs.

const NAME = 'tade.example.com'
const STATED = `https://${NAME}`
const HOURS = 12
const HOUR = 3_600_000
const DEVICE = '00112233445566aa'
const PUBLIC: Origin = { scheme: 'https', host: NAME, listener: 'public' }

const homes: string[] = []
afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
})

function surface(): Surface {
  return surfaceOf(
    ConfigSchema.parse({ surfaces: { web: { enabled: true, public: NAME, passkey_hours: HOURS } } })
      .surfaces.web,
  )
}

interface Phone {
  home: string
  clock: { at: number }
  told: Told[]
  keys: Passkeys
  /** The device as the file has it now. */
  device(): Promise<Device>
  send(name: string, body: string, origin?: Origin): Promise<Answered>
  challenge(): Promise<{ ceremony: string; options: { challenge: string } }>
  answer(body: unknown): Promise<Answered>
}

/** A phone that paired at the public name a moment ago. */
async function phone(host = NAME): Promise<Phone> {
  const home = await mkdtemp(join(tmpdir(), 'tade-passkey-'))
  homes.push(home)
  const clock = { at: Date.now() }
  await pairedAgain(home, clock.at, host)
  const told: Told[] = []
  const keys = new Passkeys({
    home,
    surface: surface(),
    now: () => clock.at,
    tell: (said) => told.push(said),
  })
  const device = async () => {
    const one = (await readDevices(home)).devices.find((each) => each.id === DEVICE)
    if (one === undefined) throw new Error('the device was paired above')
    return one
  }
  const send = async (name: string, body: string, origin = PUBLIC) => {
    const req = Object.assign(Readable.from([Buffer.from(body)]), {
      headers: { 'content-length': String(Buffer.byteLength(body)) },
    }) as unknown as IncomingMessage
    return keys.carry(name, { req, origin }, await device(), STATED)
  }
  return {
    home,
    clock,
    told,
    keys,
    device,
    send,
    challenge: async () => {
      const got = await send('passkey challenge', '{}')
      if ('refusal' in got) throw new Error(`no challenge: ${got.refusal.error}`)
      return got.body as Awaited<ReturnType<Phone['challenge']>>
    },
    answer: (body) => send('passkey answer', JSON.stringify(body)),
  }
}

function pairedAgain(home: string, at: number, host = NAME): Promise<unknown> {
  return appendDevice(home, {
    kind: 'paired',
    device: DEVICE,
    at: new Date(at).toISOString(),
    label: 'iPhone',
    digest: 'd'.repeat(64),
    host,
    csrf: 'c'.repeat(43),
    until: new Date(at + 30 * 24 * HOUR).toISOString(),
    from: '203.0.113.7',
  })
}

const about = (options: { challenge: string }, over: Partial<Ceremony> = {}): Ceremony => ({
  challenge: options.challenge,
  origin: STATED,
  rpId: NAME,
  ...over,
})

/** What a refusal was, or that it was none. */
const refusal = (got: Answered) => ('refusal' in got ? got.refusal.error : 'answered')

async function enrolled(): Promise<{ p: Phone; box: SoftAuthenticator }> {
  const p = await phone()
  const box = new SoftAuthenticator()
  const { options } = await p.challenge()
  expect(refusal(await p.answer(box.make(about(options))))).toBe('answered')
  return { p, box }
}

const lines = (p: Phone) => p.told.flatMap((one) => (one.type === 'web_proved' ? [one.detail] : []))

describe('making a passkey', () => {
  it('is offered in the minutes after pairing, kept, and good for the hours set', async () => {
    const p = await phone()
    const set = await p.challenge()
    expect(set.ceremony).toBe('create')
    const box = new SoftAuthenticator()
    expect(await p.answer(box.make(about(set.options)))).toEqual({
      body: { made: true, until: new Date(p.clock.at + HOURS * HOUR).toISOString() },
    })
    const kept = (await p.device()).passkey
    expect(kept?.id).toBe(Buffer.from(box.id).toString('base64url'))
    expect(kept).toMatchObject({ alg: -7, counter: 0, transports: ['internal', 'hybrid'] })
    expect(lines(p)).toEqual([{ device: DEVICE, ceremony: 'create', state: 'made', synced: false }])
  })

  it('is not offered once those minutes are up', async () => {
    const p = await phone()
    p.clock.at += ENROL_MS
    expect(refusal(await p.send('passkey challenge', '{}'))).toBe('not_offered')
  })

  it('is refused over one another tab made between the challenge and the answer', async () => {
    const p = await phone()
    const { options } = await p.challenge()
    const first = { id: 'a'.repeat(43), key: 'k'.repeat(120) }
    await appendDevice(p.home, {
      kind: 'passkey',
      device: DEVICE,
      at: new Date(p.clock.at).toISOString(),
      ...first,
      alg: -7,
      counter: 0,
      synced: true,
      transports: [],
    })
    const late = await p.answer(new SoftAuthenticator().make(about(options)))
    expect(refusal(late)).toBe('unproven')
    expect(lines(p)).toEqual([
      { device: DEVICE, ceremony: 'create', state: 'refused', why: 'it already has one' },
    ])
    expect((await p.device()).passkey?.id).toBe(first.id)
  })

  it('is refused for another site’s answer, which spends the challenge it answered', async () => {
    const p = await phone()
    const { options } = await p.challenge()
    const box = new SoftAuthenticator()
    const forged = box.make(about(options, { origin: 'https://evil.example' }))
    expect(refusal(await p.answer(forged))).toBe('unproven')
    expect(String(lines(p)[0]?.why)).toContain('origin')
    // Answered properly now, it is a challenge nobody set.
    expect(refusal(await p.answer(box.make(about(options))))).toBe('stale')
    expect((await p.device()).passkey).toBeNull()
  })
})

describe('using it', () => {
  it('proves the device again, for the hours set from then', async () => {
    const { p, box } = await enrolled()
    p.clock.at += 13 * HOUR
    const set = await p.challenge()
    expect(set.ceremony).toBe('get')
    const answer = box.prove(about(set.options), { userHandle: userIdOf(DEVICE) })
    expect(await p.answer(answer)).toEqual({
      body: { proved: true, until: new Date(p.clock.at + HOURS * HOUR).toISOString() },
    })
    expect((await p.device()).passkey?.proved).toBe(p.clock.at)
    expect(lines(p).at(-1)).toEqual({ device: DEVICE, ceremony: 'get', state: 'proved' })

    // That answer again, to the next challenge, proves nothing.
    p.clock.at += 13 * HOUR
    await p.challenge()
    expect(refusal(await p.answer(answer))).toBe('unproven')
  })

  it('is refused for another box’s signature, and for a device whose passkey went', async () => {
    const { p, box } = await enrolled()
    const other = await p.challenge()
    const signed = box.prove(about(other.options), { signer: new SoftAuthenticator() })
    expect(refusal(await p.answer(signed))).toBe('unproven')
    expect(lines(p).at(-1)).toMatchObject({ ceremony: 'get', state: 'refused' })

    const set = await p.challenge()
    // Paired again, it is a device with no passkey.
    await pairedAgain(p.home, p.clock.at)
    expect(refusal(await p.answer(box.prove(about(set.options))))).toBe('unproven')
    expect(lines(p).at(-1)).toMatchObject({ state: 'refused', why: 'it has none' })
  })

  it('slows a device that keeps failing, a right answer included, and only for a while', async () => {
    const { p, box } = await enrolled()
    for (let n = 0; n < PROVE_TRIES; n++) {
      const { options } = await p.challenge()
      const wrong = box.prove(about(options, { hashedRpId: 'evil.example' }))
      expect(refusal(await p.answer(wrong))).toBe('unproven')
    }
    const { options } = await p.challenge()
    const slowed = await p.answer(box.prove(about(options)))
    expect(refusal(slowed)).toBe('slow_down')
    expect('refusal' in slowed && slowed.refusal.after).toBeGreaterThan(0)
    p.clock.at += PROVE_WINDOW_MS
    const again = await p.challenge()
    expect(refusal(await p.answer(box.prove(about(again.options))))).toBe('answered')
  })
})

describe('a request that asks for neither', () => {
  it('is nothing to answer: no challenge, one that ran out, one forgotten', async () => {
    const p = await phone()
    const box = new SoftAuthenticator()
    const none = box.make(about({ challenge: 'x'.repeat(43) }))
    expect(refusal(await p.answer(none))).toBe('stale')
    const late = await p.challenge()
    p.clock.at += CHALLENGE_MS
    expect(refusal(await p.answer(box.make(about(late.options))))).toBe('stale')
    const forgotten = await p.challenge()
    p.keys.clear()
    expect(refusal(await p.answer(box.make(about(forgotten.options))))).toBe('stale')
    expect((await p.device()).passkey).toBeNull()
  })

  it('names nothing: a body with a field in it, a list, and one that is not JSON', async () => {
    const p = await phone()
    for (const body of ['{"device":"ffeeddccbbaa9988"}', '[]', 'null', '"x"', '{not json']) {
      expect(refusal(await p.send('passkey challenge', body)), body).toBe('malformed')
    }
  })

  it('is not from here: this machine’s own listener, another name, a page in the clear', async () => {
    const p = await phone()
    const from = (over: Partial<Origin>) =>
      p.send('passkey challenge', '{}', { ...PUBLIC, ...over })
    expect(refusal(await from({ listener: 'loopback' }))).toBe('not_offered')
    expect(refusal(await from({ host: 'other.example.com' }))).toBe('not_offered')
    expect(refusal(await from({ scheme: 'http' }))).toBe('locked')
    const elsewhere = await phone('old.example.com')
    expect(refusal(await elsewhere.send('passkey challenge', '{}'))).toBe('not_offered')
  })
})

describe('a passkey used for one press', () => {
  const BODY = { machine: 'here', was: 'w1', key: 'abcdefgh12345678', rev: 4 }
  const ENABLE = { ...BODY, kind: 'server', name: 'linear' }
  const asked = (verb: string, body: object) => JSON.stringify({ act: { verb, body: { ...body } } })
  const actFor = (verb: string, body: object) => {
    const read = verbFor(verb)?.read(body)
    if (read === undefined || !read.ok) throw new Error(`${verb} did not parse`)
    return provedFor(DEVICE, read.asked)
  }
  const ACT = actFor('enable', ENABLE)

  async function set(p: Phone, verb = 'enable', body: object = ENABLE) {
    const got = await p.send('passkey challenge', asked(verb, body))
    if ('refusal' in got) throw new Error(got.refusal.error)
    return got.body as { ceremony: string; options: { challenge: string } }
  }
  const proved = async (p: Phone, act: string, proof: unknown, at: Origin = PUBLIC) =>
    (await p.keys.proveAct(at, await p.device(), act, proof))?.error ?? 'proved'

  it('is good for that press, once, and written down', async () => {
    const { p, box } = await enrolled()
    const got = await set(p)
    expect(got.ceremony).toBe('get')
    const proof = box.prove(about(got.options))
    expect(await proved(p, ACT, proof)).toBe('proved')
    expect(lines(p).at(-1)).toMatchObject({ ceremony: 'get', state: 'proved' })
    // The very same answer again: its challenge is gone.
    expect(await proved(p, ACT, proof)).toBe('unproven')
  })

  it('is no good for another thing, another press or another screen', async () => {
    for (const other of [
      actFor('enable', { ...ENABLE, name: 'sentry' }),
      actFor('enable', { ...ENABLE, kind: 'extension' }),
      actFor('enable', { ...ENABLE, was: 'w2' }),
      actFor('enable', { ...ENABLE, key: 'zzzzzzzz12345678' }),
      actFor('tool', { ...ENABLE, on: false }),
      actFor('publish', { ...BODY, name: 'linear' }),
    ]) {
      const { p, box } = await enrolled()
      const { options } = await set(p)
      expect(await proved(p, other, box.prove(about(options)))).not.toBe('proved')
      // And it is spent: it does not do the one it was for either.
      expect(await proved(p, ACT, box.prove(about(options)))).toBe('unproven')
    }
  })

  it('is good for one move: that task, that machine, and what was shown', async () => {
    const move = {
      project: 'app',
      task: 'app/landing',
      to: 'vps',
      was: 'w1',
      key: 'abcdefgh12345678',
      rev: 4,
    }
    for (const over of [{ task: 'app/other' }, { to: 'studio' }, { was: 'w2' }]) {
      const { p, box } = await enrolled()
      const { options } = await set(p, 'move', move)
      const other = actFor('move', { ...move, ...over })
      expect(await proved(p, other, box.prove(about(options)))).not.toBe('proved')
    }
    const { p, box } = await enrolled()
    const { options } = await set(p, 'move', move)
    expect(await proved(p, actFor('move', move), box.prove(about(options)))).toBe('proved')
  })

  it('is good for one comment’s very words, where they go and who they go out as', async () => {
    const said = {
      project: 'app',
      was: 'c1',
      key: 'abcdefgh12345678',
      rev: 4,
      review: 412,
      thread: 'PRRT_1',
      as: 'mona',
      words: 'Exactly this',
    }
    for (const over of [
      { words: 'Exactly this.' },
      { review: 413 },
      { thread: '' },
      { as: 'lee' },
      { was: 'c2' },
      { key: 'zzzzzzzz12345678' },
      {},
    ]) {
      const { p, box } = await enrolled()
      const { options } = await set(p, 'comment', said)
      const got = await proved(
        p,
        actFor('comment', { ...said, ...over }),
        box.prove(about(options)),
      )
      if (Object.keys(over).length === 0) expect(got).toBe('proved')
      else expect(got, JSON.stringify(over)).not.toBe('proved')
    }
  })

  it('is never the bar’s, nor the bar’s for it', async () => {
    const { p, box } = await enrolled()
    const bar = await p.challenge()
    expect(await proved(p, ACT, box.prove(about(bar.options)))).toBe('unproven')
    const act = await set(p)
    const answered = await p.send('passkey answer', JSON.stringify(box.prove(about(act.options))))
    expect(refusal(answered)).not.toBe('answered')
    // Neither replaced the other: the press's is still there.
    expect(await proved(p, ACT, box.prove(about(act.options)))).toBe('proved')
  })

  it('is refused unsigned, signed by another key, too old, or with no challenge', async () => {
    const { p, box } = await enrolled()
    expect(await proved(p, ACT, undefined)).toBe('unproven')
    const other = await set(p)
    expect(await proved(p, ACT, new SoftAuthenticator().prove(about(other.options)))).not.toBe(
      'proved',
    )
    const shaped = await set(p)
    expect(await proved(p, ACT, { id: 'x', was: shaped.options.challenge })).not.toBe('proved')
    const old = await set(p)
    p.clock.at += CHALLENGE_MS + 1
    expect(await proved(p, ACT, box.prove(about(old.options)))).toBe('unproven')
  })

  it('is slowed down after too many that did not hold', async () => {
    const { p, box } = await enrolled()
    for (let n = 0; n < PROVE_TRIES; n++) {
      const { options } = await set(p)
      await proved(p, ACT, new SoftAuthenticator().prove(about(options)))
    }
    // Asking is slowed with the same count, so a good one waits too.
    expect(await proved(p, ACT, box.prove(about({ challenge: 'x' })))).toBe('slow_down')
    p.clock.at += PROVE_WINDOW_MS + 1
    const { options } = await set(p)
    expect(await proved(p, ACT, box.prove(about(options)))).toBe('proved')
  })

  it('is set only for a press that uses one, and only with a passkey to use', async () => {
    const { p } = await enrolled()
    for (const body of [
      asked('note', { ...BODY, change: 'add', note: '', words: 'x', scope: '' }),
      asked('enable', { ...ENABLE, command: 'sh' }),
      asked('nothing', ENABLE),
      JSON.stringify({ act: { verb: 'enable', body: ENABLE }, more: 1 }),
    ]) {
      expect(refusal(await p.send('passkey challenge', body)), body).toBe('malformed')
    }
    // It never makes one: a device without a passkey is sent to the machine.
    const without = await phone()
    expect(refusal(await without.send('passkey challenge', asked('enable', ENABLE)))).toBe(
      'at_machine',
    )
    expect(await proved(without, ACT, {})).toBe('at_machine')
  })

  it('works nowhere a passkey does not', async () => {
    const { p, box } = await enrolled()
    const { options } = await set(p)
    const proof = box.prove(about(options))
    for (const at of [
      { scheme: 'http', host: '127.0.0.1', listener: 'loopback' },
      { scheme: 'https', host: 'box.tail.ts.net', listener: 'loopback' },
      { scheme: 'https', host: 'other.example.com', listener: 'public' },
    ] satisfies Origin[]) {
      expect(await proved(p, ACT, proof, at), at.host).toBe('at_machine')
    }
    expect(await proved(p, ACT, proof, { ...PUBLIC, scheme: 'http' })).not.toBe('proved')
    expect(await proved(p, ACT, proof)).toBe('proved')
  })
})
