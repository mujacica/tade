import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import {
  SHARE_COMMENT_MOST,
  SHARE_DAYS,
  SHARE_DAYS_MOST,
  SHARE_NAME_MOST,
  SHARES_MOST,
  shareTitle,
} from '@tade/core/pure'
import {
  type PickAsk,
  PLACE_PEOPLE_MOST,
  type PlacePeople,
  SHARE_BY_LINK,
  SHARE_REFUSED,
  type ShareReadName,
} from '@tade/protocol/place'
import { bodyOf, type Device, send } from '@tade/protocol/serve'
import { CSP } from '@tade/web/headers'
import type { Hub, ShareThere } from './hub.ts'
import { PICK_CANNOT, type SharePick, type SharePicks } from './share-picks.ts'

// Shares on a Tade Server (roam P6's server half): **people on the server, and
// links for anyone**, for what a linked laptop shares (`hub.ts`'s `sharesPut`).
//
// - **Shared with you** (`GET /v1/shares`'s `withYou`): what somebody using
//   this server handed you by picking you (`share-picks.ts`), read through
//   your own signed-in desk (`POST /v1/shared/read`).
// - **Your shares**: your own laptops' live shares, each with whom it is
//   handed to, and a press to hand one to somebody else or take it back
//   (`POST /v1/shares`). Nobody may pick from anybody's laptop but their own.
//   The laptop's own Share sheet picks too, over `tade/1` (`placePicks`):
//   the same people and the same pick, as that laptop's person.
// - **The reader's door** (`/s#<token>`, `/api/shared…`): a link a linked
//   laptop handed out opens here, at the server's address, so it opens from
//   anywhere while the laptop is linked. The page is the away view's own
//   (`next/share.html`), served as it is; the token is in the fragment and
//   comes in `x-tade-share` alone, looked up by its digest at **every**
//   request, so an expired or revoked share is closed at the reader's next.
//
// **It opens one thing and nothing else.** No route here takes anything that
// names what to read: the share and its laptop are the token's or the pick's,
// the read is one of `SHARE_READS`, and the laptop answers it by its own
// reader's door for that share alone, checking it is still live there. **No
// reader carries an agent's power**: nothing here reaches a verb, a model, a
// terminal or a session — a link reader is nobody, and a person reading a
// pick reads as a reader does, whatever their role. A comment waits in the
// laptop's Inbox and reaches an agent only when its person sends it.

/** Where a link opens: the reader's page, with the token after the `#`. */
export const SHARE_PAGE = '/s'

/** The header the reader's page hands its token over in: one a form cannot set. */
export const SHARE_HEADER = 'x-tade-share'

/** The reader's routes, by path: what each asks of the laptop, or `shared` for what is kept here. */
const READER_ROUTES: Readonly<Record<string, ShareReadName | 'shared'>> = {
  '/api/shared': 'shared',
  '/api/shared/document': 'shared document',
  '/api/shared/changes': 'shared changes',
  '/api/shared/diff': 'shared diff',
  '/api/shared/comment': 'shared comment',
}

/**
 * The reader's page and every file it loads, by path, from the away view's own
 * assets: by name from this table alone, never a path a browser chose.
 */
