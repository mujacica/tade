import { createHash } from 'node:crypto'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { PlaceSession, PlaceShare, ShareAsk } from '@tade/protocol/place'
import type { Device } from '@tade/protocol/serve'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SHARE_HEADER, SHARE_READS_A_MINUTE, ShareDoor } from '../src/desk-shares.ts'
import { Hub, placesPath } from '../src/hub.ts'
import { PICK_CANNOT, PICKS_FILE, SharePicks } from '../src/share-picks.ts'

// Shares on a Tade Server (roam P6's server half): a linked laptop's shares
// kept here and held to the window's rules again, a link opened at the
// server's address, and one handed to a person here by picking them — every
// read relayed down to the laptop for that share alone, and none of it
// reaching an agent.

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-12-16T09:00:00.000Z')
const OWNER = 'u_1'
const ANA = 'u_2'
const BO = 'u_3'

function deviceOf(id: string, user = OWNER, over: Partial<Device> = {}): Device {
  return {
    id,
    user,
    kind: 'local',
    label: id,
    key: 'k',
    linked: '2026-12-16T08:00:00.000Z',
    revoked: false,
    ...over,
  }
}

const tokenOf = (n: number) => `token-${String(n).padStart(20, '0')}`
const digestOf = (token: string) => createHash('sha256').update(token).digest('hex')

function shareOf(n: number, over: Partial<PlaceShare> = {}): PlaceShare {
  return {
    id: n.toString(16).padStart(16, '0'),
    digest: digestOf(tokenOf(n)),
    task: 'shop/cart',
    document: 'plan.md',
    changes: true,
    comments: true,
    at: new Date(NOW - DAY).toISOString(),
    until: new Date(NOW + 6 * DAY).toISOString(),
    ...over,
  }
}

/** A laptop's link as the hub holds it: every read answered as the test says, and remembered. */
function laptop(
  answer: (ask: ShareAsk, by: string) => { body: string | null; refused: string | null },
) {
  const asked: { ask: ShareAsk; by: string }[] = []
  const session: PlaceSession = {
    device: 'mac',
    act: async () => ({ outcome: null, again: false, refused: 'no verbs here' }),
    share: async (ask, by) => {
      asked.push({ ask, by })
      return answer(ask, by)
    },
  }
  return { session, asked }
}

