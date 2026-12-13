import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { connect } from 'node:net'
import { join } from 'node:path'
import { taskDir } from '@tade/core/home'
import { LinkClient } from '@tade/protocol/client'
import { serverConformance } from '@tade/protocol/conformance'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { askToLink, pollOnce, waitToBeLinked } from '@tade/protocol/linking'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { itSetgid, publicDir } from '../../web/test/setgid.ts'
import { serverTaskRev } from '../src/acting.ts'
import { bumpEpoch } from '../src/home.ts'
import type { Lanes } from '../src/link.ts'
import { Server } from '../src/server.ts'

// Tade Server's end of `tade/1`, held to the protocol's server suite — the
// restart step above all: the epoch is the home's, so a device that comes back
// resumes rather than starting over — and to what only a real server does: the
// owner's passkey made with the setup link, a browser signed in with it, link
// codes approved and devices revoked with it, every conversation kept.

/** The person, with their passkey, at the desk. */
class Person {
  readonly passkey = new SoftAuthenticator(-7)
  readonly url: string
  constructor(url: string) {
    this.url = url
  }

  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
  async post(path: string, body: unknown, token?: string): Promise<{ status: number; json: any }> {
    const response = await fetch(new URL(path, this.url), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    })
    return { status: response.status, json: await response.json().catch(() => null) }
  }

  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
  private ceremony(options: any) {
    return {
      challenge: options.challenge as string,
      origin: new URL(this.url).origin,
      rpId: (options.rp?.id ?? options.rpId) as string,
    }
  }

  /** Wizard step 1: the owner's passkey, with the secret from the setup link. */
  async makePasskey(home: string): Promise<void> {
    const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
    const asked = await this.post('/v1/owner/passkey/options', { setup })
    expect(asked.status).toBe(200)
    const made = await this.post('/v1/owner/passkey', {
      setup,
      ceremony: asked.json.ceremony,
      credential: this.passkey.make(this.ceremony(asked.json.options)),
    })
    expect(made.json).toEqual({ ok: true })
  }

  /** Prove the passkey for one act the server set a challenge for. */
  async prove(
    path: string,
    challenge: string,
    extra: Record<string, unknown> = {},
    token?: string,
  ) {
    const asked = await this.post(challenge, {}, token)
    if (asked.status !== 200) return asked
    this.passkey.counter++
    return this.post(
      path,
      {
        ceremony: asked.json.ceremony,
        assertion: this.passkey.prove({
          ...this.ceremony(asked.json.options),
          counter: this.passkey.counter,
        }),
        ...extra,
      },
      token,
    )
  }

  /** The authenticator's answer to a challenge's options, as a browser hands it on. */
  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
  answer(options: any): unknown {
    this.passkey.counter++
    return this.passkey.prove({ ...this.ceremony(options), counter: this.passkey.counter })
  }

  /** The press on the page a challenge named: what it is for, read first, then the passkey. */
  async pressAt(at: string): Promise<void> {
    const ceremony = /#c=([A-Za-z0-9_-]+)$/.exec(at)![1]
    const shown = await this.post('/v1/acts/proof/look', { ceremony })
    expect(shown.status).toBe(200)
    const done = await this.post('/v1/acts/proof', {
      ceremony,
      assertion: this.answer(shown.json.options),
    })
    expect(done.status).toBe(200)
  }

  async approve(code: string): Promise<void> {
    const done = await this.prove(
      `/v1/devices/link/${code}/approve`,
      `/v1/devices/link/${code}/challenge`,
    )
    expect(done.status).toBe(201)
  }

  /** Sign a browser in: its own device key, and a session. */
  async signIn(): Promise<string> {
    const key = makeDeviceKey()
    const done = await this.prove('/v1/desk/passkey', '/v1/desk/passkey/options', {
      key: key.publicKey,
      label: 'a browser',
    })
    expect(done.status).toBe(201)
    return done.json.token as string
  }

  async revoke(device: string): Promise<void> {
    const token = await this.signIn()
    const done = await this.prove(
      `/v1/devices/${device}/revoke`,
      `/v1/devices/${device}/revoke/challenge`,
      {},
      token,
    )
    expect(done.status).toBe(200)
  }
}