const PAGE_FILES: Readonly<Record<string, { file: string; type: string }>> = {
  '/assets/next/share.js': { file: 'next/share.js', type: 'text/javascript; charset=utf-8' },
  '/assets/next/share.css': { file: 'next/share.css', type: 'text/css; charset=utf-8' },
  '/assets/next/doc-page.js': { file: 'next/doc-page.js', type: 'text/javascript; charset=utf-8' },
  '/assets/next/doc-page.css': { file: 'next/doc-page.css', type: 'text/css; charset=utf-8' },
  '/assets/next/desk.css': { file: 'next/desk.css', type: 'text/css; charset=utf-8' },
  '/assets/dom.js': { file: 'dom.js', type: 'text/javascript; charset=utf-8' },
  '/assets/markdown.js': { file: 'markdown.js', type: 'text/javascript; charset=utf-8' },
  '/assets/icon-192.png': { file: 'icon-192.png', type: 'image/png' },
  '/assets/next/fonts/schibsted-grotesk-latin-wght-normal.woff2': {
    file: 'next/fonts/schibsted-grotesk-latin-wght-normal.woff2',
    type: 'font/woff2',
  },
  '/assets/next/fonts/schibsted-grotesk-latin-ext-wght-normal.woff2': {
    file: 'next/fonts/schibsted-grotesk-latin-ext-wght-normal.woff2',
    type: 'font/woff2',
  },
  '/assets/next/fonts/ibm-plex-mono-latin-400-normal.woff2': {
    file: 'next/fonts/ibm-plex-mono-latin-400-normal.woff2',
    type: 'font/woff2',
  },
}

/** The reader's page's own rules: the away view's, which serves the same page. */
const PAGE_POLICY = CSP

/** How many reads one share is answered a minute, links and people together: a laptop is not a CDN. */
export const SHARE_READS_A_MINUTE = 120

const require = createRequire(import.meta.url)
const awayAssets = () => join(dirname(require.resolve('@tade/web')), 'assets')

/** What the share routes need of the server. */
export interface SharesRouteContext {
  hub: () => Hub | null
  picks: SharePicks
  /** The user a desk request's bearer session is, using the server now; null for none. */
  signedIn: (req: IncomingMessage) => string | null
  /** Every device the link server holds of one person now, revoked ones included. */
  devicesOf: (user: string) => readonly Device[]
  /** The people using the server now: who a share may be handed to, and what each is called. */
  people: () => readonly { id: string; role: string; name?: string | undefined }[]
  /** This server's address now: a comment's `Origin` must be exactly it. */
  origin: () => string
  clock?: () => number
}

/** One of your laptops' shares, as Your shares lists it. */
export interface MyShare {
  /** The laptop, as the link server names its device, and what it calls itself. */
  place: string
  placeName: string
  /** Whether the laptop is linked now, so the share can be read. */
  live: boolean
  id: string
  title: string
  task: string
  document: string | null
  changes: boolean
  comments: boolean
  until: string
  /** Whom it is handed to, by pick. */
  people: { pick: string; to: string; name: string; until: string }[]
}

/** One share handed to you, as Shared with you lists it. Never where it lives. */
export interface SharedWithYou {
  pick: string
  title: string
  /** The task's own name, without its project. */
  task: string
  /** Who handed it to you. */
  from: string
  document: string | null
  changes: boolean
  comments: boolean
  until: string
  /** Whether the laptop it lives on is linked now. */
  live: boolean
}

/** What `GET /v1/shares` answers, and every press. */
export interface SharesHere {
  /** What a new pick lasts unless said, and at the most, and how many live picks one person may have. */
  days: number
  mostDays: number
  most: number
  withYou: SharedWithYou[]
  mine: MyShare[]
  /** Who a share may be handed to: everybody using the server now but you. */
  people: { id: string; name: string }[]
  /** What the press came to, in Tade's words, or null. */
  said: string | null
}

/** A person as a share's page names them: their name, `owner`, or their id. */
function calledOf(
  person: { id: string; role: string; name?: string | undefined } | undefined,
  id: string,
) {
  return person?.name ?? (person?.role === 'owner' ? 'owner' : id)
}

export class ShareDoor {
  private readonly ctx: SharesRouteContext
  private readonly clock: () => number
  /** Reads each share was answered in its current minute, by its laptop and id. */
  private readonly reads = new Map<string, { minute: number; count: number }>()

  constructor(ctx: SharesRouteContext) {
    this.ctx = ctx
    this.clock = ctx.clock ?? Date.now
  }

