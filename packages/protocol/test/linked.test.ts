import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { LEAVE_AT } from '../src/client.ts'
import { placeReportOf } from '../src/conformance.ts'
import { LEAVE_PATH, type LinkGiven, MAX_FRAME } from '../src/frames.ts'
import { fingerprintOf, makeDeviceKey, publicKeyOf, signedBy, signWith } from '../src/keys.ts'
import {
  clientOf,
  forgetLinked,
  keepLinked,
  type LinkedServer,
  listLinked,
  readLinked,
  StreamCopy,
} from '../src/linked.ts'
import {
  askToLink,
  joinWithToken,
  pollOnce,
  QUIET_MS,
  retryAfterMs,
  waitToBeLinked,
} from '../src/linking.ts'
import { AGENTS_MOST, PlaceReport, type PlaceUplink, TALK_MOST, TALK_WORDS } from '../src/place.ts'
import { ScriptedServer } from '../src/scripted.ts'

// What local Tade keeps of a server it linked to, and the device's side of
// linking, in process.

const servers: ScriptedServer[] = []
afterEach(async () => {
  for (const one of servers.splice(0)) await one.stop()
})

async function scripted(): Promise<ScriptedServer> {
  const server = new ScriptedServer()
  await server.start()
  servers.push(server)
  return server
}

describe('a device key', () => {
  it('signs with Ed25519, and with P-256 the way WebCrypto does, and says whose a signature is', () => {
    const ed = makeDeviceKey()
    expect(signedBy(ed.publicKey, 'hello', signWith(ed.privateKey, 'hello'))).toBe(true)
    expect(signedBy(ed.publicKey, 'hello!', signWith(ed.privateKey, 'hello'))).toBe(false)
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const p256 = {
      publicKey: ec.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
      privateKey: ec.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
    }
    expect(signedBy(p256.publicKey, 'hello', signWith(p256.privateKey, 'hello'))).toBe(true)
    expect(signedBy(p256.publicKey, 'hello', signWith(ed.privateKey, 'hello'))).toBe(false)
    expect(fingerprintOf(ed.publicKey)).toMatch(/^[0-9a-f]{4}( [0-9a-f]{4}){3}$/)
  })

  it('refuses a key that is no key, and one of a kind a device does not hold', () => {
    expect(publicKeyOf('not a key')).toEqual({
      ok: false,
      why: 'not a public key: SPKI DER, base64url',
    })
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 })
    const spki = rsa.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
    expect(publicKeyOf(spki)).toEqual({ ok: false, why: 'a device key is Ed25519 or P-256' })
    expect(signedBy(spki, 'x', 'AAAA')).toBe(false)
  })
})

describe('linking a device', () => {
  it('waits for the person, and comes back linked once they approve', async () => {
    const server = await scripted()
    const key = makeDeviceKey()
    const given = await askToLink({
      url: server.url,
      key: key.publicKey,
      label: 'laptop',
      kind: 'local',
    })
    let polls = 0
    const linked = await waitToBeLinked(server.url, given, {
      wait: async () => {
        polls++
        await server.link.claim(given.user_code)!.finish(true)
      },
    })
    expect(polls).toBe(1)
    expect(linked).toMatchObject({ user: 'u_1' })
  })

  it('comes back with nothing when the code is refused, and says why a server would not link', async () => {
    const server = await scripted()
    const key = makeDeviceKey()
    const given = await askToLink({
      url: server.url,
      key: key.publicKey,
      label: 'laptop',
      kind: 'local',
    })
    await server.link.claim(given.user_code)!.finish(false)
    expect(await waitToBeLinked(server.url, given, { wait: async () => {} })).toBeNull()
    await expect(
      askToLink({ url: server.url, key: key.publicKey, label: 'laptop', kind: 'browser' }),
    ).rejects.toThrow(
      /would not link a device \(400: a browser signs in with a passkey at the desk\)/,
    )
    await expect(pollOnce(server.url, 'x'.repeat(100))).rejects.toThrow(
      /answered a link poll with 400/,
    )
  })
})