function writeTask(home: string, id: string): void {
  const dir = taskDir(home, id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'task.yaml'),
    `id: ${id}\nproject: ${id.split('/')[0]}\nintent_spoken: fix the refund webhook\ncreated: 2026-12-09T08:00:00.000Z\nparked: false\n`,
  )
}

let made = 0

/** A comment on a review: a verb that asks for the passkey on the very press, with a fresh key. */
function comment(words = 'looks right') {
  return {
    project: 'pay',
    was: 'r1',
    key: `proof${String(++made).padStart(8, '0')}`,
    rev: 0,
    review: 12,
    thread: 't1',
    as: 'a-reviewer',
    words,
  }
}

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

async function openServer(home: string, port = 0, lanes?: Lanes): Promise<Server> {
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port, ...(lanes ? { lanes } : {}) },
  })
  running.push(server)
  return server
}

serverConformance('Tade Server', async () => {
  const home = tmp('tade-server-link-')
  writeTask(home, 'pay/fix-refund')
  let server = await openServer(home)
  const port = server.port!
  const url = `http://127.0.0.1:${port}`
  const person = new Person(url)
  await person.makePasskey(home)
  const reopen = async () => {
    await server.close()
    running.splice(running.indexOf(server), 1)
    server = await openServer(home, port)
  }
  return {
    url,
    lane: null,
    approve: (code) => person.approve(code),
    happen: async () => {
      await server.append({
        type: 'task_named',
        actor: 'agent:pay/fix-refund',
        for: 'u_1',
        task: 'pay/fix-refund',
      })
    },
    parkable: async () => ({
      task: 'pay/fix-refund',
      was: (await serverTaskRev(home, 'pay/fix-refund'))!,
    }),
    revoke: (device) => person.revoke(device),
    // The person's Tade, thinking: what is said to it begins a turn that only a stop ends.
    thinking: async () => {
      const held = server.turns.hold('u_1', async () => {
        held.moved(false)
        return true
      })
      server.conversations.onSaid((event) => {
        if (event.detail.conversation === 'orchestrator:u_1') held.moved(true)
      })
    },
    // The person's Tade, reading where its projects stand: one piece queued in pay.
    standing: async () => {
      server.looks.hold('u_1', async (project) =>
        project !== 'pay'
          ? `there is no project called ${project} here`
          : {
              project,
              queued: [
                { task: 'pay/next', told: 'refunds', cut: 0, after: [], parked: false, rev: 'w1' },
              ],
              queuedMore: 0,
              schedules: [],
              schedulesMore: 0,
              checks: null,
              checksSaid: 'its checks could not be read there',
            },
      )
      return 'pay'
    },
    // The person's Tade, saying what pay's checkout and notes hold: one note.
    peeking: async () => {
      server.looks.holdPeek('u_1', async (ask) =>
        ask.project !== 'pay'
          ? `there is no project called ${ask.project} here`
          : {
              project: ask.project,
              task: ask.task,
              where: null,
              base: null,
              changes: null,
              changesMore: 0,
              files: null,
              filesMore: 0,
              marks: {},
              notes: [
                { text: 'refunds go out on fridays', cut: 0, at: '2026-12-13T09:00:00.000Z' },
              ],
              notesMore: 0,
              retired: [],
              retiredMore: 0,
              unread: null,
            },
      )
      return 'pay'
    },
    // The person's Tade, saying what waits on them: one task in pay asks a question.
    waiting: async () => {
      server.glances.hold('u_1', async () => ({
        projects: [
          {
            name: 'pay',
            open: true,
            tasks: 1,
            wantsYou: 1,
            working: 0,
            queued: 0,
            limit: null,
            paused: null,
          },
        ],
        projectsMore: 0,
        tasks: [
          {
            task: 'pay/refunds',
            project: 'pay',
            title: 'Refunds',
            mark: 'needs-you',
            reason: 'asked a question',
            wantsYou: true,
            question: true,
            stalled: false,
            parked: false,
            checks: 'unknown',
            approval: null,
            asked: null,
            movedAt: null,
            rev: 't1',
          },
        ],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
      }))
      return 'pay/refunds'
    },
    node: (device) => server.nodes.of(device),
    agentTools: {
      answerWith: (answer) => {
        server.nodes.answerCalls(answer)
      },
      told: (lane) => server.nodes.doings().find((one) => `${one.task}/agent` === lane) ?? null,
    },
    proofs: {
      act: async () => ({ verb: 'comment', body: comment() }),
      answer: async (options) => person.answer(options),
      press: (at) => person.pressAt(at),
    },
    restart: reopen,
    loseHistory: async () => {
      await server.close()
      running.splice(running.indexOf(server), 1)
      await bumpEpoch(home)
      server = await openServer(home, port)
    },
    close: async () => {
      await server.close()
      running.splice(running.indexOf(server), 1)
    },
  }
})

