import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import {
  type AddressInfo,
  createServer,
  type Server,
  type Socket,
  createConnection as tcp,
} from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect as tlsConnect } from 'node:tls'
import { promisify } from 'node:util'
import type { EventInput, TadeEvent } from '@tade/core'
import { spendFrom } from '@tade/core/spend'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mkrepo, runGit } from '../../../test/fixtures/mkrepo.ts'
import { allowFor } from '../src/env.ts'
import { type BoxEgress, EgressProxy, REFUSED_EVERY_MS } from '../src/proxy.ts'
import { relay } from '../src/relay.ts'
import { ROUTES, withUpstreams } from '../src/routes.ts'
import { fakeAnthropic } from './fakes/anthropic.ts'
import { fakeForge } from './fakes/forge.ts'
import { fakeOpenAi } from './fakes/openai.ts'
import { fakeOpenRouter } from './fakes/openrouter.ts'

const run = promisify(execFile)
const KEYS = {
  anthropic: 'sk-ant-api03-FAKE-anthropic',
  openrouter: 'sk-or-v1-FAKE',
  openai: 'sk-proj-FAKE',
  github: 'ghs_FAKE',
}
const dir = mkdtempSync(join(tmpdir(), 'tade-egress-'))
let sockets = 0

/** A proxy over the fakes, writing what it records where the test can read it, on a clock the test moves. */
function rig(
  upstreams: Record<string, string>,
  opts: {
    limits?: { taskUsd: number; personDayUsd: number; orgMonthUsd: number }
    giveUp?: ConstructorParameters<typeof EgressProxy>[0]['giveUp']
    subscription?: ConstructorParameters<typeof EgressProxy>[0]['subscription']
  } = {},
) {
  const lines: EventInput[] = []
  let now = Date.parse('2026-12-09T12:00:00Z')
  const proxy = new EgressProxy({
    routes: withUpstreams(ROUTES, upstreams),
    secret: (name) => KEYS[name as keyof typeof KEYS],
    record: (line) => lines.push(line),
    events: () => lines.map(asEvent),
    limits: opts.limits,
    ...(opts.giveUp ? { giveUp: opts.giveUp } : {}),
    now: () => now,
    ...(opts.subscription ? { subscription: opts.subscription } : {}),
  })
  return {
    proxy,
    lines,
    tick: (ms: number) => {
      now += ms
    },
    box: (over: Partial<BoxEgress> = {}): BoxEgress => ({
      socket: join(dir, `box-${++sockets}.sock`),
      task: 'tade/egress-test',
      person: 'u_amir',
      harness: 'claude-code',
      routes: ['anthropic', 'openrouter', 'openai', 'github'],
      allow: [],
      ...over,
    }),
  }
}

let seq = 0
function asEvent(line: EventInput): TadeEvent {
  return {
    seq: ++seq,
    ts: '2026-12-09T12:00:00.000Z',
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    detail: {},
    ...line,
  } as TadeEvent
}

interface Answered {
  status: number
  headers: http.IncomingHttpHeaders
  body: string
}

function ask(
  socket: string,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Answered> {
  return new Promise((resolve, reject) => {
    const payload =
      body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
    const req = http.request(
      {
        socketPath: socket,
        method,
        path,
        headers: { 'content-type': 'application/json', ...headers },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString(),
          }),
        )
      },
    )
    req.on('error', reject)
    req.end(payload)
  })
}

/** A request big enough to be cached, with its one mark on the system prompt. */
function cachedRequest(model: string, stream: boolean, words = 'You are a careful agent. ') {
  return {
    model,
    max_tokens: 64,
    stream,
    system: [{ type: 'text', text: words.repeat(400), cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: 'say ok' }],
  }
}

const usageLines = (lines: EventInput[]) => lines.filter((l) => l.type === 'usage')