describe('a server that says slow down', () => {
  const given: LinkGiven = {
    device_code: 'd'.repeat(27),
    user_code: 'BCDF-GHJK',
    approve: 'https://next.tade.example/link#BCDF-GHJK',
    fingerprint: '0000 0000 0000 0000',
    interval: 1,
    expires_in: 600,
  }

  /**
   * The Tade Server installed before polls stopped counting: ten link POSTs a
   * minute from one address — the ask, every poll and the person's peek,
   * challenge and approve alike, refused ones counted too — handing out a
   * poll a second. Behind Caddy the person's browser is the same address.
   */
  function countingServer(approveAt: number) {
    const clock = { now: 1_000_000 }
    const seen: number[] = []
    const admit = (): boolean => {
      const kept = seen.filter((at) => clock.now - at < 60_000)
      kept.push(clock.now)
      seen.splice(0, seen.length, ...kept)
      return kept.length <= 10
    }
    const person: boolean[] = []
    const answers: number[] = []
    admit() // the ask
    const fetcher = (async () => {
      if (person.length === 0 && clock.now >= approveAt) person.push(admit(), admit(), admit())
      const status = !admit() ? 429 : person.length > 0 && person.every(Boolean) ? 200 : 428
      answers.push(status)
      const body = status === 200 ? { device: 'dev_1', user: 'u_1' } : { why: 'not yet' }
      return new Response(JSON.stringify(body), { status })
    }) as unknown as typeof fetch
    return { clock, person, answers, fetcher }
  }

  it('slows down on a 429 and links past three minutes of a limit that counts its polls', async () => {
    // Paced by the clock the server counts with, never a sleep: the person presses at three minutes.
    const server = countingServer(1_000_000 + 180_000)
    const slowed: number[] = []
    const linked = await waitToBeLinked('https://next.tade.example', given, {
      fetch: server.fetcher,
      now: () => server.clock.now,
      wait: async (ms) => {
        server.clock.now += ms
      },
      slowed: (every) => slowed.push(every),
    })
    expect(linked).toEqual({ device: 'dev_1', user: 'u_1' })
    // Their peek, challenge and approve all got through: the device left them room.
    expect(server.person).toEqual([true, true, true])
    // Told once, in the first minute, and never again once it had slowed down.
    expect(server.answers.filter((status) => status === 429)).toHaveLength(1)
    expect(server.answers.indexOf(429)).toBeLessThan(12)
    expect(slowed).toEqual([10_000])
    expect(server.answers.at(-1)).toBe(200)
  })

  it('waits what Retry-After says, in seconds or as a date, or a minute where it says nothing', async () => {
    const now = Date.parse('2026-12-11T12:00:00Z')
    expect(retryAfterMs('7', now)).toBe(7_000)
    expect(retryAfterMs('Fri, 11 Dec 2026 12:00:30 GMT', now)).toBe(30_000)
    expect(retryAfterMs('Fri, 11 Dec 2026 11:00:00 GMT', now)).toBe(0)
    expect(retryAfterMs('soon', now)).toBeNull()
    expect(retryAfterMs(null, now)).toBeNull()

    for (const [said, quiet] of [
      ['20', 20_000],
      [null, QUIET_MS],
      ['1', 10_000],
    ] as const) {
      let polls = 0
      const waits: number[] = []
      const fetcher = (async () => {
        polls++
        if (polls === 1)
          return new Response('{}', {
            status: 429,
            headers: said === null ? {} : { 'retry-after': said },
          })
        return new Response(JSON.stringify({ device: 'dev_1', user: 'u_1' }), { status: 200 })
      }) as unknown as typeof fetch
      const linked = await waitToBeLinked('https://next.tade.example', given, {
        fetch: fetcher,
        wait: async (ms) => {
          waits.push(ms)
        },
      })
      expect(linked).toEqual({ device: 'dev_1', user: 'u_1' })
      // Never sooner than the interval it slowed to, whatever the server said.
      expect(waits).toEqual([quiet])
    }
  })
})