describe('Tade Server’s link', () => {
  /** A server on a clock the test moves, so minutes of its limits pass without a sleep. */
  async function onClock(home: string) {
    const clock = { now: Date.parse('2026-12-11T12:00:00Z') }
    const server = await Server.open({
      home,
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
      clock: () => clock.now,
    })
    running.push(server)
    return { url: `http://127.0.0.1:${server.port}`, clock }
  }

  it('refuses a proof signed for the loopback address where its origin is public, and remembers it until one is good', async () => {
    // ipax: a node dialling http://127.0.0.1:7480 signed for that, and a server behind
    // https://next… checks against its own origin. What it remembers is what lets the desk say
    // the node is running and refused rather than "start tade-node".
    const clock = { now: Date.parse('2026-12-11T12:00:00Z') }
    const server = await Server.open({
      home: tmp('tade-server-origin-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0, origin: 'https://next.tade.example' },
      clock: () => clock.now,
    })
    running.push(server)
    const url = `http://127.0.0.1:${server.port}`
    const key = makeDeviceKey()
    const device = await server.linked!.enrol(server.owner, {
      key: key.publicKey,
      label: 'ipax',
      kind: 'node',
    })
    const person = new Person(url)
    const mint = async (origin: string) => {
      const asked = await person.post('/v1/sessions/challenge', { device: device.id })
      expect(asked.status).toBe(200)
      const nonce = asked.json.nonce as string
      const signature = signWith(
        key.privateKey,
        `tade/1 session\n${origin}\n${device.id}\n${nonce}`,
      )
      return person.post('/v1/sessions', { device: device.id, nonce, signature })
    }
    expect(server.linked!.refusedAt(device.id)).toBeNull()
    const loopback = await mint(url)
    expect(loopback).toMatchObject({ status: 401, json: { why: 'bad_signature' } })
    expect(server.linked!.refusedAt(device.id)).toBe(clock.now)
    clock.now += 1_000
    expect((await mint('https://next.tade.example')).status).toBe(201)
    expect(server.linked!.refusedAt(device.id)).toBeNull()
  })

  it('lets a device poll as told for three minutes and still links it, its person’s approve let through', async () => {
    const home = tmp('tade-server-link-')
    const { url, clock } = await onClock(home)
    const person = new Person(url)
    await person.makePasskey(home)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    expect(given.interval).toBe(5)
    const pressAt = clock.now + 180_000
    let polls = 0
    const slowed: number[] = []
    const linked = await waitToBeLinked(url, given, {
      now: () => clock.now,
      wait: async (ms) => {
        polls++
        clock.now += ms
        // The person presses at three minutes: thirty-six polls in, twelve to every minute.
        if (clock.now === pressAt) await person.approve(given.user_code)
      },
      slowed: (every) => slowed.push(every),
    })
    expect(linked).toMatchObject({ user: 'u_1' })
    expect(polls).toBe(36)
    expect(slowed).toEqual([])
  })

  it('holds a poll loop to a poll a second, says when to come back, and keeps asking apart', async () => {
    const home = tmp('tade-server-link-')
    const { url, clock } = await onClock(home)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    for (let i = 0; i < 60; i++)
      expect(await pollOnce(url, given.device_code)).toEqual({ waiting: true })
    const held = await fetch(`${url}/v1/devices/link/poll`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ device_code: given.device_code }),
    })
    expect(held.status).toBe(429)
    expect(held.headers.get('retry-after')).toBe('60')
    expect(await held.json()).toEqual({ why: 'slow_down' })
    // A refused poll is not counted, so waiting what it was told is enough.
    expect(await pollOnce(url, given.device_code)).toEqual({ slowDown: 60_000 })
    clock.now += 30_000
    expect(await pollOnce(url, given.device_code)).toEqual({ slowDown: 30_000 })
    clock.now += 30_000
    expect(await pollOnce(url, given.device_code)).toEqual({ waiting: true })

    // Polls never spent the asks' ten a minute (the first ask is a minute old now); ten more do.
    for (let i = 0; i < 10; i++)
      await askToLink({ url, key: makeDeviceKey().publicKey, label: 'laptop', kind: 'local' })
    await expect(
      askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' }),
    ).rejects.toThrow(/429: too many tries from here; wait a minute/)
    clock.now += 60_000
    await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
  })

  /** Caddy's version 2 PROXY header, for an IPv4 client. */
  function proxyHeader(from: string): Buffer {
    const head = Buffer.from('0d0a0d0a000d0a515549540a2111000c', 'hex')
    const body = Buffer.alloc(12)
    for (const [at, part] of from.split('.').entries()) body[at] = Number(part)
    return Buffer.concat([head, body])
  }

  /** Ask for a code through the socket Caddy reaches, as Caddy does: the header, then the request. */
  function askViaCaddy(socket: string, from: string): Promise<number> {
    const body = JSON.stringify({ key: makeDeviceKey().publicKey, label: 'phone', kind: 'local' })
    return new Promise((done, failed) => {
      const req = request(
        {
          path: '/v1/devices/link',
          method: 'POST',
          headers: {
            host: 'next.tade.example',
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(body)),
          },
          createConnection: () => {
            const made = connect(socket)
            made.write(proxyHeader(from))
            return made
          },
        },
        (res) => {
          res.resume()
          res.on('end', () => done(res.statusCode ?? 0))
        },
      )
      req.on('error', failed)
      req.end(body)
    })
  }

  itSetgid(
    'counts the asks by each client behind Caddy, as the PROXY header on its socket says',
    async () => {
      const home = tmp('tade-server-link-')
      const socket = join(await publicDir(), 'caddy.sock')
      const server = await Server.open({
        home,
        socket: false,
        journal: { batch: { events: 64, ms: 1 } },
        link: { port: 0, public: socket },
      })
      running.push(server)
      for (let i = 0; i < 10; i++) expect(await askViaCaddy(socket, '203.0.113.7')).toBe(201)
      expect(await askViaCaddy(socket, '203.0.113.7')).toBe(429)
      // On loopback all of these were one address, and this one was shut out with the guesser.
      expect(await askViaCaddy(socket, '198.51.100.9')).toBe(201)
      const url = `http://127.0.0.1:${server.port}`
      await askToLink({ url, key: makeDeviceKey().publicKey, label: 'laptop', kind: 'local' })
    },
  )

  it('does not start where the socket’s directory is open to more than Caddy', async () => {
    const socket = join(await publicDir(0o755), 'caddy.sock')
    await expect(
      Server.open({
        home: tmp('tade-server-link-'),
        socket: false,
        journal: { batch: { events: 64, ms: 1 } },
        link: { port: 0, public: socket },
      }),
    ).rejects.toThrow(/is open to every user on this machine.*the install makes it with --caddy/)
  })

  it('refuses a second owner passkey, a setup link used once, and a code approved with somebody else’s passkey', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const owner = new Person(url)
    const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
    await owner.makePasskey(home)
    expect((await owner.post('/v1/owner/passkey/options', { setup })).status).toBe(403)

    const stranger = new Person(url)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    const refused = await stranger.prove(
      `/v1/devices/link/${given.user_code}/approve`,
      `/v1/devices/link/${given.user_code}/challenge`,
    )
    expect(refused.status).toBe(403)
    // One code, one attempt: gone now, whoever tries.
    expect(await pollOnce(url, given.device_code)).toEqual({ ended: 'expired_or_refused' })
    const again = await owner.prove(
      `/v1/devices/link/${given.user_code}/approve`,
      `/v1/devices/link/${given.user_code}/challenge`,
    )
    expect(again.status).toBe(404)
    // The refusal is written down beside the answer, not before it: paced by the line itself.
    const deadline = Date.now() + 10_000
    let lines = await server.journal.read({ types: ['web_denied'] })
    while (lines.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      lines = await server.journal.read({ types: ['web_denied'] })
    }
    expect(lines.length).toBeGreaterThan(0)
  })

  it('signs the browser that made the owner’s passkey in with it, so the desk asks for no second press', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const owner = new Person(url)
    const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
    const asked = await owner.post('/v1/owner/passkey/options', { setup })
    const key = makeDeviceKey()
    const made = await owner.post('/v1/owner/passkey', {
      setup,
      ceremony: asked.json.ceremony,
      credential: owner.passkey.make({
        challenge: asked.json.options.challenge,
        origin: new URL(url).origin,
        rpId: asked.json.options.rp.id,
      }),
      key: key.publicKey,
      label: 'Chrome on macOS',
    })
    expect(made.status).toBe(201)
    expect(made.json).toMatchObject({ ok: true, user: 'u_1' })
    // A browser of the owner's, with a session the desk's own routes take.
    const devices = await fetch(`${url}/v1/devices`, {
      headers: { authorization: `Bearer ${made.json.token}` },
    })
    expect(await devices.json()).toEqual([
      expect.objectContaining({ id: made.json.device, label: 'Chrome on macOS', kind: 'browser' }),
    ])
  })

  it('keeps every conversation, and a client carries one on and reads it back after a restart', async () => {
    const home = tmp('tade-server-link-')
    writeTask(home, 'pay/fix-refund')
    let server = await openServer(home)
    const port = server.port!
    const url = `http://127.0.0.1:${port}`
    const person = new Person(url)
    await person.makePasskey(home)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    await person.approve(given.user_code)
    const polled = await pollOnce(url, given.device_code)
    if (!('linked' in polled)) throw new Error('not linked')

    // The orchestrator answers through the conversations, as the orchestrator's own task will wire it.
    server.conversations.onSaid((event, text) => {
      if (event.detail.conversation === 'orchestrator:u_1')
        void server.conversations.reply('orchestrator:u_1', `on it: ${text}`, {
          author: 'orchestrator:u_1',
          for: 'u_1',
          surface: String(event.detail.surface),
        })
    })
    await server.conversations.thread('pay/fix-refund', {
      author: 'bea',
      surface: 'slack',
      text: 'is this the flaky one?',
      external: '1733.12',
      for: 'u_1',
      actor: 'integration:slack',
    })
    await server.conversations.reply(
      'agent:pay/fix-refund',
      'I found the race in RefundWebhook.handle',
      {
        author: 'agent:pay/fix-refund',
        for: 'u_1',
        surface: 'server',
      },
    )

    const client = new LinkClient({
      url,
      device: polled.linked.device,
      sign: (text) => signWith(key.privateKey, text),
    })
    client.connect()
    await client.ready()
    const heard: Array<{ seq: number; who: string; text: string | null; surface: string }> = []
    client.subscribe('conversation/orchestrator:u_1', null, {
      item: (item) =>
        heard.push({
          seq: item.seq,
          who: item.message!.role,
          text: item.message!.text,
          surface: item.message!.surface,
        }),
    })
    await client.say('orchestrator:u_1', 'fix the refund webhook')
    const until = async (what: () => boolean) => {
      const end = Date.now() + 5_000
      while (!what()) {
        if (Date.now() > end) throw new Error('timed out')
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    }
    await until(() => heard.length === 2)
    expect(heard.map((one) => [one.who, one.text, one.surface])).toEqual([
      ['person', 'fix the refund webhook', 'local'],
      ['tade', 'on it: fix the refund webhook', 'local'],
    ])
    // The journal holds that Tade answered, never its words.
    const back = await server.journal.read({ types: ['said_back'] })
    expect(JSON.stringify(back)).not.toContain('on it:')

    const thread: string[] = []
    client.subscribe('thread/pay/fix-refund', null, {
      item: (item) =>
        thread.push(`${item.message!.author}@${item.message!.surface}: ${item.message!.text}`),
    })
    await client.say('thread:pay/fix-refund', 'yes, the one on main')
    await until(() => thread.length === 2)
    expect(thread).toEqual(['bea@slack: is this the flaky one?', 'u_1@local: yes, the one on main'])

    const agent: string[] = []
    client.subscribe('conversation/agent:pay/fix-refund', null, {
      item: (item) => agent.push(`${item.message!.role}: ${item.message!.text}`),
    })
    await client.say('agent:pay/fix-refund', 'run it twenty times first')
    await until(() => agent.length === 2)
    expect(agent).toEqual([
      'agent: I found the race in RefundWebhook.handle',
      'person: run it twenty times first',
    ])

    // Restarted: the conversations read back the same, and the stream resumes rather than starting over.
    const sub = client.subscribe('conversations', null, { item: () => {} })
    await until(() => sub.cursor !== null)
    const before = heard.length
    await server.close()
    running.splice(running.indexOf(server), 1)
    server = await openServer(home, port)
    server.conversations.onSaid((event, text) => {
      if (event.detail.conversation === 'orchestrator:u_1')
        void server.conversations.reply('orchestrator:u_1', `on it: ${text}`, {
          author: 'orchestrator:u_1',
          for: 'u_1',
          surface: String(event.detail.surface),
        })
    })
    await client.ready()
    await client.say('orchestrator:u_1', 'and after a restart?')
    await until(() => heard.length === before + 2)
    expect(new Set(heard.map((one) => one.seq)).size).toBe(heard.length)
    expect(heard.at(-1)?.text).toBe('on it: and after a restart?')
    await client.close()
  })

  it('opens a lane’s terminal where something runs lanes, and says why not where nothing does', async () => {
    const typed: string[] = []
    const lanes: Lanes = {
      open: async (lane, _mode, bytes) => {
        if (lane !== 'pay/fix-refund/agent') return `there is no lane ${lane}`
        queueMicrotask(() => bytes(new TextEncoder().encode('ready\r\n')))
        return {
          write: (data) => {
            typed.push(new TextDecoder().decode(data))
            bytes(data)
          },
          resize: () => {},
          close: () => {},
        }
      },
    }
    const home = tmp('tade-server-link-')
    const server = await openServer(home, 0, lanes)
    const url = `http://127.0.0.1:${server.port}`
    const person = new Person(url)
    await person.makePasskey(home)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    await person.approve(given.user_code)
    const polled = await pollOnce(url, given.device_code)
    if (!('linked' in polled)) throw new Error('not linked')
    const client = new LinkClient({
      url,
      device: polled.linked.device,
      sign: (text) => signWith(key.privateKey, text),
    })
    client.connect()
    await client.ready()
    expect(client.welcome?.caps.terminal).toBe(true)
    let shown = ''
    const terminal = await client.open('pay/fix-refund/agent', 'take', {
      bytes: (data) => (shown += new TextDecoder().decode(data)),
    })
    terminal.write(new TextEncoder().encode('ls\r'))
    const end = Date.now() + 5_000
    while (!shown.includes('ls')) {
      if (Date.now() > end) throw new Error('timed out')
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(typed).toEqual(['ls\r'])
    await client.close()
  })
})