describe('a model route to Anthropic', () => {
  let fake: Awaited<ReturnType<typeof fakeAnthropic>>
  beforeAll(async () => {
    fake = await fakeAnthropic({ key: KEYS.anthropic })
  })
  afterAll(() => fake.close())

  it('forwards the body byte for byte with the key attached and the placeholder gone, and the cache holds', async () => {
    const r = rig({ anthropic: fake.url })
    const box = r.box()
    await r.proxy.open(box)
    try {
      const body = JSON.stringify(cachedRequest('claude-sonnet-5-5', true))
      const first = await ask(box.socket, 'POST', '/anthropic/v1/messages', body, {
        'x-api-key': 'tade-egress-placeholder',
        'anthropic-version': '2023-06-01',
      })
      const second = await ask(box.socket, 'POST', '/anthropic/v1/messages', body, {
        'x-api-key': 'tade-egress-placeholder',
        'anthropic-version': '2023-06-01',
      })
      expect(first.status).toBe(200)
      expect(second.status).toBe(200)
      const heard = fake.heard.slice(-2)
      for (const h of heard) {
        expect(h.body.toString()).toBe(body)
        expect(h.headers['x-api-key']).toBe(KEYS.anthropic)
        expect(h.headers['anthropic-version']).toBe('2023-06-01')
        expect(JSON.stringify(h.headers)).not.toContain('placeholder')
      }
      const [written, read] = usageLines(r.lines)
      expect(written).toMatchObject({
        type: 'usage',
        task: 'tade/egress-test',
        actor: 'agent:tade/egress-test',
        for: 'u_amir',
        detail: {
          model: 'claude-sonnet-5-5',
          provider: 'anthropic',
          harness: 'claude-code',
          priced: 'none',
          plan: false,
          cacheRead: 0,
        },
      })
      // The second call reads exactly what the first wrote, and writes nothing.
      const wrote = written?.detail?.cacheWrite as number
      expect(wrote).toBeGreaterThan(1024)
      expect(read?.detail).toMatchObject({ cacheRead: wrote, cacheWrite: 0 })
      expect(read?.detail?.input).toBeLessThan(20)
      // Priced here, at list, by the same fold the Spend page uses.
      const spend = spendFrom(usageLines(r.lines).map(asEvent))
      expect(spend.total.usdListed).toBeGreaterThan(0)
      expect(spend.total.tokensUnpriced).toBe(0)
    } finally {
      await r.proxy.close(box.socket)
    }
  })

  it('writes each call’s prefix hash, and says a call that missed the cache behind the same prefix', async () => {
    const r = rig({ anthropic: fake.url })
    const box = r.box()
    await r.proxy.open(box)
    try {
      // Cached: the second call reads the first's cache, which is no miss.
      const cached = JSON.stringify(cachedRequest('claude-sonnet-5-5', false))
      await ask(box.socket, 'POST', '/anthropic/v1/messages', cached)
      await ask(box.socket, 'POST', '/anthropic/v1/messages', cached)
      expect(r.lines.some((l) => l.type === 'warning')).toBe(false)
      // The same instructions with the mark stripped, as a gateway that drops
      // cache_control would send them: twice, and the second reads nothing.
      const stripped = cachedRequest('claude-sonnet-5-5', false, 'Another careful agent. ')
      delete (stripped.system[0] as { cache_control?: unknown }).cache_control
      await ask(box.socket, 'POST', '/anthropic/v1/messages', stripped)
      r.tick(30_000)
      await ask(box.socket, 'POST', '/anthropic/v1/messages', stripped)
      const rows = usageLines(r.lines)
      expect(rows).toHaveLength(4)
      const prefixes = rows.map((row) => row.detail?.prefix)
      expect(prefixes.every((p) => typeof p === 'string' && /^[0-9a-f]{16}$/.test(p))).toBe(true)
      expect(prefixes[0]).toBe(prefixes[1])
      expect(prefixes[2]).toBe(prefixes[3])
      expect(prefixes[0]).not.toBe(prefixes[2])
      const warnings = r.lines.filter((l) => l.type === 'warning')
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toMatchObject({
        task: 'tade/egress-test',
        detail: { route: 'anthropic', prefix: prefixes[2] },
      })
      expect(String(warnings[0]?.detail?.message)).toMatch(
        /read nothing from the cache.*30s before/,
      )
    } finally {
      await r.proxy.close(box.socket)
    }
  })

  it('refuses a call once the task’s budget is spent, as a 400 the harness stops on', async () => {
    const r = rig(
      { anthropic: fake.url },
      { limits: { taskUsd: 0.0001, personDayUsd: 40, orgMonthUsd: 600 } },
    )
    const box = r.box()
    await r.proxy.open(box)
    try {
      const body = cachedRequest('claude-sonnet-5-5', false)
      expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
      const before = fake.heard.length
      const refused = await ask(box.socket, 'POST', '/anthropic/v1/messages', body)
      expect(refused.status).toBe(400)
      expect(JSON.parse(refused.body)).toMatchObject({
        type: 'error',
        error: { type: 'invalid_request_error', message: /this task's budget of \$0\.00 is spent/ },
      })
      expect(fake.heard.length).toBe(before)
      expect(r.lines.find((l) => l.type === 'egress_refused')).toMatchObject({
        detail: { why: 'budget', level: 'task' },
      })
    } finally {
      await r.proxy.close(box.socket)
    }
  })

  it('holds a box to its own task budget, a research task’s $1.50 rather than the node’s $10', async () => {
    const r = rig({ anthropic: fake.url })
    // A first call costs a fraction of a cent at Sonnet's list: under $10, over a budget of a tenth of a cent.
    const box = r.box({ task: 'tade/research-test', taskUsd: 0.001 })
    await r.proxy.open(box)
    try {
      // Words of its own, so the first call writes the cache rather than reading another test's.
      const body = cachedRequest('claude-sonnet-5-5', false, 'A research agent reads. ')
      expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
      const refused = await ask(box.socket, 'POST', '/anthropic/v1/messages', body)
      expect(refused.status).toBe(400)
      expect(refused.body).toMatch(/this task's budget of \$0\.00 is spent/)
      expect(r.lines.find((l) => l.type === 'egress_refused')).toMatchObject({
        task: 'tade/research-test',
        detail: { level: 'task', limitUsd: 0.001 },
      })
    } finally {
      await r.proxy.close(box.socket)
    }
  })

  it('lets a running box past a spent budget once it is raised where it is, without opening it again', async () => {
    const r = rig({ anthropic: fake.url })
    const box = r.box({ task: 'tade/raised-test', taskUsd: 0.001 })
    await r.proxy.open(box)
    try {
      const body = cachedRequest('claude-sonnet-5-5', false, 'A raised agent reads. ')
      expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
      expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(400)
      // The +$10 of design §12.4: the next call is held to the new budget.
      r.proxy.budgeting(box.socket, 10)
      expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
      expect(() => r.proxy.budgeting(join(dir, 'not-open.sock'), 10)).toThrow('is not open')
    } finally {
      await r.proxy.close(box.socket)
    }
  })

  it('holds every box to a person’s day and the month as its server says them, over its own', async () => {
    const r = rig({ anthropic: fake.url })
    const box = r.box({ task: 'tade/said-test' })
    await r.proxy.open(box)
    try {
      const body = cachedRequest('claude-sonnet-5-5', false, 'A said budget reads. ')
      // Under the node's own $40 a day, a first call goes.
      expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
      // The server's `boxes.budgets`: a person's day of a tenth of a cent, spent by that call.
      r.proxy.limiting({ personDayUsd: 0.001, orgMonthUsd: 600 })
      const refused = await ask(box.socket, 'POST', '/anthropic/v1/messages', body)
      expect(refused.status).toBe(400)
      expect(refused.body).toMatch(/today's budget for the person this task is for of \$0\.00/)
      expect(r.lines.find((l) => l.type === 'egress_refused')).toMatchObject({
        detail: { why: 'budget', level: 'person', limitUsd: 0.001 },
      })
      // Raised again, and the next call goes.
      r.proxy.limiting({ personDayUsd: 40, orgMonthUsd: 600 })
      expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
    } finally {
      await r.proxy.close(box.socket)
    }
  })

  it('holds a box to a turn ceiling its server says, and lets null turn it off', async () => {
    const r = rig({ anthropic: fake.url })
    const box = r.box({ task: 'tade/turn-test' })
    await r.proxy.open(box)
    try {
      const body = cachedRequest('claude-sonnet-5-5', false, 'A turn budget reads. ')
      r.lines.push({ type: 'turn_started', task: box.task, run: 'r_turn', detail: {} })
      expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
      r.proxy.limiting({ personDayUsd: 40, orgMonthUsd: 600, turnUsd: 0.000001 })
      const refused = await ask(box.socket, 'POST', '/anthropic/v1/messages', body)
      expect(refused.status).toBe(400)
      expect(refused.body).toMatch(/this turn's budget of \$0\.00 is spent/)
      expect(r.lines.find((l) => l.type === 'egress_refused')).toMatchObject({
        detail: { why: 'budget', level: 'turn', limitUsd: 0.000001 },
      })
      r.proxy.limiting({ personDayUsd: 40, orgMonthUsd: 600, turnUsd: null })
      expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
    } finally {
      await r.proxy.close(box.socket)
    }
  })

  it('stops a task that has made its cap of calls, and one that has worked past its minutes, as it stops a spent budget', async () => {
    const minutes = { change: 240, research: 90, investigate: 90, answer: 90, operate: 90 }
    const r = rig({ anthropic: fake.url }, { giveUp: { calls: 2, minutes } })
    const box = r.box({ task: 'tade/long-test' })
    await r.proxy.open(box)
    try {
      const body = cachedRequest('claude-sonnet-5-5', false)
      for (let i = 0; i < 2; i++)
        expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
      const refused = await ask(box.socket, 'POST', '/anthropic/v1/messages', body)
      expect(refused.status).toBe(400)
      expect(refused.headers['x-tade-refused']).toBe('give-up')
      expect(JSON.parse(refused.body).error.message).toBe(
        'Tade: this task has made 2 model calls, and 2 is where Tade stops one. Commit and push what you have, say where you got to and what is left, and stop.',
      )
      expect(r.lines.find((l) => l.type === 'egress_refused')).toMatchObject({
        detail: { why: 'give up', cap: 'calls', reached: 2, limit: 2 },
      })
    } finally {
      await r.proxy.close(box.socket)
    }
    // Minutes: the clock is the time between calls, so a call ninety minutes
    // after the last is a task that has worked ten (each gap held to ten),
    // and a research box's cap of five is past.
    const t = rig({ anthropic: fake.url })
    const research = t.box({ task: 'tade/research-long', capMinutes: 5 })
    await t.proxy.open(research)
    try {
      const body = cachedRequest('claude-sonnet-5-5', false)
      expect((await ask(research.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
      t.tick(90 * 60_000)
      const refused = await ask(research.socket, 'POST', '/anthropic/v1/messages', body)
      expect(refused.status).toBe(400)
      expect(JSON.parse(refused.body).error.message).toMatch(
        /^Tade: this task has worked 10 minutes, and 5 is where Tade stops one\./,
      )
    } finally {
      await t.proxy.close(research.socket)
    }
  })

  it('lets a task stopped at its call cap go on once a person raised it, from its next call', async () => {
    // ipax, 24 Dec: a task at its 400th call was refused at once ever after, until a new task.
    const minutes = { change: 240, research: 90, investigate: 90, answer: 90, operate: 90 }
    const r = rig({ anthropic: fake.url }, { giveUp: { calls: 1, minutes } })
    const box = r.box({ task: 'tade/raised-test' })
    await r.proxy.open(box)
    try {
      const body = cachedRequest('claude-sonnet-5-5', false)
      expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
      expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(400)
      r.proxy.calling(box.socket, 2)
      expect((await ask(box.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
      // Held to the raised cap now, and refused past it with that figure.
      const refused = await ask(box.socket, 'POST', '/anthropic/v1/messages', body)
      expect(JSON.parse(refused.body).error.message).toMatch(/has made 2 model calls, and 2 is/)
    } finally {
      await r.proxy.close(box.socket)
    }
    // A box opened with a raised cap starts held to it.
    const t = rig({ anthropic: fake.url }, { giveUp: { calls: 1, minutes } })
    const raised = t.box({ task: 'tade/raised-open', calls: 3 })
    await t.proxy.open(raised)
    try {
      const body = cachedRequest('claude-sonnet-5-5', false)
      for (let i = 0; i < 3; i++)
        expect((await ask(raised.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(200)
      expect((await ask(raised.socket, 'POST', '/anthropic/v1/messages', body)).status).toBe(400)
    } finally {
      await t.proxy.close(raised.socket)
    }
    expect(() => r.proxy.calling(join(dir, 'never.sock'), 5)).toThrow('is not open')
  })

  it('answers what the upstream answered, errors included, and writes no usage for one', async () => {
    const r = rig({ anthropic: fake.url })
    const box = r.box()
    await r.proxy.open(box)
    try {
      fake.failNext(429, 'rate_limit_error')
      const limited = await ask(
        box.socket,
        'POST',
        '/anthropic/v1/messages',
        cachedRequest('claude-sonnet-5-5', false),
      )
      expect(limited.status).toBe(429)
      expect(JSON.parse(limited.body).error.type).toBe('rate_limit_error')
      expect(usageLines(r.lines)).toEqual([])
    } finally {
      await r.proxy.close(box.socket)
    }
  })

  it('says, rather than passes over, a call that worked and whose usage could not be read', async () => {
    const odd = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"no":"usage"}')
    })
    await new Promise<void>((resolve) => odd.listen(0, '127.0.0.1', resolve))
    const r = rig({ anthropic: `http://127.0.0.1:${(odd.address() as AddressInfo).port}` })
    const box = r.box()
    await r.proxy.open(box)
    try {
      expect(
        (await ask(box.socket, 'POST', '/anthropic/v1/messages', { model: 'claude-sonnet-5-5' }))
          .status,
      ).toBe(200)
      expect(r.lines).toMatchObject([
        {
          type: 'warning',
          detail: { message: /without a usage Tade could read.*budget does not count it/ },
        },
      ])
    } finally {
      await r.proxy.close(box.socket)
      odd.close()
    }
  })

  it('has no route a box was not given, and no key it does not have', async () => {
    const r = rig({ anthropic: fake.url })
    const box = r.box({ routes: ['openai'] })
    await r.proxy.open(box)
    const bare = new EgressProxy({
      routes: withUpstreams(ROUTES, { anthropic: fake.url }),
      secret: () => undefined,
      record: () => {},
      events: () => [],
    })
    const keyless = r.box()
    await bare.open(keyless)
    try {
      const none = await ask(box.socket, 'POST', '/anthropic/v1/messages', {})
      expect(none.status).toBe(404)
      expect(none.body).toMatch(/no route called "anthropic"/)
      const unkeyed = await ask(keyless.socket, 'POST', '/anthropic/v1/messages', {})
      expect(unkeyed.status).toBe(503)
      expect(JSON.parse(unkeyed.body).error.message).toMatch(/has no key on this node/)
      await expect(r.proxy.open(r.box({ routes: ['nowhere'] }))).rejects.toThrow(
        /no route called nowhere/,
      )
      await expect(r.proxy.open(box)).rejects.toThrow(/already open/)
    } finally {
      await r.proxy.close(box.socket)
      await bare.closeAll()
    }
  })
})

describe('a model route to OpenRouter', () => {
  it.each(['start', 'delta'] as const)(
    'sends the session as a header, and prices the call at the cost from message_%s',
    async (costOn) => {
      const fake = await fakeOpenRouter({ key: KEYS.openrouter, costOn })
      const r = rig({ openrouter: fake.url })
      const box = r.box()
      await r.proxy.open(box)
      try {
        const body = JSON.stringify(cachedRequest('anthropic/claude-sonnet-5.5', true))
        await ask(box.socket, 'POST', '/openrouter/api/v1/messages', body, {
          authorization: 'Bearer tade-egress-placeholder',
          'x-api-key': '',
        })
        const second = await ask(box.socket, 'POST', '/openrouter/api/v1/messages', body, {
          authorization: 'Bearer tade-egress-placeholder',
        })
        expect(second.status).toBe(200)
        const heard = fake.heard.at(-1)
        expect(heard?.headers.authorization).toBe(`Bearer ${KEYS.openrouter}`)
        expect(heard?.headers['x-session-id']).toBe('tade/egress-test')
        expect(heard?.headers['x-api-key']).toBeUndefined()
        expect(heard?.body.toString()).toBe(body)
        const [, hit] = usageLines(r.lines)
        expect(hit?.detail).toMatchObject({
          model: 'claude-sonnet-5.5',
          modelId: 'anthropic/claude-sonnet-5.5',
          provider: 'openrouter',
        })
        expect(hit?.detail?.cacheRead).toBeGreaterThan(1024)
        expect(typeof hit?.detail?.providerUsd).toBe('number')
        expect(hit?.detail?.providerUsd).toBeGreaterThan(0)
        // OpenRouter's bill is the call's price, and wins over the list price
        // the same tokens of Sonnet 5.5 would come to here.
        expect(hit?.detail).toMatchObject({ usd: hit?.detail?.providerUsd, priced: 'exact' })
        const spend = spendFrom([asEvent(hit as EventInput)])
        expect(spend.total.usdExact).toBe(hit?.detail?.providerUsd)
        expect(spend.total.usdListed).toBe(0)
      } finally {
        await r.proxy.close(box.socket)
        await fake.close()
      }
    },
  )

  it('holds a long task name to 256 characters, and the session still keeps its provider', async () => {
    const fake = await fakeOpenRouter({ key: KEYS.openrouter })
    const r = rig({ openrouter: fake.url })
    const box = r.box({ task: `tade/${'x'.repeat(300)}` })
    await r.proxy.open(box)
    try {
      const body = cachedRequest('anthropic/claude-sonnet-5.5', false)
      await ask(box.socket, 'POST', '/openrouter/api/v1/messages', body)
      await ask(box.socket, 'POST', '/openrouter/api/v1/messages', body)
      expect(fake.heard.at(-1)?.headers['x-session-id']).toHaveLength(256)
      expect(usageLines(r.lines).at(-1)?.detail?.cacheRead).toBeGreaterThan(1024)
    } finally {
      await r.proxy.close(box.socket)
      await fake.close()
    }
  })

  it('prices a response-cache hit, every counter zero, at nothing', async () => {
    const fake = await fakeOpenRouter({ key: KEYS.openrouter })
    const r = rig({ openrouter: fake.url })
    const box = r.box()
    await r.proxy.open(box)
    try {
      const body = cachedRequest('anthropic/claude-sonnet-5.5', true)
      const miss = await ask(box.socket, 'POST', '/openrouter/api/v1/messages', body, {
        'x-openrouter-cache': 'true',
      })
      const hit = await ask(box.socket, 'POST', '/openrouter/api/v1/messages', body, {
        'x-openrouter-cache': 'true',
      })
      expect(miss.headers['x-openrouter-cache']).toBe('MISS')
      expect(hit.headers['x-openrouter-cache']).toBe('HIT')
      const row = usageLines(r.lines).at(-1)
      expect(row?.detail).toMatchObject({
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        providerUsd: 0,
        responseCached: true,
      })
      const spend = spendFrom([asEvent(row as EventInput)])
      expect(spend.total.usd).toBe(0)
      expect(spend.total.tokensUnpriced).toBe(0)
    } finally {
      await r.proxy.close(box.socket)
      await fake.close()
    }
  })

  it('reads pi’s chat completions, the cached tokens taken out of the prompt', async () => {
    const fake = await fakeOpenRouter({ key: KEYS.openrouter })
    const r = rig({ openrouter: fake.url })
    const box = r.box({ harness: 'pi' })
    await r.proxy.open(box)
    try {
      const body = {
        model: 'deepseek/deepseek-v4',
        stream: true,
        messages: [
          { role: 'system', content: 'You are a careful agent. '.repeat(400) },
          { role: 'user', content: 'say ok' },
        ],
      }
      await ask(box.socket, 'POST', '/openrouter/api/v1/chat/completions', body)
      await ask(box.socket, 'POST', '/openrouter/api/v1/chat/completions', body)
      const [first, second] = usageLines(r.lines)
      expect(first?.detail).toMatchObject({
        model: 'deepseek-v4',
        harness: 'pi',
        cacheRead: 0,
        cacheWrite: 0,
      })
      // What was cached is taken out of the prompt, not counted twice.
      const prompt = (first?.detail?.input as number) + (first?.detail?.cacheRead as number)
      expect(second?.detail?.cacheRead).toBeGreaterThan(1024)
      expect((second?.detail?.input as number) + (second?.detail?.cacheRead as number)).toBe(prompt)
      expect(second?.detail?.providerUsd).toBeGreaterThan(0)
    } finally {
      await r.proxy.close(box.socket)
      await fake.close()
    }
  })
})

describe('a model route to OpenAI', () => {
  it('reads Codex’s Responses usage, cached tokens out of the input, and charges no cache write', async () => {
    const fake = await fakeOpenAi({ key: KEYS.openai })
    const r = rig({ openai: fake.url })
    const box = r.box({ harness: 'codex' })
    await r.proxy.open(box)
    try {
      const body = {
        model: 'gpt-5.3-codex',
        stream: true,
        instructions: 'Be careful. '.repeat(500),
        input: [{ role: 'user', content: 'say ok' }],
      }
      await ask(box.socket, 'POST', '/openai/v1/responses', body, {
        authorization: 'Bearer tade-egress-placeholder',
      })
      const answered = await ask(box.socket, 'POST', '/openai/v1/responses', body, {
        authorization: 'Bearer tade-egress-placeholder',
      })
      expect(answered.status).toBe(200)
      expect(fake.heard.at(-1)?.headers.authorization).toBe(`Bearer ${KEYS.openai}`)
      const [first, second] = usageLines(r.lines)
      expect(first?.detail).toMatchObject({ model: 'gpt-5.3-codex', cacheRead: 0, cacheWrite: 0 })
      expect(second?.detail?.cacheWrite).toBe(0)
      expect(second?.detail?.cacheRead).toBeGreaterThanOrEqual(1024)
      expect((second?.detail?.cacheRead as number) % 128).toBe(0)
      expect((second?.detail?.input as number) + (second?.detail?.cacheRead as number)).toBe(
        first?.detail?.input,
      )
      expect(spendFrom(usageLines(r.lines).map(asEvent)).total.tokensUnpriced).toBe(0)
      // Refused in OpenAI's own shape, not Anthropic's.
      fake.failNext(400, 'invalid_request_error')
      const failed = await ask(box.socket, 'POST', '/openai/v1/responses', body)
      expect(JSON.parse(failed.body).error.type).toBe('invalid_request_error')
    } finally {
      await r.proxy.close(box.socket)
      await fake.close()
    }
  })
})

describe('a subscription’s route', () => {
  const ACCESS = 'chatgpt-access-FAKE'

  it('attaches the person’s current access token and account, strips the box’s, and files the call as a plan’s', async () => {
    // The fake behind the route is the Responses API at the path the ChatGPT backend serves it under.
    const fake = await fakeOpenAi({ key: ACCESS })
    const asked: [string, string | null][] = []
    const r = rig(
      { chatgpt: `${fake.url}/v1` },
      {
        subscription: async (vendor, person) => {
          asked.push([vendor, person])
          return person === 'u_amir'
            ? { token: ACCESS, headers: { 'ChatGPT-Account-Id': 'acct-FAKE' } }
            : undefined
        },
      },
    )
    const box = r.box({ harness: 'codex', routes: ['chatgpt'] })
    const stranger = r.box({ harness: 'codex', routes: ['chatgpt'], person: 'u_other' })
    await r.proxy.open(box)
    await r.proxy.open(stranger)
    try {
      const body = { model: 'gpt-5.3-codex', input: [{ role: 'user', content: 'say ok' }] }
      const answered = await ask(box.socket, 'POST', '/chatgpt/responses', body, {
        authorization: 'Bearer tade-egress-placeholder',
        'chatgpt-account-id': 'acct-the-box-said',
      })
      expect(answered.status).toBe(200)
      const heard = fake.heard.at(-1)
      expect(heard?.headers.authorization).toBe(`Bearer ${ACCESS}`)
      expect(heard?.headers['chatgpt-account-id']).toBe('acct-FAKE')
      expect(JSON.stringify(heard?.headers)).not.toContain('placeholder')
      expect(asked).toEqual([['openai', 'u_amir']])
      const [used] = usageLines(r.lines)
      expect(used?.detail).toMatchObject({
        provider: 'openai',
        harness: 'codex',
        route: 'chatgpt',
        plan: true,
      })
      // A plan's tokens are never money.
      const spend = spendFrom(usageLines(r.lines).map(asEvent))
      expect(spend.total.usdListed).toBe(0)
      expect(spend.total.tokensOnPlan).toBeGreaterThan(0)

      // Somebody with no subscription here is refused in OpenAI's shape, and nothing goes up.
      const before = fake.heard.length
      const refused = await ask(stranger.socket, 'POST', '/chatgpt/responses', body)
      expect(refused.status).toBe(503)
      expect(JSON.parse(refused.body).error.message).toMatch(/no subscription for u_other/)
      expect(fake.heard.length).toBe(before)
    } finally {
      await r.proxy.close(box.socket)
      await r.proxy.close(stranger.socket)
      await fake.close()
    }
  })

  it('attaches the person’s Claude token as a bearer on the claude route, and files the call as a plan’s', async () => {
    const OAUTH = 'sk-ant-oat01-FAKE-claude-plan'
    const fake = await fakeAnthropic({ key: KEYS.anthropic, oauth: OAUTH })
    const r = rig(
      { claude: fake.url },
      { subscription: async (vendor) => (vendor === 'anthropic' ? { token: OAUTH } : undefined) },
    )
    const box = r.box({ harness: 'durable', routes: ['claude'] })
    await r.proxy.open(box)
    try {
      const body = JSON.stringify(cachedRequest('claude-opus-5-5', false))
      const answered = await ask(box.socket, 'POST', '/claude/v1/messages', body, {
        authorization: 'Bearer tade-egress-placeholder',
        'x-api-key': 'tade-egress-placeholder',
        'anthropic-version': '2023-06-01',
      })
      expect(answered.status).toBe(200)
      const heard = fake.heard.at(-1)
      // The token goes as Claude Code sends it, and nothing of the box's or of the node's key.
      expect(heard?.headers.authorization).toBe(`Bearer ${OAUTH}`)
      expect(heard?.headers['x-api-key']).toBeUndefined()
      expect(JSON.stringify(heard?.headers)).not.toContain('placeholder')
      const [used] = usageLines(r.lines)
      expect(used?.detail).toMatchObject({
        provider: 'anthropic',
        harness: 'durable',
        route: 'claude',
        plan: true,
      })
      expect(spendFrom(usageLines(r.lines).map(asEvent)).total.usdListed).toBe(0)
    } finally {
      await r.proxy.close(box.socket)
      await fake.close()
    }
  })

  it('says a subscription that could not be made current, and forwards nothing stale', async () => {
    const fake = await fakeOpenAi({ key: ACCESS })
    const r = rig(
      { chatgpt: `${fake.url}/v1` },
      {
        subscription: async () => {
          throw new Error('OpenAI refused to refresh the Codex sign-in (401)')
        },
      },
    )
    const box = r.box({ harness: 'codex', routes: ['chatgpt'] })
    await r.proxy.open(box)
    try {
      const said = await ask(box.socket, 'POST', '/chatgpt/responses', { model: 'm', input: 'x' })
      expect(said.status).toBe(503)
      expect(JSON.parse(said.body).error.message).toMatch(/could not be used: OpenAI refused/)
      expect(fake.heard).toHaveLength(0)
      expect(r.lines.filter((l) => l.type === 'egress_refused')).toEqual([
        expect.objectContaining({
          detail: expect.objectContaining({ why: 'subscription unusable' }),
        }),
      ])
    } finally {
      await r.proxy.close(box.socket)
      await fake.close()
    }
  })
})

describe('refusals', () => {
  // On ipax, 12 Dec 2026, a harness retried a 503 for two hours: what its
  // server tells is the first, in the refusal's own words with what mends it.
  it('says a credential wanted once, with what would mend it, and when it is mended', async () => {
    const fake = await fakeAnthropic({ key: KEYS.anthropic })
    const held: Record<string, string> = {}
    const lines: EventInput[] = []
    let now = Date.parse('2026-12-12T01:00:00Z')
    const proxy = new EgressProxy({
      routes: withUpstreams(ROUTES, { anthropic: fake.url }),
      secret: (name) => held[name],
      record: (line) => lines.push(line),
      events: () => [],
      now: () => now,
    })
    const box: BoxEgress = {
      socket: join(dir, `box-${++sockets}.sock`),
      task: 'tade/wanting',
      person: null,
      harness: 'claude-code',
      routes: ['anthropic'],
      allow: [],
    }
    await proxy.open(box)
    const call = () =>
      ask(box.socket, 'POST', '/anthropic/v1/messages', cachedRequest('claude-sonnet-5-5', false), {
        'x-api-key': 'tade-egress-placeholder',
      })
    const refused = () => lines.filter((l) => l.type === 'egress_refused')
    try {
      for (let i = 0; i < 3; i++) {
        const said = await call()
        expect(said.status).toBe(503)
        expect(JSON.parse(said.body).error.message).toBe(
          'tade egress: the anthropic route has no key on this node',
        )
      }
      expect(refused()).toEqual([
        {
          type: 'egress_refused',
          task: 'tade/wanting',
          actor: 'agent:tade/wanting',
          for: null,
          detail: {
            why: 'no credential',
            what: '/anthropic',
            route: 'anthropic',
            says: 'the anthropic route has no key on this node',
            fix: 'give this node a key for the anthropic route',
          },
        },
      ])
      // A minute on, its retries are one line, counted, and never news again.
      now += REFUSED_EVERY_MS
      await call()
      expect(
        refused()
          .slice(1)
          .map((l) => [l.detail?.again, l.detail?.times]),
      ).toEqual([
        [true, 2],
        [true, undefined],
      ])
      // A key given, the next call goes through, and that is said.
      held.anthropic = KEYS.anthropic
      expect((await call()).status).toBe(200)
      expect(lines.filter((l) => l.type === 'egress_mended')).toEqual([
        expect.objectContaining({
          task: 'tade/wanting',
          detail: { route: 'anthropic', was: 'no credential' },
        }),
      ])
      // Gone again, it is news again.
      delete held.anthropic
      now += REFUSED_EVERY_MS
      await call()
      expect(refused().at(-1)?.detail?.again).toBeUndefined()
    } finally {
      await proxy.close(box.socket)
      await fake.close()
    }
  })

  // A key the provider refuses — revoked, mistyped — was forwarded as its
  // 401 and nothing written, so the task read working while every call failed.
  it('says a key its provider refused, forwards the provider’s answer, and mends when one is taken', async () => {
    const fake = await fakeAnthropic({ key: KEYS.anthropic })
    const held: Record<string, string> = { anthropic: 'sk-ant-api03-FAKE-revoked' }
    const lines: EventInput[] = []
    let now = Date.parse('2026-12-12T09:00:00Z')
    const proxy = new EgressProxy({
      routes: withUpstreams(ROUTES, { anthropic: fake.url }),
      secret: (name) => held[name],
      record: (line) => lines.push(line),
      events: () => [],
      now: () => now,
    })
    const box: BoxEgress = {
      socket: join(dir, `box-${++sockets}.sock`),
      task: 'tade/revoked',
      person: null,
      harness: 'claude-code',
      routes: ['anthropic'],
      allow: [],
    }
    await proxy.open(box)
    const call = () =>
      ask(box.socket, 'POST', '/anthropic/v1/messages', cachedRequest('claude-sonnet-5-5', false), {
        'x-api-key': 'tade-egress-placeholder',
      })
    const refused = () => lines.filter((l) => l.type === 'egress_refused')
    try {
      const said = await call()
      expect(said.status).toBe(401)
      expect(JSON.parse(said.body).error.type).toBe('authentication_error')
      expect(refused()).toEqual([
        {
          type: 'egress_refused',
          task: 'tade/revoked',
          actor: 'agent:tade/revoked',
          for: null,
          detail: {
            why: 'no credential',
            what: '/anthropic',
            route: 'anthropic',
            says: "the anthropic route's key on this node was refused by anthropic: it is wrong or has been revoked",
            fix: 'give this node a new key for the anthropic route',
          },
        },
      ])
      // Its retries are never news again, and nothing was mended by attaching it.
      now += REFUSED_EVERY_MS
      expect((await call()).status).toBe(401)
      expect(refused().at(-1)?.detail?.again).toBe(true)
      expect(lines.filter((l) => l.type === 'egress_mended')).toEqual([])
      // A new key given, read at the next call, which goes through: mended.
      held.anthropic = KEYS.anthropic
      expect((await call()).status).toBe(200)
      expect(lines.filter((l) => l.type === 'egress_mended')).toEqual([
        expect.objectContaining({
          task: 'tade/revoked',
          detail: { route: 'anthropic', was: 'no credential' },
        }),
      ])
    } finally {
      await proxy.close(box.socket)
      await fake.close()
    }
  })

  it('says a subscription its vendor refused although it was made current', async () => {
    const fake = await fakeOpenAi({ key: 'chatgpt-access-FAKE' })
    const r = rig(
      { chatgpt: `${fake.url}/v1` },
      { subscription: async () => ({ token: 'chatgpt-access-FAKE-revoked' }) },
    )
    const box = r.box({ harness: 'codex', routes: ['chatgpt'] })
    await r.proxy.open(box)
    try {
      const said = await ask(box.socket, 'POST', '/chatgpt/responses', { model: 'm', input: 'x' })
      expect(said.status).toBe(401)
      expect(r.lines.filter((l) => l.type === 'egress_refused')).toEqual([
        expect.objectContaining({
          detail: expect.objectContaining({
            why: 'subscription unusable',
            route: 'chatgpt',
            says: "the chatgpt route's subscription was refused by openai: its sign-in has been revoked",
            fix: "sign in to the openai subscription again on the server's setup",
          }),
        }),
      ])
    } finally {
      await r.proxy.close(box.socket)
      await fake.close()
    }
  })

  it('refuses plain HTTP, and writes one line a minute per kind with the count', async () => {
    const r = rig({})
    const box = r.box()
    await r.proxy.open(box)
    try {
      for (let i = 0; i < 3; i++) {
        const said = await ask(box.socket, 'GET', 'http://example.com/', undefined)
        expect(said.status).toBe(403)
      }
      expect(r.lines.filter((l) => l.type === 'egress_refused')).toEqual([
        expect.objectContaining({ detail: { why: 'plain http', what: 'GET example.com' } }),
      ])
      r.tick(REFUSED_EVERY_MS)
      await ask(box.socket, 'GET', 'http://example.com/', undefined)
      const refused = r.lines.filter((l) => l.type === 'egress_refused')
      expect(refused.map((l) => l.detail?.times)).toEqual([undefined, 2, undefined])
    } finally {
      await r.proxy.close(box.socket)
    }
    // What was counted when the box closed is written then.
    expect(r.lines.filter((l) => l.type === 'egress_refused')).toHaveLength(3)
  })
})

describe('tunnels', () => {
  /** A TLS-speaking "upstream" that answers whatever comes with a fixed reply, and what it was asked to dial. */
  let echo: Server
  let echoPort: number
  beforeAll(async () => {
    echo = createServer((s) => s.on('data', () => s.end('upstream heard you')))
    await new Promise<void>((resolve) => echo.listen(0, '127.0.0.1', resolve))
    echoPort = (echo.address() as AddressInfo).port
  })
  afterAll(() => echo.close())

  /** Open a CONNECT through the box's socket, and say what came of it. */
  function tunnel(
    socket: string,
    target: string,
    servername?: string,
  ): Promise<{ status: number; reply: string }> {
    return new Promise((resolve) => {
      const req = http.request({ socketPath: socket, method: 'CONNECT', path: target })
      req.on('connect', async (res, raw: Socket) => {
        if (res.statusCode !== 200) {
          raw.destroy()
          resolve({ status: res.statusCode ?? 0, reply: '' })
          return
        }
        let reply = ''
        raw.on('data', (c: Buffer) => {
          reply += c.toString()
        })
        raw.on('error', () => undefined)
        raw.on('close', () => resolve({ status: 200, reply }))
        // A real client's hello, sent as it would be: the proxy reads it in the clear.
        raw.write(await helloFrom(servername ?? ''))
      })
      req.end()
    })
  }

  /** The first bytes Node's own TLS client sends, asking for `servername`. */
  function helloFrom(servername: string): Promise<Buffer> {
    return new Promise((resolve) => {
      const catcher = createServer((s) => {
        s.once('data', (chunk: Buffer) => {
          resolve(chunk)
          s.destroy()
          catcher.close()
        })
      })
      catcher.listen(0, '127.0.0.1', () => {
        const { port } = catcher.address() as AddressInfo
        const client = tlsConnect({
          host: '127.0.0.1',
          port,
          servername,
          rejectUnauthorized: false,
        })
        client.on('error', () => client.destroy())
      })
    })
  }

  function tunnelling(allow: string[], resolved: string) {
    const lines: EventInput[] = []
    const proxy = new EgressProxy({
      secret: () => undefined,
      record: (l) => lines.push(l),
      events: () => [],
      lookup: async () => [{ address: resolved, family: 4 }],
      // The test's stand-in for a public address is loopback, reached by the connect below.
      reachable: (a) => a === '203.0.113.7',
      connect: ((o: { host: string; port: number }) => createConnection(o)) as never,
    })
    return {
      proxy,
      lines,
      box: {
        socket: join(dir, `t-${++sockets}.sock`),
        task: 'tade/t',
        person: null,
        harness: 'claude-code',
        routes: [],
        allow,
      },
    }
  }

  function createConnection(o: { host: string; port: number }) {
    return tcp({ host: '127.0.0.1', port: o.host === '203.0.113.7' ? echoPort : o.port })
  }

  it('carries a tunnel to an allowed name whose hello asks for that name', async () => {
    const t = tunnelling(['api.anthropic.com:443'], '203.0.113.7')
    await t.proxy.open(t.box)
    try {
      const said = await tunnel(t.box.socket, 'api.anthropic.com:443', 'api.anthropic.com')
      expect(said.status).toBe(200)
      expect(said.reply).toContain('upstream heard you')
      expect(t.lines).toEqual([])
    } finally {
      await t.proxy.closeAll()
    }
  })

  it('cuts a tunnel whose hello asks for another name, before anything is dialled', async () => {
    const t = tunnelling(['api.anthropic.com:443'], '203.0.113.7')
    await t.proxy.open(t.box)
    try {
      const said = await tunnel(t.box.socket, 'api.anthropic.com:443', 'evil.example.net')
      expect(said.reply).not.toContain('upstream heard you')
      expect(t.lines).toMatchObject([
        {
          type: 'egress_refused',
          detail: { why: 'server name', what: /asks for evil\.example\.net/ },
        },
      ])
    } finally {
      await t.proxy.closeAll()
    }
  })

  it('lets go of a tunnel whose client hangs up before its hello, and writes no refusal', async () => {
    const t = tunnelling(['api.anthropic.com:443'], '203.0.113.7')
    await t.proxy.open(t.box)
    try {
      const waited = await new Promise<number>((resolve) => {
        const req = http.request({
          socketPath: t.box.socket,
          method: 'CONNECT',
          path: 'api.anthropic.com:443',
        })
        req.on('connect', (_res, raw: Socket) => {
          raw.on('error', () => undefined)
          raw.resume()
          const at = Date.now()
          raw.on('close', () => resolve(Date.now() - at))
          // As the box's relay passes a client's hang-up on: its half ended, not destroyed.
          raw.end()
        })
        req.end()
      })
      // The proxy's half goes when the client's does, not at the hello's 10s deadline.
      expect(waited).toBeLessThan(5_000)
      expect(t.lines).toEqual([])
    } finally {
      await t.proxy.closeAll()
    }
  })

  it('opens what the server lists, and refuses what nobody listed — a subscription’s vendor included', async () => {
    // A subscription box, as its node opens it with `boxes.allow` set to GitHub and npm.
    const claude = { kind: 'subscription', vendor: 'anthropic' } as const
    const t = tunnelling(
      allowFor(claude, ['github.com:443', 'registry.npmjs.org:443']),
      '203.0.113.7',
    )
    await t.proxy.open(t.box)
    try {
      // Its model calls go by the claude route: a tunnel to Anthropic is no way round the proxy.
      expect((await tunnel(t.box.socket, 'api.anthropic.com:443')).status).toBe(403)
      for (const host of ['github.com', 'registry.npmjs.org']) {
        const said = await tunnel(t.box.socket, `${host}:443`, host)
        expect(said.status).toBe(200)
        expect(said.reply).toContain('upstream heard you')
      }
      expect((await tunnel(t.box.socket, 'codeload.github.com:443')).status).toBe(403)
      expect((await tunnel(t.box.socket, 'github.com:22')).status).toBe(403)
      // Written once for the box, as every refusal within `REFUSED_EVERY_MS` is.
      expect(t.lines.map((l) => [l.type, l.detail?.why])).toEqual([
        ['egress_refused', 'not on the allow-list'],
      ])
      expect(t.lines[0]?.detail?.what).toBe('CONNECT api.anthropic.com:443')
    } finally {
      await t.proxy.closeAll()
    }
  })

  it('refuses a host off the allow-list, and one that resolves to an address that is not public', async () => {
    const off = tunnelling(['api.anthropic.com:443'], '203.0.113.7')
    const rebinding = tunnelling(['api.anthropic.com:443'], '169.254.169.254')
    await off.proxy.open(off.box)
    await rebinding.proxy.open(rebinding.box)
    try {
      expect((await tunnel(off.box.socket, 'example.com:443')).status).toBe(403)
      expect((await tunnel(off.box.socket, 'api.anthropic.com:22')).status).toBe(403)
      expect((await tunnel(rebinding.box.socket, 'api.anthropic.com:443')).status).toBe(403)
      expect(off.lines.map((l) => l.detail?.why)).toEqual(['not on the allow-list'])
      expect(rebinding.lines.map((l) => l.detail?.why)).toEqual([
        'resolves to 169.254.169.254, which is not public',
      ])
    } finally {
      await off.proxy.closeAll()
      await rebinding.proxy.closeAll()
    }
  })
})

describe('the git route, against real git', () => {
  const repo = mkrepo({ remote: true })
  const remoteRoot = join(repo.remote as string, '..')
  let forge: Awaited<ReturnType<typeof fakeForge>>
  let r: ReturnType<typeof rig>
  let box: BoxEgress
  let inBox: Server
  let url: string
  beforeAll(async () => {
    forge = await fakeForge(remoteRoot)
    r = rig({ github: forge.url })
    box = r.box({ task: 'tade/x' })
    await r.proxy.open(box)
    inBox = await relay(box.socket, 0)
    url = `http://127.0.0.1:${(inBox.address() as AddressInfo).port}/github/remote.git`
  })
  afterAll(async () => {
    inBox.close()
    await r.proxy.closeAll()
    await forge.close()
  })
  afterEach(() => {
    r.lines.length = 0
  })

  // Asynchronously: the proxy answering git is in this process, and a
  // synchronous git would wait on it for ever.
  const git = async (...args: string[]) =>
    (
      await run('git', ['-C', repo.root, ...args], {
        encoding: 'utf8',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      })
    ).stdout
  const tryGit = async (...args: string[]) => {
    try {
      return { ok: true, said: await git(...args) }
    } catch (cause) {
      return { ok: false, said: String((cause as { stderr?: string }).stderr ?? cause) }
    }
  }

  it('fetches with the token attached, which the box never had', async () => {
    await git('fetch', url, 'main')
    expect(forge.seen.at(-1)?.authorization).toBe(
      `Basic ${Buffer.from(`x-access-token:${KEYS.github}`).toString('base64')}`,
    )
  })

  it('pushes the task’s own branch, force included', async () => {
    repo.commit('work', { 'a.txt': 'one\n' })
    expect((await tryGit('push', url, 'HEAD:refs/heads/tade/x')).ok).toBe(true)
    runGit(repo.root, 'commit', '--amend', '-qm', 'rewritten')
    expect((await tryGit('push', '--force', url, 'HEAD:refs/heads/tade/x')).ok).toBe(true)
    expect(
      execFileSync('git', ['-C', repo.remote as string, 'log', '-1', '--format=%s', 'tade/x'], {
        encoding: 'utf8',
      }).trim(),
    ).toBe('rewritten')
  })

  it('refuses main, another task’s branch and a delete, before the forge sees the pack', async () => {
    const before = execFileSync('git', ['-C', repo.remote as string, 'rev-parse', 'main'], {
      encoding: 'utf8',
    }).trim()
    const main = await tryGit('push', url, 'HEAD:refs/heads/main')
    expect(main.ok).toBe(false)
    expect(main.said).toMatch(
      /\[remote rejected\] HEAD -> main \(only refs\/heads\/tade\/x and refs\/heads\/tade\/x\/\* may be pushed\)/,
    )
    expect(main.said).toMatch(/refused before it reached the forge/)
    expect(
      execFileSync('git', ['-C', repo.remote as string, 'rev-parse', 'main'], {
        encoding: 'utf8',
      }).trim(),
    ).toBe(before)
    expect((await tryGit('push', url, 'HEAD:refs/heads/tade/y')).said).toMatch(/remote rejected/)
    expect((await tryGit('push', url, ':refs/heads/tade/x')).said).toMatch(
      /deleting a branch is not allowed/,
    )
    expect(r.lines.map((l) => l.detail?.why)).toEqual(['push'])
  })

  it('refuses Git LFS and a compressed push', async () => {
    expect(
      (await ask(box.socket, 'POST', '/github/remote.git/info/lfs/objects/batch', '{}')).status,
    ).toBe(403)
    const zipped = await ask(box.socket, 'POST', '/github/remote.git/git-receive-pack', 'x', {
      'content-encoding': 'gzip',
    })
    expect(zipped.status).toBe(415)
  })
})

afterAll(() => rmSync(dir, { recursive: true, force: true }))