describe('a laptop’s shares, kept on its server', () => {
  it('are held to the window’s rules again: thirty days at the most, none expired, a time that is none opens nothing', () => {
    const said: string[] = []
    const hub = new Hub({
      home: tmp('tade-shares-'),
      clock: () => NOW,
      tell: (one) => said.push(one),
    })
    hub.sharesPut({ device: 'mac', name: 'mac', user: OWNER }, [
      shareOf(1),
      // Made yesterday and said to last a year: thirty days from when it was made.
      shareOf(2, { until: new Date(NOW + 365 * DAY).toISOString() }),
      shareOf(3, { until: new Date(NOW - 1).toISOString() }),
      shareOf(4, { at: 'yesterday' }),
      // Said to have been made in a month's time: never past thirty days from now either.
      shareOf(5, {
        at: new Date(NOW + 60 * DAY).toISOString(),
        until: new Date(NOW + 80 * DAY).toISOString(),
      }),
    ])
    const kept = hub.sharesOf(OWNER, [deviceOf('mac')])
    expect(kept.map((one) => one.share.id).sort()).toEqual([
      shareOf(1).id,
      shareOf(2).id,
      shareOf(5).id,
    ])
    expect(kept.find((one) => one.share.id === shareOf(2).id)?.share.ends).toBe(
      NOW - DAY + 30 * DAY,
    )
    expect(kept.find((one) => one.share.id === shareOf(5).id)?.share.ends).toBe(NOW + 30 * DAY)
    // The one whose time is none is said, never dropped in silence; an expired one is simply over.
    expect(said).toEqual([
      'mac put up 1 share whose time is not one: they open nothing through this server',
    ])
  })

  it('keep at most two hundred live for one person across their laptops, the newest, and say what was left out', () => {
    const said: string[] = []
    const hub = new Hub({
      home: tmp('tade-shares-'),
      clock: () => NOW,
      tell: (one) => said.push(one),
    })
    const many = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) =>
        shareOf(from + i, { at: new Date(NOW - DAY + (from + i) * 1000).toISOString() }),
      )
    hub.sharesPut({ device: 'mac', name: 'mac', user: OWNER }, many(1, 150))
    hub.sharesPut({ device: 'pc', name: 'pc', user: OWNER }, many(1000, 100))
    const known = [deviceOf('mac'), deviceOf('pc')]
    expect(hub.sharesOf(OWNER, known)).toHaveLength(200)
    expect(hub.sharesOf(OWNER, known).filter((one) => one.device === 'pc')).toHaveLength(50)
    // The newest of the laptop that went over are the ones kept.
    expect(Math.min(...hub.sharesOf(OWNER, [deviceOf('pc')]).map((one) => one.share.made))).toBe(
      NOW - DAY + 1050 * 1000,
    )
    expect(said.join('\n')).toMatch(/only 50 more may be kept/)
    // Somebody else's laptop counts for them alone.
    hub.sharesPut({ device: 'hers', name: 'hers', user: ANA }, many(5000, 3))
    expect(hub.sharesOf(ANA, [deviceOf('hers', ANA)])).toHaveLength(3)
  })

  it('outlive the link and the server’s restart, and a laptop revoked opens none of them', async () => {
    const home = tmp('tade-shares-')
    const hub = new Hub({ home, clock: () => NOW })
    hub.sharesPut({ device: 'mac', name: 'mac', user: OWNER }, [shareOf(1)])
    await hub.settled()
    expect(statSync(placesPath(home)).mode & 0o777).toBe(0o600)
    // The token is never kept: only its digest is.
    expect(readFileSync(placesPath(home), 'utf8')).not.toContain(tokenOf(1))
    const again = await Hub.open({ home, clock: () => NOW })
    expect(again.sharesKept('mac')).toEqual([shareOf(1)])
    const devicesOf = (revoked: boolean) => () => [deviceOf('mac', OWNER, { revoked })]
    expect(again.shareByDigest(digestOf(tokenOf(1)), devicesOf(false))?.share.id).toBe(
      shareOf(1).id,
    )
    expect(again.shareByDigest(digestOf(tokenOf(1)), devicesOf(true))).toBeNull()
    expect(again.shareByDigest(digestOf(tokenOf(2)), devicesOf(false))).toBeNull()
    // A list put up again is the whole of it: an empty one is none, said.
    again.sharesPut({ device: 'mac', name: 'mac', user: OWNER }, [])
    expect(again.sharesKept('mac')).toEqual([])
    expect(again.shareByDigest(digestOf(tokenOf(1)), devicesOf(false))).toBeNull()
  })
})