describe('the passkey for one act, over tade/1', () => {
  it('lets local Tade, which holds no passkey, ask for one on the desk’s page, and runs the act once it is pressed', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const person = new Person(url)
    await person.makePasskey(home)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    await person.approve(given.user_code)
    const polled = await pollOnce(url, given.device_code)
    if (!('linked' in polled)) throw new Error('not linked')
    const client = new LinkClient({
      url,
      device: polled.linked.device,
      sign: (text) => signWith(key.privateKey, text),
    })
    client.connect()
    await client.ready()
    try {
      // Never without the press, and a verb that asks for none has no ceremony.
      expect((await client.act('comment', comment())).refused).toMatch(/passkey on the very press/)
      await expect(
        client.prove('park', { task: 'pay/x', was: 'r', key: 'k1234567' }),
      ).rejects.toThrow(/asks for no passkey/)
      // One the away view wants a passkey used minutes ago for is set a ceremony too.
      const set = { machine: 'here', was: 'r', key: 'k7654321', rev: 0, setting: 'a.b', value: 'c' }
      expect((await client.act('set', set)).refused).toMatch(/passkey on the very press/)
      expect((await client.prove('set', set)).ceremony).toBeTruthy()

      // The page shows what the press is for — these very words — and a stranger's passkey is no press.
      const words = 'ship it once the flake is gone'
      const challenge = await client.prove('comment', comment(words))
      expect(challenge.at).toBe(`${url}/prove#c=${challenge.ceremony}`)
      const shown = await person.post('/v1/acts/proof/look', { ceremony: challenge.ceremony })
      expect(shown.json).toMatchObject({ verb: 'comment', target: 'pay' })
      expect(shown.json.payload).toContain(`words=${words}`)
      const stranger = new Person(url)
      const refused = await stranger.post('/v1/acts/proof', {
        ceremony: challenge.ceremony,
        assertion: stranger.answer(shown.json.options),
      })
      expect(refused.status).toBe(403)

      // Local Tade's way: the page opened for the person, the act sent with the ceremony alone.
      const opened: string[] = []
      const acted = await client.actPressedAt('comment', comment(), (at) => {
        opened.push(at)
        void person.pressAt(at)
      })
      expect(opened).toHaveLength(1)
      expect(acted.refused).toBeNull()
      expect(acted.outcome).not.toBeNull()
      expect((await fetch(`${url}/prove`)).status).toBe(200)
    } finally {
      await client.close()
    }
    // The press is written down beside the act's answer, not before it (`Proving.answer`
    // only queues the line): paced by the lines themselves.
    const forActsNow = async () =>
      (await server.journal.read({ types: ['web_proved', 'web_denied'] })).filter(
        (one) => one.detail.what === 'the passkey for one act',
      )
    const deadline = Date.now() + 10_000
    let forActs = await forActsNow()
    while (forActs.length < 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      forActs = await forActsNow()
    }
    expect(forActs.map((one) => one.type)).toEqual(['web_denied', 'web_proved'])
    expect(JSON.stringify(forActs)).not.toContain('flake')
  })
})

