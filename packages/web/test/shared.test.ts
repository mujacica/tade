import { readFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type GuestComment,
  houseLook,
  SHARE_COMMENTS_MOST,
  type Share,
  TADE_STYLE,
} from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import type { WebActing } from '../src/acting.ts'
import type { Device } from '../src/devices.ts'
import { type DocumentPiece, noDocuments, noFiles, type WebDocuments } from '../src/documents.ts'
import { type Asking, allowed, type Guarding } from '../src/guard.ts'
import { CSRF_HEADER, SHARE_HEADER } from '../src/request.ts'
import { routeFor } from '../src/routes.ts'
import { SHARES_FILE, ShareStore } from '../src/share-store.ts'
import {
  carryShared,
  SHARED,
  type SharesAnswer,
  shareBase,
  sharesAnswer,
  type WebSharing,
} from '../src/shared.ts'
import { NOTHING, type WebTrees } from '../src/trees.ts'
import {
  type Answer,
  actingStub,
  ask,
  BASE,
  closeAll,
  pair,
  type Running,
  said,
  start,
} from './harness.ts'

// A reader's door (`shared.ts`): one thing shared by a link, read and commented
// on by somebody who never paired, and nothing else — and the person's own
// presses that make, narrow and revoke it, and send a reader's comments on.

afterEach(closeAll)

const DAY = 24 * 60 * 60 * 1000
const TASK = 'app/fix-login'

/** The document, with a row whose words are the person's and never the reader's. */
const documents: WebDocuments = {
  list: async () => noDocuments(null),
  piece: async (wanted): Promise<DocumentPiece> => ({
    row: { asked: { words: 'private question' } } as unknown as DocumentPiece['row'],
    words: `# Plan for ${wanted.task}/${wanted.name}\n`,
    from: wanted.from,
    next: null,
    bytes: 20,
    file: 'f1',
    why: null,
  }),
  html: async () => ({ html: '', why: 'none' }),
  picture: async () => ({ type: '', data: '', why: 'none' }),
  tile: async () => ({ words: '', pictures: [], why: 'none' }),
  files: async () => noFiles('none'),
  file: async () => null,
  ranged: async () => null,
  captions: async () => null,
  versions: async () => ({ versions: [], now: false, refresh: true, why: null }),
}

const asked: string[] = []
const trees: WebTrees = {
  read: (async (kind: string, wanted: Record<string, unknown>) => {
    asked.push(`${kind} ${String(wanted.task)} ${String(wanted.path ?? '')}`)
    if (kind === 'changes') {
      return {
        tree: { project: 'app', task: TASK, shared: false, branch: 'secret', base: '', head: 'h' },
        files: [{ path: 'src/a.ts', was: '', what: 'changed', added: 2, removed: 1 }],
        all: 1,
        added: 2,
        removed: 1,
        from: 0,
        why: null,
      }
    }
    if (kind === 'diff') return { ...NOTHING.diff(null), words: '+new\n-old\n', mark: 'm' }
    return NOTHING[kind as 'folder'](null)
  }) as WebTrees['read'],
}

interface Setup {
  one: Running
  store: ShareStore
  sent: { share: Share; comments: readonly GuestComment[] }[]
  standing: { enabled: boolean; days: number; comments: boolean }
  clock: { now: number }
}

async function setup(acting?: WebActing, read: WebDocuments = documents): Promise<Setup> {
  const clock = { now: Date.parse('2026-12-24T10:00:00Z') }
  const standing = { enabled: true, days: 7, comments: true }
  const sent: Setup['sent'] = []
  let store = null as unknown as ShareStore
  const sharing = (home: string): WebSharing => {
    store = new ShareStore({ home, now: () => clock.now })
    return {
      store,
      standing: () => standing,
      shareable: async (what) => (what.task === TASK ? null : `${what.task} is not here`),
      send: async (share, comments) => {
        sent.push({ share, comments })
        return null
      },
    }
  }
  const home = join(
    process.env.TMPDIR ?? '/tmp',
    `tade-shared-${process.pid}-${Math.random().toString(36).slice(2)}`,
  )
  const { mkdir } = await import('node:fs/promises')
  await mkdir(home, { recursive: true })
  const one = await start(acting === undefined ? {} : { acting: true }, {
    home,
    documents: read,
    trees,
    owned: { sharing: sharing(home) },
    ...(acting === undefined ? {} : { acting }),
  })
  return { one, store, sent, standing, clock }
}

