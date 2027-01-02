import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import * as page from '../src/assets/next/file-links.js'
import { shortenPaths } from '../src/command.ts'
import {
  FALLBACK_ROOTS,
  hidePathsIn,
  pathRoots,
  shownUnder,
  usePathRoots,
  withoutPaths,
  withShown,
} from '../src/fields.ts'
import {
  noOpened,
  type OpenRoot,
  opensAt,
  SENSITIVE,
  sensitive,
  type WebOpened,
} from '../src/opened.ts'
import { cleanScreen, cleanText } from '../src/screen.ts'
import { ask, closeAll, pair, start } from './harness.ts'

// Paths shown to the person's own devices (Amir, 22 Dec: "Yes show file paths"),
// and hidden from everybody else: a Tade Server's held Tade, and what a local
// Tade relays up to a server's desk (`hidePathsIn`). Which files open is the
// window's (`packages/app/test/wire/web-opened.test.ts`).

const before = pathRoots()
afterEach(async () => {
  usePathRoots(before)
  await closeAll()
})

const HOME = '/Users/amir'
const SAID =
  'wrote /Users/amir/tade/README.md and /srv/data/x.log; key sk-ant-abcdefghijklmnopqrstuvwx'

describe('who sees a path', () => {
  it('the owner sees it whole, the home folder as ~, and keys still go', () => {
    usePathRoots(withShown(FALLBACK_ROOTS, HOME))
    expect(shownUnder()).toBe(HOME)
    expect(withoutPaths(SAID)).toBe(
      'wrote ~/tade/README.md and /srv/data/x.log; key sk-ant-abcdefghijklmnopqrstuvwx',
    )
    const cleaned = cleanText(SAID, ['sk-ant-abcdefghijklmnopqrstuvwx']).text
    expect(cleaned).toContain('~/tade/README.md')
    expect(cleaned).toContain('/srv/data/x.log')
    expect(cleaned).not.toContain('sk-ant-')
    expect(cleanScreen(`$ cat ${HOME}/tade/a.md`, []).lines).toEqual(['$ cat ~/tade/a.md'])
    expect(shortenPaths(`cat ${HOME}/.tade/x`, { work: null, tade: null, home: HOME })).toBe(
      'cat ~/.tade/x',
    )
    // A word that only starts like the home is not under it.
    expect(withoutPaths('/Users/amirx/y')).toBe('/Users/amirx/y')
  })

  it('anybody else sees …, as before', () => {
    usePathRoots(withShown(FALLBACK_ROOTS, null))
    expect(shownUnder()).toBeNull()
    expect(withoutPaths(SAID)).toBe('wrote … and …; key sk-ant-abcdefghijklmnopqrstuvwx')
    expect(cleanText(SAID, []).text).not.toContain('/Users/amir')
  })

  it('takes them out again of whatever goes up to a server, shown here or not', () => {
    usePathRoots(withShown(FALLBACK_ROOTS, HOME))
    const out = hidePathsIn({ a: ['see ~/tade/README.md', 'and /Users/amir/x/y'], n: 1 })
    expect(out).toEqual({ a: ['see …', 'and …'], n: 1 })
  })

  it('is set by the listener only where it is told: a held Tade is never', async () => {
    await start({}, { roots: new Set(['users']) })
    expect(withoutPaths('/Users/amir/x/y')).toBe('…')
    await start({}, { roots: new Set(['users']), pathsShown: HOME })
    expect(withoutPaths('/Users/amir/x/y')).toBe('~/x/y')
  })
})

const ROOTS: OpenRoot[] = [
  { at: '~/.tade/projects', documents: true },
  { at: '~/tade', documents: false },
]