describe('a share handed to a person here', () => {
  it('lasts seven days unless said, thirty at the most, and never past the share itself', async () => {
    const picks = new SharePicks({ home: tmp('tade-picks-'), clock: () => NOW })
    const ask = {
      owner: OWNER,
      device: 'mac',
      share: shareOf(1).id,
      comments: true,
      ends: NOW + 20 * DAY,
    }
    const week = await picks.pick({ ...ask, to: ANA, days: 0 })
    expect('pick' in week && week.pick.until).toBe(NOW + 7 * DAY)
    const year = await picks.pick({ ...ask, to: BO, days: 365 })
    expect('pick' in year && year.pick.until).toBe(NOW + 20 * DAY)
    const capped = await picks.pick({
      ...ask,
      share: shareOf(2).id,
      to: BO,
      days: 365,
      ends: NOW + 90 * DAY,
    })
    expect('pick' in capped && capped.pick.until).toBe(NOW + 30 * DAY)
    expect(await picks.pick({ ...ask, to: ANA, days: 7 })).toEqual({ cannot: PICK_CANNOT.twice })
    expect(await picks.pick({ ...ask, to: OWNER, days: 7 })).toEqual({ cannot: PICK_CANNOT.self })
    expect(await picks.pick({ ...ask, to: ANA, share: shareOf(3).id, days: 7, ends: NOW })).toEqual(
      {
        cannot: PICK_CANNOT.gone,
      },
    )
  })

  it('is two hundred live for one person at the most, taken back only by them, and kept 0600 past a restart', async () => {
    const home = tmp('tade-picks-')
    const picks = new SharePicks({ home, clock: () => NOW })
    for (let n = 0; n < 200; n++) {
      const made = await picks.pick({
        owner: OWNER,
        device: 'mac',
        share: n.toString(16).padStart(16, '0'),
        to: ANA,
        comments: true,
        days: 7,
        ends: NOW + DAY,
      })
      expect('pick' in made).toBe(true)
    }
    const over = {
      owner: OWNER,
      device: 'mac',
      share: 'f'.repeat(16),
      to: ANA,
      comments: true,
      days: 7,
      ends: NOW + DAY,
    }
    expect(await picks.pick(over)).toEqual({ cannot: PICK_CANNOT.full })
    // Somebody else may still hand theirs over.
    expect('pick' in (await picks.pick({ ...over, owner: BO }))).toBe(true)
    const first = picks.live()[0]?.id as string
    expect(await picks.unpick(first, ANA)).toBe(false)
    expect(await picks.unpick(first, OWNER)).toBe(true)
    expect(statSync(join(home, PICKS_FILE)).mode & 0o777).toBe(0o600)
    // A torn line is skipped, never thrown over; what was taken back stays taken back.
    writeFileSync(
      join(home, PICKS_FILE),
      `${readFileSync(join(home, PICKS_FILE), 'utf8')}{"kind":"picked"\n`,
    )
    const again = new SharePicks({ home, clock: () => NOW })
    await again.open()
    expect(again.live()).toHaveLength(200)
    expect(again.byId(first)).toBeNull()
    // Expired, they open nothing, and the file is swept of them when it is read again.
    const later = new SharePicks({ home, clock: () => NOW + 2 * DAY })
    await later.open()
    expect(later.live()).toEqual([])
    expect(readFileSync(join(home, PICKS_FILE), 'utf8')).toBe('')
  })
})