async function asOwner(one: Running, body: unknown): Promise<SharesAnswer> {
  const made = await pair(one)
  const answer = await ask(one, '/api/shares', {
    method: 'POST',
    headers: {
      origin: one.origin,
      cookie: made.cookie,
      'content-type': 'application/json',
      [CSRF_HEADER]: made.csrf,
    },
    body: JSON.stringify(body),
  })
  expect(answer.status, answer.text).toBe(200)
  return said(answer) as unknown as SharesAnswer
}

const MAKE = { press: 'make', project: 'app', task: TASK, document: 'plan.md', changes: true }

async function made(set: Setup, over: object = {}): Promise<{ token: string; id: string }> {
  const answer = await asOwner(set.one, { ...MAKE, ...over })
  expect(answer.cannot).toBeNull()
  const link = answer.made?.link ?? ''
  expect(link.startsWith('/s#')).toBe(true)
  return { token: link.slice('/s#'.length), id: answer.made?.id ?? '' }
}

function asReader(one: Running, path: string, token: string | null, over = {}): Promise<Answer> {
  return ask(one, path, { headers: token === null ? {} : { [SHARE_HEADER]: token }, ...over })
}

function comment(one: Running, token: string, body: unknown, headers = {}): Promise<Answer> {
  return ask(one, '/api/shared/comment', {
    method: 'POST',
    headers: {
      [SHARE_HEADER]: token,
      origin: one.origin,
      'content-type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  })
}

describe('making one', () => {
  it('is one press from the person’s own device, read and comment by default, for a week', async () => {
    const set = await setup()
    const answer = await asOwner(set.one, MAKE)
    expect(answer.made?.link).toMatch(/^\/s#[A-Za-z0-9_-]{32}$/)
    expect(answer.shares).toHaveLength(1)
    const row = answer.shares[0]
    expect(row?.comments).toBe(true)
    expect(Date.parse(row?.until ?? '') - Date.parse(row?.at ?? '')).toBe(7 * DAY)
    expect(row?.by).toMatch(/^device /)
    // The token is never kept: only its digest is in the file, which nobody else may read.
    const file = await readFile(join(set.one.home, SHARES_FILE), 'utf8')
    expect(file).not.toContain(answer.made?.link.slice(3) ?? 'x')
    expect((await stat(join(set.one.home, SHARES_FILE))).mode & 0o777).toBe(0o600)
  })

  it('is refused in words where shares are off, or for what is not this machine’s', async () => {
    const set = await setup()
    expect((await asOwner(set.one, { ...MAKE, task: 'app/other' })).cannot).toContain('not here')
    set.standing.enabled = false
    expect((await asOwner(set.one, MAKE)).cannot).toContain('turned off')
  })

  it('refuses a body that shares nothing, or a task of another project', async () => {
    const set = await setup()
    const one = await pair(set.one)
    for (const body of [
      { ...MAKE, document: null, changes: false },
      { ...MAKE, project: 'web' },
      { ...MAKE, document: '../x' },
    ]) {
      const answer = await ask(set.one, '/api/shares', {
        method: 'POST',
        headers: {
          origin: set.one.origin,
          cookie: one.cookie,
          'content-type': 'application/json',
          [CSRF_HEADER]: one.csrf,
        },
        body: JSON.stringify(body),
      })
      expect(answer.status, JSON.stringify(body)).toBe(400)
    }
  })

  it('puts the public name in front of a link, where there is one', () => {
    expect(shareBase({ publicName: null })).toBe('')
    expect(shareBase({ publicName: 'tade.example.com' })).toBe('https://tade.example.com')
  })
})

describe('handing one to somebody on a linked Tade Server', () => {
  async function people(server: string | null, refuses: string | null = null) {
    const home = join(
      process.env.TMPDIR ?? '/tmp',
      `tade-shared-people-${process.pid}-${Math.random().toString(36).slice(2)}`,
    )
    const { mkdir } = await import('node:fs/promises')
    await mkdir(home, { recursive: true })
    const store = new ShareStore({ home, now: () => Date.parse('2026-12-24T10:00:00Z') })
    const asked: { id: string; to: string | null }[] = []
    const sharing: WebSharing = {
      store,
      standing: () => ({ enabled: true, days: 7, comments: true }),
      shareable: async () => null,
      send: async () => null,
      picksAt: () => server,
      people: async (id, to) => {
        asked.push({ id, to })
        if (refuses !== null) throw new Error(refuses)
        return {
          people: [{ id: 'u_2', name: 'Ana' }],
          more: 0,
          given: to === null ? [] : [{ to, name: 'Ana', until: '2026-12-31T10:00:00.000Z' }],
          said: to === null ? null : 'Shared with Ana.',
        }
      },
    }
    const made = await sharesAnswer(
      { press: 'make', project: 'app', task: TASK, document: 'plan.md', changes: false },
      '',
      sharing,
      '',
    )
    return { sharing, asked, made, id: made.made?.id ?? '' }
  }

  it('says on every answer where its people may be picked, and asks them only on a press', async () => {
    const one = await people('ipax')
    expect(one.made.picks).toBe('ipax')
    expect(one.made.there).toBeNull()
    expect(one.asked).toEqual([])
    const look = await sharesAnswer({ press: 'people', id: one.id, to: null }, '', one.sharing, '')
    expect(look.there).toEqual({
      server: 'ipax',
      people: [{ id: 'u_2', name: 'Ana' }],
      more: 0,
      given: [],
      said: null,
    })
    const picked = await sharesAnswer(
      { press: 'people', id: one.id, to: 'u_2' },
      '',
      one.sharing,
      '',
    )
    expect(picked.there?.said).toBe('Shared with Ana.')
    expect(one.asked).toEqual([
      { id: one.id, to: null },
      { id: one.id, to: 'u_2' },
    ])
  })

  it('is links alone with no such server, and says why a press found nobody to ask', async () => {
    const none = await people(null)
    expect(none.made.picks).toBeNull()
    const answer = await sharesAnswer(
      { press: 'people', id: none.id, to: 'u_2' },
      '',
      none.sharing,
      '',
    )
    expect(answer.there).toBeNull()
    expect(answer.cannot).toContain('No Tade Server')
    expect(none.asked).toEqual([])
    // A share that is gone is said, and the server is never asked about it.
    const one = await people('ipax')
    const gone = await sharesAnswer(
      { press: 'people', id: '0'.repeat(16), to: null },
      '',
      one.sharing,
      '',
    )
    expect(gone.cannot).toContain('expired or was revoked')
    expect(one.asked).toEqual([])
    // What the server said back is said, in its words.
    const down = await people('ipax', 'ipax is not linked right now')
    const refused = await sharesAnswer(
      { press: 'people', id: down.id, to: null },
      '',
      down.sharing,
      '',
    )
    expect(refused.cannot).toBe('ipax did not answer: ipax is not linked right now')
  })

  it('takes a person on the server by their id alone', async () => {
    const set = await setup()
    const { id } = await made(set)
    const owner = await pair(set.one)
    for (const to of ['Ana', '../u_2', 'u_2; drop']) {
      const answer = await ask(set.one, '/api/shares', {
        method: 'POST',
        headers: {
          origin: set.one.origin,
          cookie: owner.cookie,
          'content-type': 'application/json',
          [CSRF_HEADER]: owner.csrf,
        },
        body: JSON.stringify({ press: 'people', id, to }),
      })
      expect(answer.status, to).toBe(400)
    }
    // Where this machine hands shares to nobody, a press says so rather than failing.
    expect((await asOwner(set.one, { press: 'people', id, to: 'u_2' })).cannot).toContain(
      'No Tade Server',
    )
  })
})

describe('a reader', () => {
  it('reads what was shared, and none of the person’s words or where it lives', async () => {
    const set = await setup()
    const { token } = await made(set)
    const share = await asReader(set.one, '/api/shared', token)
    expect(share.status).toBe(200)
    expect(said(share)).toMatchObject({
      title: 'plan.md and fix-login’s changes',
      task: 'fix-login',
      comments: true,
    })
    const doc = await asReader(set.one, '/api/shared/document', token)
    expect(said(doc).words).toBe(`# Plan for ${TASK}/plan.md\n`)
    expect(said(doc)).not.toHaveProperty('house')
    expect(doc.text).not.toContain('private question')
    const changes = await asReader(set.one, '/api/shared/changes', token)
    expect(said(changes).files).toHaveLength(1)
    expect(changes.text).not.toContain('secret')
    const diff = await asReader(set.one, '/api/shared/diff?path=src%2Fa.ts', token)
    expect(said(diff).words).toBe('+new\n-old\n')
  })

  it('draws a document in its project’s own style', async () => {
    const house = houseLook(TADE_STYLE)
    const branded = {
      ...documents,
      piece: async () => ({
        ...(await documents.piece({ task: TASK, name: 'a.md', from: 0, file: '' })),
        house,
      }),
    }
    const set = await setup(undefined, branded)
    const { token } = await made(set)
    expect(said(await asReader(set.one, '/api/shared/document', token)).house).toEqual(house)
  })

  it('opens one thing and nothing else', async () => {
    const set = await setup()
    const { token } = await made(set, { changes: false })
    // A path the task's change does not list, and a change that was not shared.
    const other = await setup()
    const both = await made(other)
    expect(
      (await asReader(other.one, '/api/shared/diff?path=etc%2Fpasswd', both.token)).status,
    ).toBe(404)
    expect((await asReader(set.one, '/api/shared/changes', token)).status).toBe(404)
    expect((await asReader(set.one, '/api/shared/diff?path=src%2Fa.ts', token)).status).toBe(404)
    // A query naming another task is no field of a reader's ask.
    expect(
      (await asReader(set.one, '/api/shared/document?task=app%2Fother&name=x.md', token)).status,
    ).toBe(400)
    // A token is no session: every device's route is still the door it always was.
    for (const path of [
      '/api/snapshot',
      '/api/documents',
      '/api/document/files?task=app%2Fx&name=plan.md',
    ]) {
      expect((await asReader(set.one, path, token)).status, path).toBe(401)
    }
    const act = await asReader(set.one, '/api/shares', token, {
      method: 'POST',
      headers: {
        [SHARE_HEADER]: token,
        origin: set.one.origin,
        'content-type': 'application/json',
      },
      body: '{}',
    })
    expect(act.status).toBe(401)
  })

  it('never reaches Send all, which may open a stopped agent again: only the owner’s device does', async () => {
    const reached: string[] = []
    const reach = (verb: string) => async () => {
      reached.push(verb)
      return { did: true, rev: '', said: '' }
    }
    const set = await setup(
      actingStub({ review: reach('review'), annotate: reach('annotate'), steer: reach('steer') }),
    )
    const { token } = await made(set)
    for (const verb of ['review', 'annotate', 'steer']) {
      const sent = await asReader(set.one, `/api/act/${verb}`, token, {
        method: 'POST',
        headers: {
          [SHARE_HEADER]: token,
          origin: set.one.origin,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ task: TASK, was: 'x', key: 'k'.repeat(16), rev: 1 }),
      })
      expect(sent.status, verb).toBe(401)
    }
    expect(reached).toEqual([])
  })

  it('never runs a document’s scripts: what it is read by is words, and a page is not one', async () => {
    const asked: unknown[] = []
    const running: WebDocuments = {
      ...documents,
      html: async (wanted) => {
        asked.push(wanted)
        return { html: '<script>hi()</script>', why: null, scripts: 'on' }
      },
    }
    const set = await setup(undefined, running)
    const { token } = await made(set)
    const query = '?task=app/fix-login&name=plan.md&run=1'
    for (const path of ['/api/document/page', '/api/document/scripts', '/api/shared/page'])
      expect((await asReader(set.one, `${path}${query}`, token)).status, path).not.toBe(200)
    expect((await asReader(set.one, '/api/shared/document?run=1', token)).status).toBe(400)
    expect(asked).toEqual([])
    for (const file of ['share.html', 'share.js'])
      expect(
        readFileSync(join(import.meta.dirname, '../src/assets/next', file), 'utf8'),
      ).not.toMatch(/iframe|srcdoc|document\/page/)
  })

  it('runs none on a link a `tade/1` device made either, which opens as the page’s own does', async () => {
    const asked: unknown[] = []
    const set = await setup(undefined, {
      ...documents,
      html: async (wanted) => {
        asked.push(wanted)
        return { html: '<script>hi()</script>', why: null, scripts: 'on' }
      },
    })
    const device = { id: '0123456789abcdef', clear: false } as Device
    const origin = { scheme: 'http', host: set.one.host, listener: 'loopback' } as const
    const body = { key: 'k'.repeat(16), press: 'make', task: TASK, document: 'plan.md' }
    const got = await set.one.server.linkShare(device, body, { at: set.one.origin, origin })
    expect(got).toMatchObject({ refused: null, outcome: { did: true } })
    expect(got.made?.link.startsWith(`${set.one.origin}/s#`)).toBe(true)
    const token = got.made?.link.split('#')[1] ?? ''
    expect((await asReader(set.one, '/api/shared', token)).status).toBe(200)
    const query = '?task=app/fix-login&name=plan.md&run=1'
    for (const path of ['/api/document/page', '/api/document/scripts'])
      expect((await asReader(set.one, `${path}${query}`, token)).status, path).not.toBe(200)
    expect(asked).toEqual([])
    // What is written down says a link was made, and never which.
    const line = JSON.stringify(set.one.told)
    expect(line).toContain('share make')
    expect(line).not.toContain(token)
  })

  it('is out once the link is revoked, expires, or shares are turned off', async () => {
    const set = await setup()
    const { token, id } = await made(set)
    expect((await asReader(set.one, '/api/shared', token)).status).toBe(200)
    set.standing.enabled = false
    expect((await asReader(set.one, '/api/shared', token)).status).toBe(404)
    set.standing.enabled = true
    set.clock.now += 7 * DAY
    expect((await asReader(set.one, '/api/shared', token)).status).toBe(404)
    set.clock.now -= 7 * DAY
    await asOwner(set.one, { press: 'revoke', id })
    expect((await asReader(set.one, '/api/shared', token)).status).toBe(404)
  })

  it('without a token, or with one nobody made, meets the 404 of nothing', async () => {
    const set = await setup()
    await made(set)
    expect((await asReader(set.one, '/api/shared', null)).status).toBe(404)
    expect((await asReader(set.one, '/api/shared', 'x'.repeat(32))).status).toBe(404)
  })

  it('gets the page with no session, and nothing of the work in it', async () => {
    const set = await setup()
    const page = await ask(set.one, '/s')
    expect(page.status).toBe(200)
    expect(page.text).toContain('share.js')
    expect(page.text).not.toContain('fix-login')
  })
})

describe('a reader’s comment', () => {
  it('waits for the person, and reaches an agent only by their press', async () => {
    const set = await setup()
    const { token, id } = await made(set)
    const sent = await comment(set.one, token, { name: 'Ana', passage: 'step', words: 'Why?' })
    expect(sent.status, sent.text).toBe(200)
    expect(set.store.byId(id)?.waiting.map((one) => one.words)).toEqual(['Why?'])
    expect(set.sent).toEqual([])
    expect(set.one.told.some((line) => line.type === 'web_did' && line.task === TASK)).toBe(true)
    const upTo = set.store.byId(id)?.waiting[0]?.id ?? ''
    const after = await asOwner(set.one, { press: 'send', id, upTo })
    expect(after.cannot).toBeNull()
    expect(set.sent.map((one) => one.comments.map((c) => c.words))).toEqual([['Why?']])
    expect(set.store.byId(id)?.waiting).toEqual([])
    // Again, for the same comments: already gone.
    expect((await asOwner(set.one, { press: 'dismiss', id, upTo })).cannot).toContain('already')
  })

  it('is dismissed up to what the person was shown, and a later one stays', async () => {
    const set = await setup()
    const { token, id } = await made(set)
    await comment(set.one, token, { words: 'one' })
    const upTo = set.store.byId(id)?.waiting[0]?.id ?? ''
    await comment(set.one, token, { words: 'two' })
    await asOwner(set.one, { press: 'dismiss', id, upTo })
    expect(set.store.byId(id)?.waiting.map((one) => one.words)).toEqual(['two'])
    expect(set.sent).toEqual([])
  })

  it(`slows a reader down past ${SHARE_COMMENTS_MOST} waiting, and keeps none of the rest`, async () => {
    const set = await setup()
    const { token, id } = await made(set)
    for (let n = 0; n < SHARE_COMMENTS_MOST; n++)
      expect((await comment(set.one, token, { words: `c${n}` })).status).toBe(200)
    const over = await comment(set.one, token, { words: 'one too many' })
    expect(over.status).toBe(429)
    expect(set.store.byId(id)?.waiting).toHaveLength(SHARE_COMMENTS_MOST)
  })

  it('says a link that is gone is gone, to a press that would narrow or revoke it', async () => {
    const set = await setup()
    const { id } = await made(set)
    await asOwner(set.one, { press: 'revoke', id })
    expect((await asOwner(set.one, { press: 'revoke', id })).cannot).toContain(
      'expired or was revoked',
    )
    expect((await asOwner(set.one, { press: 'set', id, comments: false })).cannot).toContain(
      'expired or was revoked',
    )
  })

  it('is refused on a read-only link, across sites, without an Origin, or as a form', async () => {
    const set = await setup()
    const { token, id } = await made(set)
    expect(
      (await comment(set.one, token, { words: 'x' }, { 'sec-fetch-site': 'cross-site' })).status,
    ).toBe(403)
    expect(
      (await comment(set.one, token, { words: 'x' }, { origin: 'http://evil.example' })).status,
    ).toBe(403)
    expect(
      (await comment(set.one, token, { words: 'x' }, { 'content-type': 'text/plain' })).status,
    ).toBe(403)
    expect((await comment(set.one, token, { words: '' })).status).toBe(400)
    await asOwner(set.one, { press: 'set', id, comments: false })
    const locked = await comment(set.one, token, { words: 'x' })
    expect(locked.status).toBe(403)
    expect(set.store.byId(id)?.waiting).toEqual([])
    // Still read.
    expect((await asReader(set.one, '/api/shared', token)).status).toBe(200)
  })
})

describe('the reader’s door in the guard', () => {
  const route = (method: string, path: string) => {
    const found = routeFor(method, path, SHARED)
    if (found === null) throw new Error(path)
    return found.route
  }
  const asking = (over: Partial<Asking> = {}): Asking => ({
    method: 'GET',
    path: '/api/shared',
    host: '127.0.0.1:4100',
    origin: null,
    site: 'same-origin',
    contentType: null,
    token: null,
    cookie: null,
    tls: false,
    from: '127.0.0.1',
    listener: 'loopback',
    ...over,
  })
  const guarding = (share: Guarding['share']): Guarding => ({
    surface: BASE,
    bound: ['127.0.0.1:4100'],
    session: null,
    now: 0,
    share,
  })

  it('names one share and no device', () => {
    const verdict = allowed(
      asking(),
      route('GET', '/api/shared'),
      guarding({ id: 'a', comments: true }),
    )
    expect(verdict).toMatchObject({ ok: true, device: '', share: 'a' })
  })

  it('lets nothing through for a token that opens nothing, or a rebinding host', () => {
    expect(allowed(asking(), route('GET', '/api/shared'), guarding(null))).toMatchObject({
      ok: false,
      refusal: { error: 'no_such' },
    })
    const rebinding = asking({ host: 'evil.example' })
    expect(
      allowed(rebinding, route('GET', '/api/shared'), guarding({ id: 'a', comments: true })).ok,
    ).toBe(false)
  })

  it('asks a comment for its Origin and JSON, and every request where the browser says it is from', () => {
    const share = guarding({ id: 'a', comments: true })
    const comment = route('POST', '/api/shared/comment')
    const post = (over: Partial<Asking>) =>
      allowed(asking({ method: 'POST', path: '/api/shared/comment', ...over }), comment, share)
    expect(post({ contentType: 'application/json' })).toMatchObject({
      ok: false,
      refusal: { error: 'bad_origin' },
    })
    expect(post({ origin: 'http://127.0.0.1:4100', contentType: 'text/plain' }).ok).toBe(false)
    expect(post({ origin: 'http://127.0.0.1:9999', contentType: 'application/json' }).ok).toBe(
      false,
    )
    expect(allowed(asking({ site: 'same-site' }), route('GET', '/api/shared'), share).ok).toBe(
      false,
    )
  })

  it('locks the comment on a read-only share', () => {
    const post = asking({
      method: 'POST',
      path: '/api/shared/comment',
      origin: 'http://127.0.0.1:4100',
      contentType: 'application/json',
    })
    expect(
      allowed(post, route('POST', '/api/shared/comment'), guarding({ id: 'a', comments: false })),
    ).toMatchObject({ ok: false, refusal: { error: 'locked' } })
    expect(
      allowed(post, route('POST', '/api/shared/comment'), guarding({ id: 'a', comments: true })).ok,
    ).toBe(true)
  })
})

describe('what is refused past the door', () => {
  it('reads no document from a link that shares only a change', async () => {
    const set = await setup()
    const { token } = await made(set, { document: null })
    expect((await asReader(set.one, '/api/shared/document', token)).status).toBe(404)
    expect((await asReader(set.one, '/api/shared/changes?from=x', token)).status).toBe(400)
    expect((await asReader(set.one, '/api/shared/diff', token)).status).toBe(400)
    expect((await asReader(set.one, '/api/shared/document?from=x', token)).status).toBe(400)
  })

  it('answers a route name it was never given with nothing', async () => {
    const set = await setup()
    const { id } = await made(set)
    const share = set.store.byId(id)
    if (share === null) throw new Error('no share')
    const said = await carryShared('shared everything', {
      share,
      store: set.store,
      documents,
      trees,
      query: new URLSearchParams(),
      req: undefined as never,
      commented: () => {},
    })
    expect(said).toMatchObject({ refusal: { error: 'no_such' } })
  })

  it('says a link was not made where there are as many as there may be', async () => {
    const set = await setup()
    const sharing: WebSharing = {
      store: set.store,
      standing: () => set.standing,
      shareable: async () => null,
      send: async () => null,
    }
    const full = { made: false as const, why: 'full' as const }
    set.store.make = async () => full
    const answer = await sharesAnswer(
      { press: 'make', project: 'app', task: TASK, document: 'plan.md', changes: false },
      '',
      sharing,
      '',
    )
    expect(answer.made).toBeNull()
    expect(answer.cannot).toContain('live links already')
    expect(
      (await sharesAnswer({ press: 'set', id: 'f'.repeat(16), comments: true }, '', sharing, ''))
        .cannot,
    ).toContain('expired')
  })

  it('is the 404 of a path nobody wired where shares are not handed over', async () => {
    const one = await start()
    const phone = await pair(one)
    const answer = await ask(one, '/api/shares', {
      method: 'POST',
      headers: {
        origin: one.origin,
        cookie: phone.cookie,
        'content-type': 'application/json',
        [CSRF_HEADER]: phone.csrf,
      },
      body: '{}',
    })
    expect(answer.status).toBe(404)
    expect(
      (await ask(one, '/api/shared', { headers: { [SHARE_HEADER]: 'a'.repeat(32) } })).status,
    ).toBe(404)
  })
})