describe('what a page offers to open', () => {
  it('a document, and a file in an open project', () => {
    expect(opensAt('~/.tade/projects/tade/documents/t/plan.md', ROOTS)?.documents).toBe(true)
    expect(opensAt('~/tade/README.md', ROOTS)?.at).toBe('~/tade')
  })

  it('never a way out, Tade’s home past documents, a key or an environment', () => {
    for (const path of [
      '~/tade/../.ssh/id_ed25519',
      '~/tade/./x',
      '~/.tade/projects/tade/tasks/t/context.md',
      '~/.tade/config.yaml',
      '~/tade/.env',
      '~/tade/app/.env.local',
      '~/tade/.git/config',
      '~/tade/certs/server.pem',
      '~/elsewhere/a.md',
      '/etc/passwd',
    ]) {
      expect(opensAt(path, ROOTS), path).toBeNull()
    }
    expect(sensitive('~/.config/x/prod.env')).toBe(true)
  })

  it('is the same rule on the page as here', () => {
    for (const path of [
      '~/tade/a.md',
      '~/tade/.env',
      '~/tade/../x',
      '~/.tade/projects/p/documents/t/a.md',
    ])
      expect(page.opensAt(path, ROOTS), path).toEqual(opensAt(path, ROOTS))
    expect(page.SENSITIVE.map(String)).toEqual(SENSITIVE.map(String))
    for (const name of ['.env', '.env.prod', 'id_rsa', 'x.pem', 'secrets.json', '.ssh', 'a.md'])
      expect(page.sensitive(name), name).toBe(sensitive(name))
  })

  it('finds them in words, without a line number or the sentence’s stop', () => {
    expect(
      page.pathsIn('Read ~/tade/README.md. Then ~/tade/a.ts:12, not ~/tade/.env', ROOTS),
    ).toEqual([
      { from: 5, to: 21, path: '~/tade/README.md' },
      { from: 28, to: 39, path: '~/tade/a.ts' },
    ])
    expect(page.pathsIn('nothing ~/tade/a.md', [])).toEqual([])
  })
})

describe('the routes', () => {
  const half = (asked: unknown[]): WebOpened => ({
    roots: () => ({ roots: ROOTS }),
    piece: async (wanted) => {
      asked.push(wanted)
      return { ...noOpened(wanted.path, 'none'), why: null, kind: 'markdown', words: '# A' }
    },
    picture: async () => null,
    page: async ({ path }) => (path.endsWith('.html') ? '<h1>Hi</h1><script>1</script>' : null),
  })
  const read = (answer: { text: string }) => JSON.parse(answer.text)

  it('answer the person’s own device where paths are shown, and nobody without a session', async () => {
    const asked: unknown[] = []
    const one = await start({}, { pathsShown: HOME, opened: half(asked) })
    expect((await ask(one, '/api/open/roots')).status).toBe(401)
    const { cookie } = await pair(one)
    const headers = { cookie }
    expect(read(await ask(one, '/api/open/roots', { headers }))).toEqual({ roots: ROOTS })
    const got = read(await ask(one, '/api/open/read?path=~/tade/a.md', { headers }))
    expect(got).toMatchObject({ words: '# A', why: null })
    for (const path of ['/api/open/read?path=tade/a.md', '/api/open/read?path=~/a%5Cb']) {
      expect((await ask(one, path, { headers })).status, path).toBe(400)
    }
    expect(asked).toEqual([{ path: '~/tade/a.md', from: 0, file: '' }])
  })

  it('answer an HTML file as its page, in a frame that runs nothing and loads nothing', async () => {
    const one = await start({}, { pathsShown: HOME, opened: half([]) })
    expect((await ask(one, '/api/open/page?path=~/tade/a.html')).status).toBe(401)
    const { cookie } = await pair(one)
    const headers = { cookie }
    const got = await ask(one, '/api/open/page?path=~/tade/a.html', { headers })
    expect(got.status).toBe(200)
    expect(got.headers['content-type']).toContain('text/html')
    expect(got.text).toContain('<h1>Hi</h1>')
    const policy = String(got.headers['content-security-policy'])
    expect(policy).toContain('sandbox')
    expect(policy).not.toContain('allow-scripts')
    expect(policy).toContain("default-src 'none'")
    const none = await ask(one, '/api/open/page?path=~/tade/a.md', { headers })
    expect(none.text).toContain('nothing to show')
  })

  it('open nothing where paths are hidden, whatever half was handed over', async () => {
    const asked: unknown[] = []
    const one = await start({}, { opened: half(asked) })
    const { cookie } = await pair(one)
    const headers = { cookie }
    expect(read(await ask(one, '/api/open/roots', { headers }))).toEqual({ roots: [] })
    expect(read(await ask(one, '/api/open/read?path=~/tade/a.md', { headers }))).toMatchObject({
      why: 'off',
    })
    expect(asked).toEqual([])
  })
})

describe('the viewer under a thumb', () => {
  // Found by a pass of `scripts/browser-desk*.ts`' harness: its close press, an
  // icon alone, was 34 pixels wide on a phone.
  it('gives its close press a thumb’s width', () => {
    const sheet = readFileSync(new URL('../src/assets/next/file-view.css', import.meta.url), 'utf8')
    const rule = /\.file-view-head \.btn\s*\{([^}]*)\}/.exec(sheet)?.[1] ?? ''
    expect(Number(/min-width:\s*(\d+)px/.exec(rule)?.[1] ?? 0)).toBeGreaterThanOrEqual(44)
  })
})