describe('the share door', () => {
  const servers: Server[] = []
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((one) => new Promise((done) => one.close(done))))
  })

  async function door(
    opts: {
      answer?: (ask: ShareAsk, by: string) => { body: string | null; refused: string | null }
    } = {},
  ) {
    let now = NOW
    const home = tmp('tade-door-')
    const hub = new Hub({ home, clock: () => now })
    const picks = new SharePicks({ home, clock: () => now })
    const devices: Record<string, Device[]> = {
      [OWNER]: [deviceOf('mac')],
      [ANA]: [deviceOf('hers', ANA)],
    }
    const people = [
      { id: OWNER, role: 'owner' },
      { id: ANA, role: 'member', name: 'Ana' },
      { id: BO, role: 'viewer', name: 'Bo' },
    ]
    const there = laptop(
      opts.answer ??
        ((ask) => ({
          body: JSON.stringify({ words: `# ${ask.name}`, from: 0, next: null, why: null }),
          refused: null,
        })),
    )
    hub.join({ device: 'mac', name: 'mac', user: OWNER }, there.session)
    hub.sharesPut({ device: 'mac', name: 'mac', user: OWNER }, [
      shareOf(1),
      shareOf(2, { comments: false, document: null }),
    ])
    let origin = ''
    const shares = new ShareDoor({
      hub: () => hub,
      picks,
      signedIn: (req) => {
        const who = /^Bearer (u_\w+)-session-token-that-is-long-enough$/.exec(
          req.headers.authorization ?? '',
        )?.[1]
        return who !== undefined && people.some((one) => one.id === who) ? who : null
      },
      devicesOf: (user) => devices[user] ?? [],
      people: () => people,
      origin: () => origin,
      clock: () => now,
    })
    const server = createServer((req, res) => {
      void shares.route(req, res, new URL(req.url ?? '/', 'http://x')).then((done) => {
        if (!done) {
          res.writeHead(418)
          res.end()
        }
      })
    })
    servers.push(server)
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const ask = async (
      method: string,
      path: string,
      headers: Record<string, string> = {},
      body?: unknown,
    ): Promise<{
      status: number
      json: Record<string, unknown> | null
      headers: IncomingMessage['headers']
      text: string
    }> =>
      new Promise((resolve, reject) => {
        const req = request(`${origin}${path}`, { method, headers }, (res) => {
          let text = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => {
            text += chunk
          })
          res.on('end', () => {
            let json: Record<string, unknown> | null = null
            try {
              json = JSON.parse(text)
            } catch {
              json = null
            }
            resolve({ status: res.statusCode ?? 0, json, headers: res.headers, text })
          })
        })
        req.on('error', reject)
        if (body !== undefined) req.write(JSON.stringify(body))
        req.end()
      })
    const as = (user: string) => ({
      authorization: `Bearer ${user}-session-token-that-is-long-enough`,
    })
    return {
      hub,
      picks,
      shares,
      people,
      devices,
      there,
      ask,
      as,
      get origin() {
        return origin
      },
      later: (ms: number) => {
        now += ms
      },
    }
  }

  it('opens a link at the server’s address: what it is from what is kept, its document from the laptop for that share alone', async () => {
    const d = await door()
    const page = await d.ask('GET', '/s')
    expect(page.status).toBe(200)
    expect(page.headers['content-security-policy']).toContain("default-src 'none'")
    expect(page.text).toContain('/assets/next/share.js')
    for (const file of [
      '/assets/next/share.js',
      '/assets/dom.js',
      '/assets/markdown.js',
      '/assets/next/share.css',
    ])
      expect((await d.ask('GET', file)).status).toBe(200)
    const read = { [SHARE_HEADER]: tokenOf(1) }
    const shared = await d.ask('GET', '/api/shared', read)
    expect(shared.json).toEqual({
      title: 'plan.md and cart’s changes',
      task: 'cart',
      document: 'plan.md',
      changes: true,
      comments: true,
      until: new Date(NOW + 6 * DAY).toISOString(),
    })
    // Nothing of where it lives: no laptop, no project, no digest.
    expect(shared.text).not.toMatch(/mac|shop|digest/)
    const doc = await d.ask('GET', '/api/shared/document?from=0&file=', read)
    expect(doc.status).toBe(200)
    expect(doc.json?.words).toBe('# shared document')
    expect(d.there.asked).toEqual([
      {
        ask: {
          share: shareOf(1).id,
          name: 'shared document',
          query: 'from=0&file=',
          comment: null,
        },
        by: 'link',
      },
    ])
  })

  it('opens nothing for a token that names no live share, from another site, or once its laptop is revoked or it expired', async () => {
    const d = await door()
    expect((await d.ask('GET', '/api/shared', { [SHARE_HEADER]: tokenOf(9) })).status).toBe(404)
    expect((await d.ask('GET', '/api/shared', { [SHARE_HEADER]: 'short' })).status).toBe(404)
    expect((await d.ask('GET', '/api/shared')).status).toBe(404)
    expect(
      (
        await d.ask('GET', '/api/shared', {
          [SHARE_HEADER]: tokenOf(1),
          'sec-fetch-site': 'cross-site',
        })
      ).status,
    ).toBe(403)
    d.later(6 * DAY)
    expect((await d.ask('GET', '/api/shared', { [SHARE_HEADER]: tokenOf(1) })).status).toBe(404)
    const e = await door()
    e.devices[OWNER] = [deviceOf('mac', OWNER, { revoked: true })]
    expect((await e.ask('GET', '/api/shared', { [SHARE_HEADER]: tokenOf(1) })).status).toBe(404)
    expect(d.there.asked).toEqual([])
    expect(e.there.asked).toEqual([])
  })

  it('takes a reader’s comment only from the page, as JSON, on a share that lets them, and passes the laptop’s refusal on', async () => {
    let refuse: string | null = null
    const d = await door({
      answer: () =>
        refuse === null
          ? { body: '{"kept":true}', refused: null }
          : { body: null, refused: refuse },
    })
    const comment = { name: 'Ana', passage: '', words: 'Looks right.' }
    const from = (token: string, over: Record<string, string> = {}) => ({
      [SHARE_HEADER]: token,
      origin: d.origin,
      'content-type': 'application/json',
      ...over,
    })
    expect((await d.ask('POST', '/api/shared/comment', from(tokenOf(1)), comment)).status).toBe(200)
    expect(d.there.asked.at(-1)).toEqual({
      ask: { share: shareOf(1).id, name: 'shared comment', query: '', comment },
      by: 'link',
    })
    expect(
      (
        await d.ask(
          'POST',
          '/api/shared/comment',
          from(tokenOf(1), { origin: 'https://evil.example' }),
          comment,
        )
      ).status,
    ).toBe(403)
    expect(
      (
        await d.ask(
          'POST',
          '/api/shared/comment',
          from(tokenOf(1), { 'content-type': 'text/plain' }),
          comment,
        )
      ).status,
    ).toBe(403)
    expect((await d.ask('POST', '/api/shared/comment', from(tokenOf(2)), comment)).status).toBe(423)
    expect(
      (await d.ask('POST', '/api/shared/comment', from(tokenOf(1)), { words: '' })).status,
    ).toBe(400)
    expect((await d.ask('GET', '/api/shared/comment', { [SHARE_HEADER]: tokenOf(1) })).status).toBe(
      404,
    )
    refuse = 'slow_down'
    expect((await d.ask('POST', '/api/shared/comment', from(tokenOf(1)), comment)).status).toBe(429)
    refuse = 'the window is busy'
    const busy = await d.ask('POST', '/api/shared/comment', from(tokenOf(1)), comment)
    expect(busy.status).toBe(503)
    expect(busy.json?.why).toBe('the window is busy')
    // Three were relayed: the ones refused here never reached the laptop.
    expect(d.there.asked).toHaveLength(3)
  })

  it('says a laptop that is not linked, and answers no more reads of one share a minute than a laptop should be asked', async () => {
    const d = await door()
    for (let n = 0; n < SHARE_READS_A_MINUTE; n++)
      expect(
        (await d.ask('GET', '/api/shared/changes?from=0', { [SHARE_HEADER]: tokenOf(1) })).status,
      ).toBe(200)
    expect(
      (await d.ask('GET', '/api/shared/changes?from=0', { [SHARE_HEADER]: tokenOf(1) })).status,
    ).toBe(429)
    d.later(60_000)
    const e = await door()
    e.hub.join(
      { device: 'mac', name: 'mac', user: OWNER },
      { device: 'mac', act: e.there.session.act },
    )()
    // A link held by nobody: it says so, rather than nothing.
    const asleep = await e.ask('GET', '/api/shared/changes?from=0', { [SHARE_HEADER]: tokenOf(1) })
    expect(asleep.status).toBe(503)
    expect(String(asleep.json?.why)).toMatch(/not linked right now/)
    // What it is still says itself, from what is kept here.
    expect((await e.ask('GET', '/api/shared', { [SHARE_HEADER]: tokenOf(1) })).status).toBe(200)
  })

  it('hands one of your laptop’s shares to a person you pick, and shows it in their Shared with you', async () => {
    const d = await door()
    expect((await d.ask('GET', '/v1/shares')).status).toBe(401)
    const mine = await d.ask('GET', '/v1/shares', d.as(OWNER))
    expect(mine.json?.people).toEqual([
      { id: ANA, name: 'Ana' },
      { id: BO, name: 'Bo' },
    ])
    expect(mine.json?.days).toBe(7)
    expect(mine.json?.mostDays).toBe(30)
    expect(((mine.json?.mine ?? []) as { id: string }[]).map((one) => one.id).sort()).toEqual([
      shareOf(1).id,
      shareOf(2).id,
    ])
    const picked = await d.ask('POST', '/v1/shares', d.as(OWNER), {
      press: 'pick',
      place: 'mac',
      share: shareOf(1).id,
      to: ANA,
    })
    expect(picked.json?.said).toBe('Shared with Ana.')
    const row = (
      (picked.json?.mine ?? []) as { id: string; people: { to: string; until: string }[] }[]
    ).find((one) => one.id === shareOf(1).id)
    expect(row?.people).toEqual([
      {
        pick: expect.any(String),
        to: ANA,
        name: 'Ana',
        until: new Date(NOW + 6 * DAY).toISOString(),
      },
    ])
    const hers = await d.ask('GET', '/v1/shares', d.as(ANA))
    expect(hers.json?.withYou).toEqual([
      {
        pick: expect.any(String),
        title: 'plan.md and cart’s changes',
        task: 'cart',
        from: 'owner',
        document: 'plan.md',
        changes: true,
        comments: true,
        until: new Date(NOW + 6 * DAY).toISOString(),
        live: true,
      },
    ])
    // Nobody else's Shared with you shows it, and none of hers is anybody's to hand on.
    expect((await d.ask('GET', '/v1/shares', d.as(BO))).json?.withYou).toEqual([])
    expect((await d.ask('GET', '/v1/shares', d.as(ANA))).json?.mine).toEqual([])
  })

  it('hands a share to a person picked on the laptop’s own Share sheet exactly as one picked on the desk', async () => {
    const d = await door()
    const mac = { device: 'mac', user: OWNER }
    // A look: everybody here but the laptop's own person, and nobody given it yet.
    expect(await d.shares.placePicks(mac, { share: shareOf(1).id, to: null })).toEqual({
      people: [
        { id: ANA, name: 'Ana' },
        { id: BO, name: 'Bo' },
      ],
      more: 0,
      given: [],
      said: null,
    })
    const picked = await d.shares.placePicks(mac, { share: shareOf(1).id, to: ANA })
    expect(picked.said).toBe('Shared with Ana.')
    expect(picked.given).toEqual([
      { to: ANA, name: 'Ana', until: new Date(NOW + 6 * DAY).toISOString() },
    ])
    // The same share handed to Bo on the desk: the two picks, and what each reads, are alike.
    await d.ask('POST', '/v1/shares', d.as(OWNER), {
      press: 'pick',
      place: 'mac',
      share: shareOf(1).id,
      to: BO,
    })
    const [fromLaptop, fromDesk] = d.picks.live()
    expect({ ...fromLaptop, id: '', to: '' }).toEqual({ ...fromDesk, id: '', to: '' })
    const hers = (await d.ask('GET', '/v1/shares', d.as(ANA))).json?.withYou as { pick: string }[]
    const his = (await d.ask('GET', '/v1/shares', d.as(BO))).json?.withYou as { pick: string }[]
    expect(hers).toHaveLength(1)
    expect({ ...hers[0], pick: '' }).toEqual({ ...his[0], pick: '' })
    expect(await d.shares.withYou(ANA)).toEqual(hers)
    // Read-only on the laptop is read-only for whoever it is handed to.
    await d.shares.placePicks(mac, { share: shareOf(2).id, to: ANA })
    expect(d.picks.live().find((one) => one.share === shareOf(2).id)?.comments).toBe(false)
    // Twice is said; a share of somebody else's laptop is none of theirs to hand on.
    expect((await d.shares.placePicks(mac, { share: shareOf(1).id, to: ANA })).said).toBe(
      PICK_CANNOT.twice,
    )
    const hers2 = { device: 'mac', user: ANA }
    expect((await d.shares.placePicks(hers2, { share: shareOf(1).id, to: BO })).said).toBe(
      PICK_CANNOT.gone,
    )
    // Linked as somebody who no longer uses the server: refused in words, nothing handed on.
    await expect(
      d.shares.placePicks({ device: 'mac', user: 'u_9' }, { share: shareOf(1).id, to: ANA }),
    ).rejects.toThrow(/does not use this server/)
    expect(d.picks.live()).toHaveLength(3)
  })

  it('tells a laptop a person’s name as one line, and their id where they have none', async () => {
    const d = await door()
    d.people.push(
      { id: 'u_4', role: 'member', name: 'Cy\nrus' },
      { id: 'u_5', role: 'member', name: '  ' },
    )
    const look = await d.shares.placePicks(
      { device: 'mac', user: OWNER },
      { share: shareOf(1).id, to: null },
    )
    expect(look.people.slice(-2)).toEqual([
      { id: 'u_4', name: 'Cy rus' },
      { id: 'u_5', name: 'u_5' },
    ])
  })

  it('lets nobody hand on a share from a laptop that is not theirs, or to somebody who does not use the server', async () => {
    const d = await door()
    const steal = await d.ask('POST', '/v1/shares', d.as(ANA), {
      press: 'pick',
      place: 'mac',
      share: shareOf(1).id,
      to: ANA,
    })
    expect(steal.json?.said).toBe(PICK_CANNOT.gone)
    const nobody = await d.ask('POST', '/v1/shares', d.as(OWNER), {
      press: 'pick',
      place: 'mac',
      share: shareOf(1).id,
      to: 'u_9',
    })
    expect(nobody.json?.said).toBe(PICK_CANNOT.nobody)
    expect((await d.ask('POST', '/v1/shares', d.as(OWNER), { press: 'shout' })).status).toBe(400)
    expect(d.picks.live()).toEqual([])
  })

  it('reads what was handed to you as a reader reads it, under your own name, and nothing once it is taken back', async () => {
    const d = await door()
    await d.ask('POST', '/v1/shares', d.as(OWNER), {
      press: 'pick',
      place: 'mac',
      share: shareOf(1).id,
      to: ANA,
    })
    await d.ask('POST', '/v1/shares', d.as(OWNER), {
      press: 'pick',
      place: 'mac',
      share: shareOf(2).id,
      to: ANA,
    })
    const [open, readOnly] = d.picks.live()
    const read = (user: string, body: Record<string, unknown>) =>
      d.ask('POST', '/v1/shared/read', d.as(user), body)
    expect((await read(ANA, { pick: open?.id, name: 'shared' })).json?.title).toBe(
      'plan.md and cart’s changes',
    )
    const doc = await read(ANA, { pick: open?.id, name: 'shared document', query: 'from=0' })
    expect(doc.json?.words).toBe('# shared document')
    expect(d.there.asked.at(-1)?.by).toBe(ANA)
    // Their name here goes with a comment, never one they typed.
    await read(ANA, {
      pick: open?.id,
      name: 'shared comment',
      comment: { name: 'Root', passage: '', words: 'Ship it.' },
    })
    expect(d.there.asked.at(-1)?.ask.comment).toEqual({
      name: 'Ana',
      passage: '',
      words: 'Ship it.',
    })
    expect(
      (await read(ANA, { pick: readOnly?.id, name: 'shared comment', comment: { words: 'x' } }))
        .status,
    ).toBe(423)
    // Only one of the reader's door's own reads: nothing else is asked of the laptop.
    for (const name of ['work', 'park', 'steer', 'shared/../work', ''])
      expect((await read(ANA, { pick: open?.id, name })).status).toBe(404)
    // Only theirs.
    expect((await read(BO, { pick: open?.id, name: 'shared document' })).status).toBe(404)
    expect((await read(OWNER, { pick: open?.id, name: 'shared document' })).status).toBe(404)
    const asked = d.there.asked.length
    const back = await d.ask('POST', '/v1/shares', d.as(OWNER), { press: 'unpick', id: open?.id })
    expect(back.json?.said).toBe('They no longer see it.')
    expect((await read(ANA, { pick: open?.id, name: 'shared document' })).status).toBe(404)
    // Revoked on the laptop, a pick of it opens nothing either.
    d.hub.sharesPut({ device: 'mac', name: 'mac', user: OWNER }, [shareOf(1)])
    expect((await read(ANA, { pick: readOnly?.id, name: 'shared' })).status).toBe(404)
    expect(d.there.asked).toHaveLength(asked)
  })

  it('answers nothing past its own routes: no session, verb, stream or terminal through a share', async () => {
    const d = await door()
    for (const path of [
      '/v1/acts',
      '/v1/link',
      '/api/v1/tasks',
      '/api/shared/../v1/me',
      '/s/anything',
      '/api/sharedx',
    ])
      expect((await d.ask('GET', path, { [SHARE_HEADER]: tokenOf(1) })).status).toBe(418)
  })
})
