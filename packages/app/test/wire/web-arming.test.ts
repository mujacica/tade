import { type Arm, LOCAL } from '@tade/core'
import { chatRev, type Device } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { armingFor, narrowed, webAsking } from '../../src/wire/web-asking.ts'

// What the `ToolHost` is asked at every call, over the cases the lease cannot
// answer on its own.
//
// **The lease is taken when the words are handed over and held until the turn
// ends**, which is right for attributing a tool call and wrong as the last
// word on what that call may do: one turn is seconds, and seconds is exactly
// long enough for somebody who has just realised they lost a phone to press
// Disconnect. So the arm is re-checked against the device record at every
// call, and it can only ever take away.

const DEVICE = 'a1b2c3d4e5f60718'

/** What a turn whose device has gone reaches: nothing, under its id. */
const NOTHING: Arm = { how: 'remote', device: DEVICE }

/** The person's own phone, as a turn of theirs starts. */
const yours: Arm = { how: 'owner', device: DEVICE, theirs: true }

describe('the arm, re-checked against the record', () => {
  it('leaves a local turn alone, because there is nothing to narrow', () => {
    expect(narrowed(LOCAL, () => null)).toBe(LOCAL)
  })

  it('takes everything off a device that is no longer paired', () => {
    // The id stays — the audit needs it — and everything else goes. What is
    // left reaches nothing: every gated method refuses, and the one read it
    // could make is answered by `seen`, which throws for a device that is gone.
    expect(narrowed(yours, () => null)).toEqual(NOTHING)
  })

  it('never widens an arm that is already narrowed, paired or not', () => {
    expect(narrowed(NOTHING, () => ({}))).toEqual(NOTHING)
    expect(narrowed(NOTHING, () => null)).toEqual(NOTHING)
  })

  it('keeps the person’s own phone as them while it is paired, and nothing once revoked', () => {
    // Revoking is the safety net and it is instant: a device disconnected
    // mid-turn reaches nothing from the next call on.
    expect(narrowed(yours, () => ({}))).toBe(yours)
    expect(narrowed(yours, () => null)).toEqual(NOTHING)
    // An old machine link reaches nothing: machine links are gone.
    expect(narrowed(yours, () => ({ owner: true }))).toEqual(NOTHING)
  })
})

describe('what is handed over, and what it writes down', () => {
  it('narrows the lease before anything is asked of it', async () => {
    const lines: Record<string, unknown>[] = []
    const seen: Arm[] = []
    const arming = armingFor({
      arm: () => yours,
      paired: () => null,
      seen: async (arm) => {
        seen.push(arm)
        return {}
      },
      log: async (event) => {
        lines.push(event)
        return {}
      },
      note: () => {},
    })
    expect(arming.arm()).toEqual(NOTHING)
    await arming.seen(arming.arm())
    expect(seen[0]).toEqual(NOTHING)
  })

  it('writes a refusal down under the device, and never one for a local turn', () => {
    const lines: Record<string, unknown>[] = []
    const arming = armingFor({
      arm: () => NOTHING,
      paired: () => ({}),
      seen: async () => ({}),
      log: async (event) => {
        lines.push(event)
        return {}
      },
      note: () => {},
    })
    arming.refused(NOTHING, 'config/change', 'needs the person at the machine')
    arming.refused(LOCAL, 'config/change', 'never happens')
    expect(lines).toEqual([
      {
        type: 'web_did',
        detail: {
          device: DEVICE,
          tool: 'config/change',
          state: 'refused',
          why: 'needs the person at the machine',
        },
      },
    ])
  })

  it('says so in the window when the journal would not take the line', async () => {
    // A journal that will not take a line is not a reason the refusal does not
    // happen — but it may not be swallowed either, because `web_did` is the
    // audit and "every act one takes is in the journal under its id" would
    // quietly stop being true.
    const said: string[] = []
    const arming = armingFor({
      arm: () => NOTHING,
      paired: () => null,
      seen: async () => ({}),
      log: () => Promise.reject(new Error('the disk is full')),
      note: (one) => said.push(one),
    })
    arming.refused(NOTHING, 'worker/steer', 'needs the person at the machine')
    await Promise.resolve()
    await Promise.resolve()
    expect(said).toEqual([`a refusal from ${DEVICE} could not be written down`])
  })
})