  /** The share routes: true where one answered. */
  async route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const path = url.pathname
    const method = req.method ?? 'GET'
    if (method === 'GET' && path === SHARE_PAGE) return this.page(res)
    if (method === 'GET' && Object.hasOwn(PAGE_FILES, path)) return this.file(res, path)
    if (Object.hasOwn(READER_ROUTES, path)) return this.reader(req, res, url)
    if (path === '/v1/shares' && (method === 'GET' || method === 'POST'))
      return this.shares(req, res, method === 'POST')
    if (path === '/v1/shared/read' && method === 'POST') return this.pickRead(req, res)
    return false
  }

  // ── The reader's door: a link, opened at the server's address ──

  private async page(res: ServerResponse): Promise<true> {
    const html = await readFile(join(awayAssets(), 'next', 'share.html'), 'utf8')
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': PAGE_POLICY,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    })
    res.end(html)
    return true
  }

  private async file(res: ServerResponse, path: string): Promise<true> {
    const one = PAGE_FILES[path] as { file: string; type: string }
    // Read before answering, so a file that is gone is the server's 500 rather than an empty 200.
    const bytes = await readFile(join(awayAssets(), one.file))
    res.writeHead(200, {
      'content-type': one.type,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    res.end(bytes)
    return true
  }

  private async reader(req: IncomingMessage, res: ServerResponse, url: URL): Promise<true> {
    const name = READER_ROUTES[url.pathname] as ShareReadName | 'shared'
    const mutates = name === 'shared comment'
    if ((req.method ?? 'GET') !== (mutates ? 'POST' : 'GET')) return refused(res, 'no_such')
    // What every fetch of the page is asked: sent from this page, never another site's.
    const site = header(req, 'sec-fetch-site')
    if (site !== null && site !== '' && site !== 'same-origin') return refused(res, 'bad_origin')
    if (mutates) {
      if (header(req, 'origin') !== this.ctx.origin()) return refused(res, 'bad_origin')
      if (!isJson(header(req, 'content-type'))) return refused(res, 'bad_origin')
    }
    const token = header(req, SHARE_HEADER)
    const there =
      token !== null && /^[A-Za-z0-9_-]{20,80}$/.test(token)
        ? (this.ctx.hub()?.shareByDigest(digestOf(token), this.ctx.devicesOf) ?? null)
        : null
    // A dead link and a made-up one look the same: the `404` of a path nobody built.
    if (there === null) return refused(res, 'no_such')
    if (name === 'shared') {
      send(res, 200, sharedOut(there.share, there.share.comments), NO_REFERRER)
      return true
    }
    if (mutates && !there.share.comments) return refused(res, 'locked')
    const comment = mutates ? commentOf(await bodyOf(req)) : null
    if (mutates && comment === null) return refused(res, 'malformed')
    return this.relay(res, there, name, url.search.slice(1), comment, SHARE_BY_LINK)
  }

  // ── Shared with you, and Your shares: the signed-in desk's ──

  private async shares(req: IncomingMessage, res: ServerResponse, press: boolean): Promise<true> {
    const user = this.ctx.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const picks = this.ctx.picks
    await picks.open()
    let said: string | null = null
    if (press) {
      const body = await bodyOf(req)
      if (
        body?.press === 'pick' &&
        typeof body.place === 'string' &&
        typeof body.share === 'string'
      ) {
        said = await this.pick(user, {
          place: body.place,
          share: body.share,
          to: typeof body.to === 'string' ? body.to : '',
          days: typeof body.days === 'number' ? body.days : SHARE_DAYS,
          comments: body.comments !== false,
        })
      } else if (body?.press === 'unpick' && typeof body.id === 'string') {
        said = (await picks.unpick(body.id, user)) ? 'They no longer see it.' : PICK_CANNOT.gone
      } else
        return deny(
          res,
          400,
          'a press is pick, with a place, a share and a person, or unpick with an id',
        )
    }
    send(res, 200, this.sharesHere(user, said) satisfies SharesHere)
    return true
  }

  /**
   * One of `user`'s own laptop's shares handed to a person using the server,
   * whether pressed on the desk or on that laptop's own Share sheet: what it
   * came to, in Tade's words.
   */
  private async pick(
    user: string,
    ask: { place: string; share: string; to: string; days: number; comments: boolean },
  ): Promise<string> {
    const there = this.ctx.hub()?.shareOf(ask.place, ask.share, this.ctx.devicesOf) ?? null
    const person = this.ctx.people().find((one) => one.id === ask.to)
    // Only from your own laptop: a share of anybody else's is no share of yours to hand on.
    if (there === null || there.user !== user) return PICK_CANNOT.gone
    if (person === undefined) return PICK_CANNOT.nobody
    const done = await this.ctx.picks.pick({
      owner: user,
      device: there.device,
      share: there.share.id,
      to: ask.to,
      // Never more than the share itself allows.
      comments: there.share.comments && ask.comments,
      days: ask.days,
      ends: there.share.ends,
    })
    return 'cannot' in done ? done.cannot : `Shared with ${calledOf(person, ask.to)}.`
  }

  /**
   * A linked laptop's own Share sheet (`tade/1`'s `pick`, answered `people`):
   * the people one of its shares may be handed to and whom it is handed to,
   * or one of them picked for it, as that laptop's person — the very pick
   * their desk makes, for `SHARE_DAYS` and as the share lets its readers
   * comment, so it shows in that person's Shared with you the same.
   */
  async placePicks(place: { device: string; user: string }, ask: PickAsk): Promise<PlacePeople> {
    // As the desk asks of a session: its person uses the server now, or nothing is theirs to hand on.
    if (!this.ctx.people().some((one) => one.id === place.user))
      throw new Error('the person this machine is linked as does not use this server now')
    await this.ctx.picks.open()
    const said =
      ask.to === null
        ? null
        : await this.pick(place.user, {
            place: place.device,
            share: ask.share,
            to: ask.to,
            days: SHARE_DAYS,
            comments: true,
          })
    const here = this.sharesHere(place.user, said)
    const share = here.mine.find((one) => one.place === place.device && one.id === ask.share)
    return {
      people: here.people.slice(0, PLACE_PEOPLE_MOST).map(personOut),
      more: Math.max(0, here.people.length - PLACE_PEOPLE_MOST),
      given: (share?.people ?? [])
        .slice(0, PLACE_PEOPLE_MOST)
        .map((one) => ({ to: one.to, name: nameOut(one.name, one.to), until: one.until })),
      said,
    }
  }

  /** What `user`'s Shared with you lists now: what the desk draws. */
  async withYou(user: string): Promise<SharedWithYou[]> {
    await this.ctx.picks.open()
    return this.sharesHere(user, null).withYou
  }

  private sharesHere(user: string, said: string | null): SharesHere {
    const hub = this.ctx.hub()
    const people = this.ctx.people()
    const live = this.ctx.picks.live()
    const mine = (hub?.sharesOf(user, this.ctx.devicesOf(user)) ?? []).map((there) => ({
      ...myShare(there),
      people: live
        .filter((pick) => pick.device === there.device && pick.share === there.share.id)
        .map((pick) => ({
          pick: pick.id,
          to: pick.to,
          name: calledOf(
            people.find((one) => one.id === pick.to),
            pick.to,
          ),
          until: new Date(Math.min(pick.until, there.share.ends)).toISOString(),
        })),
    }))
    const withYou: SharedWithYou[] = []
    for (const pick of live) {
      const there = this.openTo(pick, user)
      if (there === null) continue
      withYou.push({
        pick: pick.id,
        title: titleOf(there.share),
        task: there.share.task.slice(there.share.task.indexOf('/') + 1),
        from: calledOf(
          people.find((one) => one.id === pick.owner),
          pick.owner,
        ),
        document: there.share.document,
        changes: there.share.changes,
        comments: pick.comments && there.share.comments,
        until: new Date(Math.min(pick.until, there.share.ends)).toISOString(),
        live: there.live,
      })
    }
    return {
      days: SHARE_DAYS,
      mostDays: SHARE_DAYS_MOST,
      most: SHARES_MOST,
      withYou: withYou.sort((a, b) => b.until.localeCompare(a.until)),
      mine,
      people: people
        .filter((one) => one.id !== user)
        .map((one) => ({ id: one.id, name: calledOf(one, one.id) })),
      said,
    }
  }

  /**
   * The laptop's share a pick opens for `user`, or null: theirs, the pick
   * live, its owner still using the server and the share still live on a
   * laptop of the owner's that is linked here, never revoked.
   */
  private openTo(pick: SharePick, user: string): ShareThere | null {
    if (pick.to !== user || pick.until <= this.clock()) return null
    const people = this.ctx.people()
    if (!people.some((one) => one.id === pick.owner) || !people.some((one) => one.id === user))
      return null
    const there = this.ctx.hub()?.shareOf(pick.device, pick.share, this.ctx.devicesOf) ?? null
    return there !== null && there.user === pick.owner ? there : null
  }

  /** A person's read of what was handed to them: as a link's reader reads it, and nothing more. */
  private async pickRead(req: IncomingMessage, res: ServerResponse): Promise<true> {
    const user = this.ctx.signedIn(req)
    if (user === null) return deny(res, 401, 'not signed in')
    const body = await bodyOf(req)
    const pickId = typeof body?.pick === 'string' ? body.pick : ''
    const name = typeof body?.name === 'string' ? body.name : ''
    const query = typeof body?.query === 'string' ? body.query.slice(0, 600) : ''
    await this.ctx.picks.open()
    const pick = this.ctx.picks.byId(pickId)
    const there = pick === null ? null : this.openTo(pick, user)
    if (pick === null || there === null) return refused(res, 'no_such')
    const comments = pick.comments && there.share.comments
    if (name === 'shared') {
      send(res, 200, sharedOut(there.share, comments))
      return true
    }
    if (!Object.values(READER_ROUTES).includes(name as ShareReadName) || name === 'shared')
      return refused(res, 'no_such')
    let comment: { name: string; passage: string; words: string } | null = null
    if (name === 'shared comment') {
      if (!comments) return refused(res, 'locked')
      const given = commentOf(body?.comment)
      if (given === null) return refused(res, 'malformed')
      // Who said it is known here: their name on the server, never one they typed.
      const person = this.ctx.people().find((one) => one.id === user)
      comment = { ...given, name: calledOf(person, user).slice(0, SHARE_NAME_MOST) }
    }
    return this.relay(res, there, name as ShareReadName, query, comment, user)
  }

  /** One read relayed down to the laptop the share lives on, its answer passed on as it came. */
  private async relay(
    res: ServerResponse,
    there: ShareThere,
    name: ShareReadName,
    query: string,
    comment: { name: string; passage: string; words: string } | null,
    by: string,
  ): Promise<true> {
    const minute = Math.floor(this.clock() / 60_000)
    const key = `${there.device}/${there.share.id}`
    const count = this.reads.get(key)
    const now = count?.minute === minute ? count.count + 1 : 1
    this.reads.set(key, { minute, count: now })
    if (this.reads.size > 4 * SHARES_MOST)
      for (const [one, held] of this.reads) if (held.minute !== minute) this.reads.delete(one)
    if (now > SHARE_READS_A_MINUTE) return refused(res, 'slow_down')
    const hub = this.ctx.hub()
    if (hub === null) return refused(res, 'not_now', `${there.name} is not linked right now`)
    const readed = await hub.readShare(
      there,
      { name, query: query.slice(0, 600), comment: name === 'shared comment' ? comment : null },
      by,
    )
    if (readed.body !== null) {
      res.writeHead(200, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        ...NO_REFERRER,
      })
      res.end(readed.body)
      return true
    }
    const word = readed.refused ?? ''
    return (SHARE_REFUSED as readonly string[]).includes(word)
      ? refused(res, word as (typeof SHARE_REFUSED)[number])
      : refused(res, 'not_now', word || `${there.name} said nothing of it`)
  }
}