describe('what local Tade keeps of a linked server', () => {
  it('keeps the device readable by its owner alone, lists it, and reads with it', async () => {
    const server = await scripted()
    const home = tmp('tade-linked-')
    const key = makeDeviceKey()
    const given = await askToLink({
      url: server.url,
      key: key.publicKey,
      label: 'laptop',
      kind: 'local',
    })
    await server.link.claim(given.user_code)!.finish(true)
    const polled = await pollOnce(server.url, given.device_code)
    if (!('linked' in polled)) throw new Error('not linked')
    const dir = join(home, 'servers', 'dev')
    expect(await readLinked(dir)).toBeNull()
    await keepLinked(dir, {
      name: 'dev',
      url: server.url,
      ...polled.linked,
      key,
      linked: '2026-12-09T12:00:00.000Z',
    })
    expect(statSync(join(dir, 'device.json')).mode & 0o777).toBe(0o600)
    const all = await listLinked(join(home, 'servers'))
    expect(all.map((one) => one.name)).toEqual(['dev'])
    expect(await listLinked(join(home, 'nowhere'))).toEqual([])

    const states: string[] = []
    const client = clientOf(all[0]!, { onState: (state) => states.push(state) })
    client.connect()
    await client.ready()
    expect(states).toContain('open')
    await client.close()
  })

  it('puts a file in its place with the rename its caller hands it, and no other', async () => {
    const dir = tmp('tade-linked-')
    const moved: [string, string][] = []
    // Moves nothing, so a file put in place anyway was put there by Node's own.
    const rename = async (from: string, to: string) => void moved.push([from, to])
    await keepLinked(
      dir,
      { name: 'dev', url: 'u', device: 'd', user: 'u_1', key: makeDeviceKey(), linked: '' },
      { rename },
    )
    const device = join(dir, 'device.json')
    expect(moved).toEqual([[expect.stringMatching(/device\.json\..*tmp$/), device]])
    expect(existsSync(device)).toBe(false)
    await new StreamCopy(dir, 'tasks', { rename }).compact([])
    const copy = join(dir, 'streams', 'tasks.jsonl')
    expect(moved[1]).toEqual([`${copy}.compacting`, copy])
    expect(existsSync(copy)).toBe(false)
  })

  it('keeps a copy of a stream to show offline, resumes it by cursor, and throws it away on a resync', async () => {
    const dir = tmp('tade-linked-')
    const copy = new StreamCopy(dir, 'conversation/orchestrator:u_1')
    expect(await copy.read()).toEqual({ items: [], cursor: null, repeated: 0 })
    const item = {
      seq: 4,
      ts: '2026-12-09T12:00:00.000Z',
      type: 'said',
      urgency: 'routine' as const,
      actor: 'u_1',
      for: 'u_1',
      task: null,
      detail: {},
    }
    await copy.add(item, { epoch: 'e1', seq: 4 })
    await copy.at({ epoch: 'e1', seq: 9 })
    expect(await copy.read()).toEqual({
      items: [item],
      cursor: { epoch: 'e1', seq: 9 },
      repeated: 0,
    })
    await copy.forget()
    expect(await copy.read()).toEqual({ items: [], cursor: null, repeated: 0 })
  })

  it('keeps each line once, whoever else here reads the stream from its start', async () => {
    const dir = tmp('tade-linked-')
    const copy = new StreamCopy(dir, 'tasks')
    const item = (seq: number) => ({
      seq,
      ts: '2026-12-12T08:01:45.614Z',
      type: 'box_reopened',
      urgency: 'routine' as const,
      actor: 'system',
      for: null,
      task: 'tade/server-p3-knowledge',
      detail: {},
    })
    for (const seq of [1, 2, 3]) await copy.add(item(seq), { epoch: 'e1', seq })
    // `tade server read tasks --from-start` beside the window: handed every line again.
    const another = new StreamCopy(dir, 'tasks')
    for (const seq of [1, 2, 3, 4]) await another.add(item(seq), { epoch: 'e1', seq })
    // And a caught-up older than where the copy is never moves it back.
    await copy.at({ epoch: 'e1', seq: 2 })
    expect(await copy.read()).toEqual({
      items: [1, 2, 3, 4].map(item),
      cursor: { epoch: 'e1', seq: 4 },
      repeated: 0,
    })
    // Another epoch is another history: the copy follows the server's word.
    await copy.at({ epoch: 'e2', seq: 1 })
    expect((await copy.read()).cursor).toEqual({ epoch: 'e2', seq: 1 })
  })

  it('reads a copy that kept the stream more than once as each line once, and writes the repeats away', async () => {
    const dir = tmp('tade-linked-')
    const copy = new StreamCopy(dir, 'tasks')
    const line = (seq: number) =>
      JSON.stringify({
        seq,
        ts: '',
        type: 'usage',
        urgency: 'trace',
        actor: null,
        for: null,
        task: null,
        detail: {},
      })
    // What ipax's copy was: the whole stream appended again by each read from its start.
    const runs = [
      [1, 2, 3],
      [1, 2, 3],
      [1, 2, 3, 4, 5],
      [1, 2, 3, 4, 5],
    ]
    const path = join(dir, 'streams', 'tasks.jsonl')
    mkdirSync(join(dir, 'streams'), { recursive: true })
    writeFileSync(path, `${runs.flat().map(line).join('\n')}\n`)
    await copy.at({ epoch: 'e1', seq: 5 })
    const read = await copy.read()
    expect(read.items.map((one) => one.seq)).toEqual([1, 2, 3, 4, 5])
    expect(read.repeated).toBe(11)
    await copy.compact(read.items)
    expect(readFileSync(path, 'utf8').trim().split('\n')).toHaveLength(5)
    expect(await copy.read()).toEqual({ ...read, repeated: 0 })
  })

  /** A device linked to the scripted server, kept under a fresh home as `tade server link` keeps one. */
  async function linkedTo(server: ScriptedServer): Promise<{ dir: string; kept: LinkedServer }> {
    const key = makeDeviceKey()
    const given = await askToLink({
      url: server.url,
      key: key.publicKey,
      label: 'laptop',
      kind: 'local',
    })
    await server.link.claim(given.user_code)!.finish(true)
    const polled = await pollOnce(server.url, given.device_code)
    if (!('linked' in polled)) throw new Error('not linked')
    const dir = join(tmp('tade-linked-'), 'servers', 'dev')
    const kept = {
      name: 'dev',
      url: server.url,
      ...polled.linked,
      key,
      linked: '2026-12-11T12:00:00.000Z',
    }
    await keepLinked(dir, kept)
    await new StreamCopy(dir, 'tasks').at({ epoch: 'e1', seq: 1 })
    return { dir, kept }
  }

  it('asks to leave where the server listens for it', () => {
    expect(LEAVE_AT).toBe(LEAVE_PATH)
  })

  it('cuts a place report too big for a frame to fit before it goes up, and counts what it cut', async () => {
    const server = await scripted()
    const { kept } = await linkedTo(server)
    let up: PlaceUplink | null = null
    const client = clientOf(kept, {
      place: {
        linked: (given) => {
          up = given
        },
        act: async () => ({ outcome: null, again: false, refused: 'nothing here' }),
      },
    })
    client.connect()
    await client.ready()
    await vi.waitFor(() => expect(up).not.toBeNull(), { timeout: 5_000 })

    // A laptop as busy as a report may say: every line of talk at its longest, every agent of a project.
    const base = placeReportOf('laptop')
    const agent = base.projects[0]!.agents[0]!
    const agents = Array.from({ length: AGENTS_MOST }, (_, i) => ({
      ...agent,
      task: `shop/${i}`,
      reason: 'r'.repeat(600),
    }))
    const talk = Array.from({ length: TALK_MOST }, (_, i) => ({
      who: 'person' as const,
      text: `${i}`.padEnd(TALK_WORDS, 'w'),
      cut: 0,
      at: '2026-12-16T09:10:00.000Z',
    }))
    const big: PlaceReport = { ...base, projects: [{ ...base.projects[0]!, agents }], talk }
    const bytes = (one: unknown) => new TextEncoder().encode(JSON.stringify(one)).length
    expect(bytes(big)).toBeGreaterThan(MAX_FRAME)
    ;(up as unknown as PlaceUplink).report(big)

    await vi.waitFor(() => expect(server.backend.placeReports.has(kept.device)).toBe(true), {
      timeout: 5_000,
    })
    const got = server.backend.placeReports.get(kept.device)!
    expect(PlaceReport.safeParse(got).success).toBe(true)
    expect(bytes({ t: 'report', place: got })).toBeLessThan(MAX_FRAME)
    // What was cut is from the end and counted, never dropped in silence.
    const project = got.projects[0]!
    expect(project.agents).toEqual(agents.slice(0, project.agents.length))
    expect(project.agents.length + project.agentsMore).toBe(AGENTS_MOST)
    expect(project.agentsMore).toBeGreaterThan(0)
    for (const line of got.talk) expect(line.text.length + line.cut).toBe(TALK_WORDS)
    // Every line of talk that went is counted too.
    expect(got.talk.length + got.talkMore).toBe(TALK_MOST)
    expect(got.talkMore).toBeGreaterThan(0)
    // The link it went up on is the one it stays on.
    expect(client.status).toBe('open')
    await client.close()
  })

  it('forgets a server: let go there first, then everything of it here removed', async () => {
    const server = await scripted()
    const { dir, kept } = await linkedTo(server)
    expect(await forgetLinked(dir, kept)).toEqual({ at: 'left' })
    expect(existsSync(dir)).toBe(false)
    expect(server.link.devicesOf(kept.user).find((one) => one.id === kept.device)?.revoked).toBe(
      true,
    )
  })

  it('forgets a server that already let this machine go, and one that cannot be reached, saying which', async () => {
    const server = await scripted()
    const { dir, kept } = await linkedTo(server)
    await server.link.revoke(kept.device)
    expect(await forgetLinked(dir, kept)).toEqual({ at: 'gone' })
    expect(existsSync(dir)).toBe(false)

    const again = await linkedTo(server)
    await server.stop()
    const down = await forgetLinked(again.dir, again.kept)
    expect(down.at).toBe('unsure')
    expect(existsSync(again.dir)).toBe(false)
  })

  it('waits on a server that never answers no longer than it said, and forgets it here all the same', async () => {
    const server = await scripted()
    const { dir, kept } = await linkedTo(server)
    const hangs: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
      )
    const got = await forgetLinked(dir, kept, { ms: 50, fetch: hangs })
    expect(got).toEqual({ at: 'unsure', why: 'it did not answer in 50 ms' })
    expect(existsSync(dir)).toBe(false)
    // The server never heard of it, so it knows this machine still.
    expect(server.link.devicesOf(kept.user).find((one) => one.id === kept.device)?.revoked).toBe(
      false,
    )
  })
})

describe('joining a node with a token', () => {
  it('enrols a node once for a token its owner minted, and refuses the same token again or one never minted', async () => {
    const server = await scripted()
    const { token, until } = server.link.mintJoinToken()
    expect(token).toMatch(/^tj_/)
    expect(Date.parse(until)).toBeGreaterThan(Date.now())
    const key = makeDeviceKey()
    const linked = await joinWithToken({ url: server.url, token, key: key.publicKey, label: 'far' })
    expect(linked.device).toMatch(/^[0-9a-f]{16}$/)
    await expect(
      joinWithToken({ url: server.url, token, key: makeDeviceKey().publicKey, label: 'again' }),
    ).rejects.toThrow(/410: that join token was used/)
    await expect(
      joinWithToken({
        url: server.url,
        token: `tj_${'x'.repeat(32)}`,
        key: makeDeviceKey().publicKey,
        label: 'guess',
      }),
    ).rejects.toThrow(/410/)
  })
})