describe('the desk', () => {
  it('serves its page, the protocol’s own client with its types taken off, and the passkey ceremonies', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const page = await fetch(`${url}/`)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toMatch(/script-src 'self'/)
    expect(await page.text()).toContain('<script type="module" src="/desk/desk.js">')
    const client = await (await fetch(`${url}/desk/client.js`)).text()
    expect(client).toContain('export class LinkClient')
    expect(client).not.toMatch(/^import type/m)
    expect(client).not.toMatch(/private readonly/)
    // It runs as it is served: a module a browser can load.
    const loaded = await import(`data:text/javascript,${encodeURIComponent(client)}`)
    expect(typeof loaded.LinkClient).toBe('function')
    const passkey = await (await fetch(`${url}/desk/passkey.js`)).text()
    expect(passkey).toContain('export function answerOf')
    const desk = await (await fetch(`${url}/desk/desk.js`)).text()
    expect(desk).toContain("from '/desk/client.js'")
    // The guided Setup's two modules, by name, as the page imports them.
    expect(desk).toContain("from '/desk/setup-view.js'")
    const view = await (await fetch(`${url}/desk/setup-view.js`)).text()
    expect(view).toContain('export function setupScreens')
    expect(view).toContain("from '/desk/setup-flow.js'")
    expect(await (await fetch(`${url}/desk/setup-flow.js`)).text()).toContain(
      'export function explain',
    )
    expect((await fetch(`${url}/desk/setup-other.js`)).status).toBe(404)
    expect((await fetch(`${url}/v1/devices`)).status).toBe(401)
  })

  it('draws in its stylesheet’s classes: its script writes no inline style for the page to beat with !important', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const desk = await (await fetch(`${url}/desk/desk.js`)).text()
    expect(desk).not.toMatch(/\bstyle\s*:/)
    expect(desk).not.toMatch(/\.style\b/)
    const html = await (await fetch(`${url}/`)).text()
    // `[hidden]` is the one rule that must win over whatever a class says about display.
    const important = html.split('\n').filter((line) => line.includes('!important'))
    expect(important).toEqual(['[hidden] { display: none !important; }'])
  })

  it('serves every font its page names, and nothing else under its fonts', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const html = await (await fetch(`${url}/`)).text()
    const named = [...html.matchAll(/url\((\/desk\/fonts\/[^)]+)\)/g)].map((one) => one[1])
    expect(named).toHaveLength(3)
    for (const path of named) {
      const font = await fetch(`${url}${path}`)
      expect(font.status).toBe(200)
      expect(font.headers.get('content-type')).toBe('font/woff2')
      // A woff2 file starts with its signature, `wOF2`.
      expect(
        Buffer.from(await font.arrayBuffer())
          .subarray(0, 4)
          .toString('latin1'),
      ).toBe('wOF2')
    }
    expect((await fetch(`${url}/desk/fonts/..%2F..%2Fpasskey.js`)).status).toBe(404)
    expect((await fetch(`${url}/desk/fonts/other.woff2`)).status).toBe(404)
  })
})