// A name is one line on a screen: no control character at all.
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is put out of it.
const CONTROLS = /[\0-\x1f\x7f]/g

/** A person's name as a laptop is told it: one line, as long as a reader's name may be, else their id. */
function nameOut(name: string, id: string): string {
  return name.replace(CONTROLS, ' ').trim().slice(0, SHARE_NAME_MOST) || id
}

function personOut(person: { id: string; name: string }): { id: string; name: string } {
  return { id: person.id, name: nameOut(person.name, person.id) }
}

/** What a share is called, as the window calls it (`shareTitle`). */
function titleOf(share: ShareThere['share']): string {
  return shareTitle({ ...share, project: share.task.slice(0, share.task.indexOf('/')) })
}

/** What a reader is told the share is: its title and what it opens, never where it lives. */
function sharedOut(share: ShareThere['share'], comments: boolean) {
  return {
    title: titleOf(share),
    task: share.task.slice(share.task.indexOf('/') + 1),
    document: share.document,
    changes: share.changes,
    comments,
    until: new Date(share.ends).toISOString(),
  }
}

function myShare(there: ShareThere): Omit<MyShare, 'people'> {
  return {
    place: there.device,
    placeName: there.name,
    live: there.live,
    id: there.share.id,
    title: titleOf(there.share),
    task: there.share.task,
    document: there.share.document,
    changes: there.share.changes,
    comments: there.share.comments,
    until: new Date(there.share.ends).toISOString(),
  }
}