describe('the person’s own device, built at the turn', () => {
  // Every paired phone is the person: the keyboard's reach from any door the
  // guard let it through, and what they typed kept as their own words.
  const device = (over: Partial<Device> = {}): Device => ({
    id: DEVICE,
    label: 'phone',
    digest: 'a'.repeat(64),
    host: 'tade.example.com',
    csrf: 'x'.repeat(43),
    until: Date.now() + 86_400_000,
    pairedAt: Date.now(),
    clear: false,
    from: '203.0.113.9',
    revoked: null,
    owner: false,
    passkey: null,
    ...over,
  })

  async function asked(one: Device) {
    const armed: Arm[] = []
    const theirs: string[] = []
    const asking = webAsking({
      talking: () => true,
      devices: () => [one],
      seen: () => ({ busy: false, whose: '' }),
      ask: async (_said, arm) => {
        armed.push(arm)
      },
      stop: async () => false,
      said: () => {},
      theirs: (text) => theirs.push(text),
      now: () => Date.now(),
    })
    await asking.ask(
      { was: chatRev({ busy: false }), said: 'turn the commit judge on' },
      { how: 'remote', device: DEVICE },
    )
    return { armed, theirs }
  }

  it('is the keyboard’s reach from a public name, and its words are theirs', async () => {
    const { armed, theirs } = await asked(device())
    expect(armed).toEqual([{ how: 'owner', device: DEVICE, theirs: true }])
    expect(theirs).toEqual(['turn the commit judge on'])
  })

  it('is refused at once once revoked', async () => {
    await expect(asked(device({ revoked: 'revoked at the machine' }))).rejects.toThrow(/not paired/)
  })

  it('gives an old machine link nothing: machine links are gone', async () => {
    await expect(asked(device({ owner: true, host: 'localhost:7654' }))).rejects.toThrow(
      /machine links are gone/,
    )
  })
})

describe('words said in a thread from away', () => {
  const one: Device = {
    id: DEVICE,
    label: 'phone',
    digest: 'a'.repeat(64),
    host: 'tade.example.com',
    csrf: 'x'.repeat(43),
    until: Date.now() + 86_400_000,
    pairedAt: Date.now(),
    clear: false,
    from: '203.0.113.9',
    revoked: null,
    owner: false,
    passkey: null,
  }
  const asking = (
    devices: Device[],
    threadSay?: (
      thread: string,
      text: string,
      key: string,
      device: string,
      files?: readonly unknown[],
      to?: readonly string[],
    ) => Promise<string | null>,
  ) =>
    webAsking({
      talking: () => true,
      devices: () => devices,
      seen: () => ({ busy: false, whose: '' }),
      ask: async () => {},
      stop: async () => false,
      said: () => {},
      theirs: () => {},
      ...(threadSay === undefined ? {} : { threadSay }),
      now: () => Date.now(),
    })
  const call = { thread: 'topic:k7f2', said: 'Generic', key: 'k'.repeat(16) }
  const from = { how: 'remote' as const, device: DEVICE }

  it('go where the person’s typed in it go, as their device, and say what refused them', async () => {
    const heard: unknown[][] = []
    const said = asking([one], async (...args) => {
      heard.push(args)
      return heard.length === 1 ? null : 'that thread is gone'
    })
    expect(await said.thread?.(call, from)).toMatchObject({ did: true })
    // No file went with it and nobody was picked: said as such, never left to be guessed.
    expect(heard).toEqual([['topic:k7f2', 'Generic', 'k'.repeat(16), DEVICE, undefined, undefined]])
    expect(await said.thread?.(call, from)).toMatchObject({
      did: false,
      said: 'that thread is gone',
    })
    // Whom a picker chose goes with the words, to be checked where they are taken.
    await said.thread?.({ ...call, to: ['tade/fix'] }, from)
    expect(heard.at(-1)?.at(-1)).toEqual(['tade/fix'])
  })

  it('are refused from a device no longer paired, and where this machine shows no threads', async () => {
    await expect(
      asking([{ ...one, revoked: 'gone' }], async () => null).thread?.(call, from),
    ).rejects.toThrow(/not paired/)
    await expect(asking([one]).thread?.(call, from)).rejects.toThrow(/shows no threads/)
  })
})
