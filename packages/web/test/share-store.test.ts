import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SHARE_COMMENTS_MOST, SHARES_MOST } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { SHARES_FILE, ShareStore, shareDigest } from '../src/share-store.ts'

// Where shares are kept: one line a thing that happened, the token's digest and
// never the token, what no longer opens anything swept out, and a file somebody
// wrote by hand read past rather than thrown over.

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-12-24T10:00:00Z')
const what = { project: 'app', task: 'app/plan', document: 'plan.md', changes: false }

async function home(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'tade-share-store-'))
}

const line = (one: object) => `${JSON.stringify(one)}\n`
const made = (id: string, until: number) =>
  line({
    kind: 'made',
    id,
    digest: shareDigest(`t-${id}`),
    what,
    comments: true,
    at: 0,
    until,
    by: 'you',
  })

describe('the file', () => {
  it('is read past what is not one of its lines, and swept of what opens nothing', async () => {
    const at = await home()
    const live = 'a'.repeat(16)
    const expired = 'b'.repeat(16)
    const revoked = 'c'.repeat(16)
    await writeFile(
      join(at, SHARES_FILE),
      [
        made(live, NOW + DAY),
        made(expired, NOW - 1),
        made(revoked, NOW + DAY),
        line({ kind: 'revoked', id: revoked, at: 1, by: 'you' }),
        line({ kind: 'set', id: live, at: 2, comments: false }),
        line({
          kind: 'commented',
          id: live,
          comment: { id: 'c1', at: 3, name: 'Ana', passage: '', words: 'hi' },
        }),
        line({ kind: 'settled', id: live, at: 4, upTo: 'nope', how: 'sent' }),
        'not json\n',
        line({ kind: 'made', id: 'short' }),
        line({ kind: 'made', id: 'd'.repeat(16), what: { project: 1 } }),
        line({ kind: 'set', id: live, comments: 'yes' }),
        line({ kind: 'commented', id: live, comment: { id: 'x' } }),
        line({ kind: 'settled', id: live, upTo: 'c1', how: 'lost' }),
        line({ kind: 'whatever', id: live }),
        '[1,2]\n',
        '\n',
      ].join(''),
    )
    const store = new ShareStore({ home: at, now: () => NOW })
    await store.open()
    const [one] = store.live()
    expect(store.live()).toHaveLength(1)
    expect(one?.id).toBe(live)
    expect(one?.comments).toBe(false)
    expect(one?.waiting.map((each) => each.words)).toEqual(['hi'])
    // The token opens it; its digest, a made-up one or nothing does not.
    expect(store.byToken(`t-${live}`.padEnd(20, 'x'))).toBeNull()
    expect(store.byToken(null)).toBeNull()
    expect(store.byToken('short')).toBeNull()
    // Swept: only the live share's lines, valid ones, are left, at 0600.
    const left = await readFile(join(at, SHARES_FILE), 'utf8')
    expect(left).not.toContain(expired)
    expect(left).not.toContain(revoked)
    expect(left.trim().split('\n')).toHaveLength(4)
    expect((await stat(join(at, SHARES_FILE))).mode & 0o777).toBe(0o600)
  })

  it('is nothing where there is none, and says a read it could not make', async () => {
    const warned: string[] = []
    const none = new ShareStore({ home: await home(), warn: (said) => warned.push(said) })
    await none.open()
    expect(none.live()).toEqual([])
    expect(warned).toEqual([])
    const broken = new ShareStore({
      home: join(await home(), SHARES_FILE, 'no'),
      warn: (said) => warned.push(said),
    })
    await broken.open()
    expect(broken.live()).toEqual([])
    // A home that is a file is no folder a share is read from: said, and nothing is open.
    const asFile = await home()
    await writeFile(join(asFile, 'x'), '')
    const odd = new ShareStore({ home: join(asFile, 'x'), warn: (said) => warned.push(said) })
    await odd.open()
    expect(warned.some((said) => said.includes(SHARES_FILE))).toBe(true)
  })
})

describe('making and keeping them', () => {
  it('makes at most SHARES_MOST live ones, and tells whoever draws', async () => {
    const at = await home()
    let now = NOW
    const store = new ShareStore({ home: at, now: () => now })
    let told = 0
    const off = store.onChange(() => {
      told += 1
    })
    store.onChange(() => {
      throw new Error('a drawing that broke')
    })
    const lines = Array.from({ length: SHARES_MOST }, (_, n) =>
      made(n.toString(16).padStart(16, '0'), NOW + DAY),
    )
    await writeFile(join(at, SHARES_FILE), lines.join(''))
    expect(await store.make({ what, comments: true, days: 7, by: 'you' })).toEqual({
      made: false,
      why: 'full',
    })
    // A day on, those have expired and are swept: there is room again.
    now += 2 * DAY
    const done = await store.make({ what, comments: true, days: 7, by: 'you' })
    expect(done.made).toBe(true)
    if (!done.made) return
    expect(store.byToken(done.token)?.id).toBe(done.share.id)
    expect(told).toBe(1)
    off()
    expect(await store.set('f'.repeat(16), true)).toBe(false)
    expect(await store.revoke('f'.repeat(16), 'you')).toBe(false)
    expect(await store.settle(done.share.id, 'nothing', 'dismissed')).toBe(false)
    expect(told).toBe(1)
  })

  it('keeps a reader’s comments only while they may comment, and only so many', async () => {
    const store = new ShareStore({ home: await home(), now: () => NOW })
    const done = await store.make({ what, comments: true, days: 7, by: 'you' })
    if (!done.made) throw new Error('not made')
    const id = done.share.id
    for (let n = 0; n < SHARE_COMMENTS_MOST; n++) {
      expect(await store.comment(id, { name: '', passage: '', words: `c${n}` })).not.toBeNull()
    }
    expect(await store.comment(id, { name: '', passage: '', words: 'one more' })).toBeNull()
    await store.set(id, false)
    expect(await store.comment('e'.repeat(16), { name: '', passage: '', words: 'x' })).toBeNull()
    const last = store.byId(id)?.waiting.at(-1)?.id ?? ''
    expect(await store.settle(id, last, 'dismissed')).toBe(true)
    expect(store.byId(id)?.waiting).toEqual([])
  })
})

describe('the file’s own care', () => {
  it('narrows one somebody made by hand, once it is read', async () => {
    const at = await home()
    await writeFile(join(at, SHARES_FILE), made('a'.repeat(16), NOW + DAY))
    await chmod(join(at, SHARES_FILE), 0o644)
    await new ShareStore({ home: at, now: () => NOW }).open()
    expect((await stat(join(at, SHARES_FILE))).mode & 0o777).toBe(0o600)
  })

  it('says a sweep it could not make, and keeps what it holds', async () => {
    const at = await home()
    await writeFile(
      join(at, SHARES_FILE),
      made('a'.repeat(16), NOW + DAY) + made('b'.repeat(16), NOW - 1),
    )
    // Where the swept file would be written is a folder: the write is refused.
    await mkdir(join(at, `${SHARES_FILE}.${process.pid}.next`))
    const warned: string[] = []
    const store = new ShareStore({ home: at, now: () => NOW, warn: (said) => warned.push(said) })
    await store.open()
    expect(warned.some((said) => said.startsWith('could not sweep'))).toBe(true)
    expect(store.live().map((one) => one.id)).toEqual(['a'.repeat(16)])
  })
})