// No control character but a tab and a line's end: none can be seen on a screen.
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused.
const seen = (text: string) => !/[\0-\x08\x0b-\x1f\x7f]/.test(text)
// A name is one line: no control character at all.
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused.
const oneLine = (text: string) => !/[\0-\x1f\x7f]/.test(text)

/** A reader's comment as the reader's door takes one, or null: the window's own bounds. */
function commentOf(given: unknown): { name: string; passage: string; words: string } | null {
  if (typeof given !== 'object' || given === null) return null
  const { name = '', passage = '', words } = given as Record<string, unknown>
  if (typeof name !== 'string' || typeof passage !== 'string' || typeof words !== 'string')
    return null
  const said = words.trim()
  if (
    name.length > SHARE_NAME_MOST ||
    !oneLine(name) ||
    passage.length > SHARE_COMMENT_MOST ||
    !seen(passage) ||
    said === '' ||
    said.length > SHARE_COMMENT_MOST ||
    !seen(said)
  )
    return null
  return { name, passage, words: said }
}

/** The digest a token is kept and looked up by: the window's own (`share-store.ts`). */
function digestOf(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

const NO_REFERRER = { 'referrer-policy': 'no-referrer' }

/** The reader's refusals, as the away view's door answers them, so its page says the same. */
const REFUSALS = {
  no_such: { status: 404, said: 'There is nothing here.' },
  bad_origin: { status: 403, said: 'That was not asked from the page.' },
  locked: { status: 423, said: 'This link is read-only.' },
  slow_down: { status: 429, said: 'Too many at once: try again in a minute.' },
  malformed: { status: 400, said: 'That could not be read.' },
  not_now: { status: 503, said: 'The machine this was shared from did not answer.' },
} as const

function refused(res: ServerResponse, error: keyof typeof REFUSALS, why?: string): true {
  const one = REFUSALS[error]
  send(
    res,
    one.status,
    { error, said: one.said, ...(why === undefined ? {} : { why: why.slice(0, 300) }) },
    {
      ...NO_REFERRER,
      ...(error === 'slow_down' ? { 'retry-after': '60' } : {}),
    },
  )
  return true
}

function deny(res: ServerResponse, status: number, why: string): true {
  send(res, status, { why })
  return true
}

function header(req: IncomingMessage, name: string): string | null {
  const value = req.headers[name]
  return typeof value === 'string' ? value : null
}

function isJson(value: string | null): boolean {
  return value?.split(';')[0]?.trim().toLowerCase() === 'application/json'
}
