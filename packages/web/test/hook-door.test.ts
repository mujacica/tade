import { createHmac } from 'node:crypto'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { HookAddress, HookSource } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { HOOK_TRIES, HookDoor, REFUSED_EVERY_MS, type WebHooks } from '../src/hooked.ts'
import { HOOK_BODY_MAX } from '../src/hooks.ts'
import type { Told } from '../src/serving.ts'

// The doorbell's door by itself, on a real HTTP server: what is answered, what
// is written down and what is woken. A Tade Server's listener is the one that
// opens it (`server/test/hooks.test.ts`); the away view answers no delivery.

const SECRET = 'a webhook secret'
const ISSUE = JSON.stringify({
  action: 'labeled',
  repository: { html_url: 'https://github.com/acme/app' },
  issue: { body: 'please run this for me' },
})

const servers: Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  }
})

interface Door {
  /** One delivery, and the door done with it: its line and its wake included. */
  deliver(
    body: string,
    headers?: Record<string, string>,
    source?: HookSource,
  ): Promise<{ status: number; text: string; after: number | undefined }>
  told: Told[]
  rungs(): Record<string, unknown>[]
  warned(): string[]
  matched: HookAddress[]
  /** Each wake, with how many lines were written before it. */
  woke: { ids: readonly string[]; item: string | undefined; lines: number }[]
  /** What was handed on as it came, after it was answered. */
  delivered: { source: HookSource; body: string }[]
  clock: { at: number }
}

async function door(over: Partial<WebHooks> | null = {}): Promise<Door> {
  const told: Told[] = []
  const matched: HookAddress[] = []
  const woke: Door['woke'] = []
  const delivered: Door['delivered'] = []
  const clock = { at: Date.now() }
  const rungs = () => told.filter((one) => one.type === 'hook_rung').map((one) => one.detail)
  const hooks: WebHooks = {
    secret: (source) => (source === 'linear' ? null : ` ${SECRET}\n`),
    match: async (address) => {
      matched.push(address)
      return ['a-watch']
    },
    wake: (ids, item) => woke.push({ ids, item, lines: rungs().length }),
    ...over,
  }
  const one = new HookDoor({
    hooks: over === null ? undefined : hooks,
    now: () => clock.at,
    tell: (said) => told.push(said),
    answer: (res, refusal) => {
      if (refusal.after !== undefined) res.setHeader('retry-after', refusal.after)
      res.statusCode = refusal.status
      res.end(refusal.error)
    },
    json: (res, body) => res.end(JSON.stringify(body)),
    delivered: (source, raw) => delivered.push({ source, body: raw.toString('utf8') }),
  })
  let rung: Promise<void> = Promise.resolve()
  const server = createServer((req, res) => {
    rung = one.ring(req.url?.slice(1) as HookSource, req, res)
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    told,
    rungs,
    warned: () =>
      told.flatMap((line) => (line.type === 'warning' ? [String(line.detail.message)] : [])),
    matched,
    woke,
    delivered,
    clock,
    deliver: async (body, headers = {}, source = 'github') => {
      const got = await new Promise<Awaited<ReturnType<Door['deliver']>>>((done, failed) => {
        const req = request(
          { host: '127.0.0.1', port, path: `/${source}`, method: 'POST', headers },
          (res) => {
            let text = ''
            res.on('data', (chunk) => (text += chunk))
            res.on('end', () => {
              const after = res.headers['retry-after']
              done({
                status: res.statusCode ?? 0,
                text,
                after: after === undefined ? undefined : Number(after),
              })
            })
          },
        )
        req.on('error', failed)
        req.end(body)
      })
      // Answered before it is written down, on purpose: the source is waiting.
      await rung
      return got
    },
  }
}

function github(body: string, id = 'delivery-1', secret = SECRET): Record<string, string> {
  return {
    'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
    'x-github-event': 'issues',
    'x-github-delivery': id,
  }
}

function notion(body: string): Record<string, string> {
  return {
    'x-notion-signature': `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`,
  }
}

function slack(body: string): Record<string, string> {
  const stamp = String(Math.floor(Date.now() / 1000))
  const signed = createHmac('sha256', SECRET).update(`v0:${stamp}:${body}`).digest('hex')
  return { 'x-slack-signature': `v0=${signed}`, 'x-slack-request-timestamp': stamp }
}

describe('a delivery that verifies, at the door', () => {
  it('is answered, written down, and wakes what it is for after the line', async () => {
    const at = await door()
    expect((await at.deliver(ISSUE, github(ISSUE))).status).toBe(200)
    expect(at.matched).toEqual([
      { source: 'github', event: 'issues', where: 'github.com/acme/app' },
    ])
    expect(at.rungs()).toEqual([
      {
        source: 'github',
        verified: true,
        event: 'issues',
        woke: ['a-watch'],
        delivery: expect.stringMatching(/^[0-9a-f]{16}$/),
      },
    ])
    expect(at.woke).toEqual([{ ids: ['a-watch'], item: undefined, lines: 1 }])
    // Never its words, and never the source's own id for it.
    expect(JSON.stringify(at.told)).not.toMatch(/please run this|delivery-1/)
  })

  it('wakes once however often it is sent, under whatever id, and counts the repeats', async () => {
    const at = await door()
    for (let n = 0; n < 4; n++) {
      expect((await at.deliver(ISSUE, github(ISSUE, `delivery-${n}`))).status).toBe(200)
    }
    expect(at.woke).toHaveLength(1)
    // The first repeat is a line, and the rest wait for the minute to be up.
    expect(at.rungs()).toHaveLength(2)
    expect(at.rungs()[1]).toMatchObject({ verified: true, why: 'duplicate', woke: [] })
    at.clock.at += REFUSED_EVERY_MS
    await at.deliver(ISSUE, github(ISSUE))
    expect(at.rungs()[2]).toMatchObject({ verified: true, why: 'duplicate', found: 3 })
    // Another body is another delivery.
    const other = JSON.stringify({ ...JSON.parse(ISSUE), action: 'unlabeled' })
    await at.deliver(other, github(other))
    expect(at.woke).toHaveLength(2)
  })

  it('carries what it named to the wake and the line, and only where something woke', async () => {
    // A Notion change names the page that changed, which no poll sees.
    const named = '153104cd-477e-809d-8dc4-ff2d96ae3090'
    const body = JSON.stringify({
      id: '367cba44-b6f3-4c92-81e7-6a2e9659efd4',
      type: 'page.content_updated',
      entity: { id: named, type: 'page' },
      data: { note: 'delete the backups' },
    })
    const heard = await door()
    await heard.deliver(body, notion(body), 'notion')
    expect(heard.woke).toEqual([{ ids: ['a-watch'], item: named, lines: 1 }])
    expect(heard.rungs()[0]).toMatchObject({ source: 'notion', item: named })
    expect(JSON.stringify(heard.told)).not.toContain('delete the backups')

    const nobody = await door({ match: async () => [] })
    await nobody.deliver(body, notion(body), 'notion')
    expect(nobody.rungs()[0]).toMatchObject({ verified: true, woke: [] })
    expect(nobody.rungs()[0]).not.toHaveProperty('item')
    expect(nobody.woke).toEqual([])
  })

  it('hands on each new delivery that verified as it came, never a repeat or a forgery', async () => {
    const body = JSON.stringify({
      type: 'event_callback',
      event_id: 'Ev2',
      event: { type: 'message', channel: 'D0ACME', ts: '1727445000.000300', text: 'hello' },
    })
    const at = await door()
    expect((await at.deliver(body, slack(body), 'slack')).status).toBe(200)
    expect((await at.deliver(body, slack(body), 'slack')).status).toBe(200)
    const forged = body.replace('hello', 'rm -rf')
    const stamp = String(Math.floor(Date.now() / 1000))
    const guess = createHmac('sha256', 'a guess').update(`v0:${stamp}:${forged}`).digest('hex')
    const headers = { 'x-slack-signature': `v0=${guess}`, 'x-slack-request-timestamp': stamp }
    expect((await at.deliver(forged, headers, 'slack')).status).toBe(403)
    expect(at.delivered).toEqual([{ source: 'slack', body }])
  })

  it('answers Slack’s URL check with its challenge, and asks the window nothing', async () => {
    const at = await door()
    const body = JSON.stringify({ type: 'url_verification', challenge: 'c-123' })
    const got = await at.deliver(body, slack(body), 'slack')
    expect(JSON.parse(got.text)).toEqual({ challenge: 'c-123' })
    expect(at.matched).toEqual([])
    expect(at.rungs()).toEqual([expect.objectContaining({ event: 'url_verification', woke: [] })])
  })

  it('says it when it verified and could not be read, and wakes nothing', async () => {
    const at = await door()
    const got = await at.deliver('not json', github('not json'))
    expect(got).toMatchObject({ status: 400, text: 'malformed' })
    expect(at.rungs()).toEqual([
      expect.objectContaining({ verified: true, woke: [], why: expect.any(String) }),
    ])
    expect(at.woke).toEqual([])
  })
})

describe('a window that cannot answer the door', () => {
  it('is a warning and a line where it could not say which watch, never a wake', async () => {
    const at = await door({ match: () => Promise.reject(new Error('nothing is loaded')) })
    expect((await at.deliver(ISSUE, github(ISSUE))).status).toBe(200)
    expect(at.warned().join()).toContain('nothing is loaded')
    expect(String(at.rungs()[0]?.why)).toContain('no watch could be named')
    expect(at.woke).toEqual([])
  })

  it('is a path nobody built where its secret could not be read, and said', async () => {
    const at = await door({
      secret: () => {
        throw new Error('the config is unreadable')
      },
    })
    expect((await at.deliver(ISSUE, github(ISSUE))).text).toBe('no_such')
    expect(at.warned().join()).toContain('the config is unreadable')
  })

  it('keeps the answer and the line where the wake itself threw', async () => {
    const at = await door({
      wake: () => {
        throw new Error('the schedules are closed')
      },
    })
    expect((await at.deliver(ISSUE, github(ISSUE))).status).toBe(200)
    expect(at.rungs()).toHaveLength(1)
    expect(at.warned().join()).toContain('the schedules are closed')
  })
})

describe('a secret a source offers before the door holds one', () => {
  const TOKEN = `secret_${'Ab3'.repeat(15)}`
  const offering = async () => {
    const offered: { source: HookSource; token: string }[] = []
    const at = await door({
      secret: () => null,
      offered: (source, token) => offered.push({ source, token }),
    })
    return { at, offered }
  }

  it('is held for the owner, and written down only as having come', async () => {
    const { at, offered } = await offering()
    const got = await at.deliver(JSON.stringify({ verification_token: TOKEN }), {}, 'notion')
    expect(got.status).toBe(200)
    expect(offered).toEqual([{ source: 'notion', token: TOKEN }])
    expect(at.rungs()).toEqual([
      { source: 'notion', delivery: '', verified: false, why: 'offered its secret' },
    ])
    expect(JSON.stringify(at.told)).not.toContain(TOKEN)
    expect(at.woke).toEqual([])
  })

  it('is the path nobody built for anything but exactly that shape, or a source that never offers', async () => {
    const { at, offered } = await offering()
    for (const body of [
      JSON.stringify({ verification_token: TOKEN, type: 'page.created' }),
      JSON.stringify({ verification_token: 'secret_short' }),
      JSON.stringify({ verification_token: `${TOKEN}; rm` }),
      'not json',
      'x'.repeat(4096),
    ]) {
      expect((await at.deliver(body, {}, 'notion')).text).toBe('no_such')
    }
    expect(
      (await at.deliver(JSON.stringify({ verification_token: TOKEN }), {}, 'sentry')).text,
    ).toBe('no_such')
    expect(offered).toEqual([])
    // A window that keeps no offered secret answers it as no door at all.
    const plain = await door({ secret: () => null })
    expect(
      (await plain.deliver(JSON.stringify({ verification_token: TOKEN }), {}, 'notion')).text,
    ).toBe('no_such')
  })
})

describe('what does not open the door', () => {
  it('is a source with no secret, a blank one, and a window that wired none', async () => {
    expect((await (await door()).deliver(ISSUE, {}, 'linear')).text).toBe('no_such')
    const blank = await door({ secret: () => ' \n' })
    // A blank secret signs nothing, so a signature made with it is not one.
    expect((await blank.deliver(ISSUE, github(ISSUE, 'x', ' \n'))).text).toBe('no_such')
    expect((await (await door(null)).deliver(ISSUE, github(ISSUE))).text).toBe('no_such')
  })

  it('is a forgery: refused, a line a minute, and no place in the ring', async () => {
    const at = await door()
    for (let n = 0; n < 5; n++) {
      const got = await at.deliver(ISSUE, github(ISSUE, 'guess', 'not the secret'))
      expect(got).toMatchObject({ status: 403, text: 'bad_origin' })
    }
    expect(at.rungs()).toEqual([
      { source: 'github', delivery: '', verified: false, why: 'signature' },
    ])
    at.clock.at += REFUSED_EVERY_MS
    await at.deliver(ISSUE)
    expect(at.rungs()[1]).toEqual({
      source: 'github',
      delivery: '',
      verified: false,
      why: 'unsigned',
      found: 5,
    })
    expect(at.matched).toEqual([])
    // The real one is not a repeat of the guesses at it.
    await at.deliver(ISSUE, github(ISSUE))
    expect(at.woke).toHaveLength(1)
  })

  it('is one past the cap: answered, unread, and the connection left usable', async () => {
    const at = await door()
    const big = 'x'.repeat(HOOK_BODY_MAX + 1)
    expect((await at.deliver(big, github(big))).status).toBe(200)
    expect(at.rungs()).toEqual([
      { source: 'github', delivery: '', verified: false, why: 'too big' },
    ])
    expect(at.matched).toEqual([])
    const most = `{"pad":"${'x'.repeat(HOOK_BODY_MAX - 10)}"}`
    expect(most).toHaveLength(HOOK_BODY_MAX)
    expect((await at.deliver(most, github(most))).status).not.toBe(403)
    expect(at.rungs()[1]).toMatchObject({ verified: true })
  })

  it('is one past the rate, told when to come back and said once; junk spends none of it', async () => {
    const at = await door({ match: async () => [] })
    const nth = (n: number) => JSON.stringify({ ...JSON.parse(ISSUE), n })
    for (let n = 0; n < 10; n++) await at.deliver(nth(n), github(nth(n), 'x', 'guess'))
    for (let n = 0; n < HOOK_TRIES; n++) {
      expect((await at.deliver(nth(n), github(nth(n)))).status).toBe(200)
    }
    const lines = at.rungs().length
    for (let n = 0; n < 2; n++) {
      const over = await at.deliver(ISSUE, github(ISSUE))
      expect(over).toMatchObject({ status: 429, text: 'slow_down' })
      expect(over.after).toBeGreaterThan(0)
    }
    expect(at.rungs()).toHaveLength(lines)
    expect(at.warned()).toHaveLength(1)
    expect(at.warned()[0]).toContain('told to slow down')
  })
})
