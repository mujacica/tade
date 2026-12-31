import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runProgram } from '@tade/core'
import type { DescribeRequest, ExtensionContext } from '@tade/extensions-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import { doneGateExtension } from '../src/extension.ts'
import type { Pairs } from '../src/pixels-away.ts'
import { captionOf, drawsFixtures, screenshots } from '../src/review-shots.ts'
import { png } from './png.ts'

// The Screenshots section. Real git at two real commits; the "browser" is a
// shell line that writes files, and attaching is a function that counts. What
// is held here is what may be shown where, and that something is always said.

/** How long comparing gets, where a test says: the real thread, on a shorter clock. */
const comparing = vi.hoisted(() => ({ ms: undefined as number | undefined }))
vi.mock('../src/pixels-away.ts', async (real) => {
  const { sharesApart } = await real<typeof import('../src/pixels-away.ts')>()
  return { sharesApart: (pairs: Pairs) => sharesApart(pairs, comparing.ms) }
})
afterEach(() => {
  comparing.ms = undefined
})

/** Draws the page as what it says, a dark one of it, and one screen that never changes. */
const DRAWS = [
  'cp src/page.css "$DONE_GATE_SHOTS/home-phone-light.png"',
  'cp src/page.css "$DONE_GATE_SHOTS/home-desk-light.png"',
  'echo same > "$DONE_GATE_SHOTS/about-phone-light.png"',
  'if [ -f src/new.css ]; then cp src/new.css "$DONE_GATE_SHOTS/new-phone-light.png"; fi',
].join('; ')

function world(opts: { shoot?: string; settings?: Record<string, unknown> } = {}) {
  const repo = mkrepo()
  const from = repo.commit('first', { 'src/page.css': 'old', 'src/lib.ts': '1' })
  const head = repo.commit('second', { 'src/page.css': 'new' })
  const home = repo.home
  const runner = join(home, 'runner')
  mkdirSync(join(runner, 'node_modules', 'playwright'), { recursive: true })
  writeFileSync(join(runner, 'node_modules', 'playwright', 'index.mjs'), '')
  writeFileSync(join(home, 'config.yaml'), `projects:\n  shop:\n    root: ${repo.root}\n`)
  const kept: string[] = []
  const ran: string[] = []
  const ctx = {
    home,
    now: Date.now,
    settings: { runner, shoot: { shop: opts.shoot ?? DRAWS }, ...opts.settings },
    exec: (async (command, args, options = {}) => {
      ran.push([command, ...args].join(' '))
      const got = await runProgram(command, args, {
        ...(options.cwd ? { cwd: options.cwd } : {}),
        timeoutMs: options.timeoutMs ?? 60_000,
        env: { ...process.env, ...options.env },
      })
      return { code: got.code, stdout: got.stdout, stderr: got.stderr }
    }) satisfies ExtensionContext['exec'],
  }
  const ask = (over: Partial<DescribeRequest> = {}) =>
    screenshots(ctx, {
      project: 'shop',
      root: repo.root,
      task: 'shop/a',
      from: from.trim(),
      head: head.trim(),
      was: null,
      private: true,
      attach: async (picture) => {
        kept.push(picture.name)
        return `https://pictures.test/${picture.name}`
      },
      tade: null,
      signal: new AbortController().signal,
      ...over,
    })
  /** Whether any shooting ran at all. */
  const drew = () => ran.some((line) => line.startsWith('/bin/sh') || line.startsWith('xcrun'))
  return { repo, home, ask, kept, drew, from: from.trim(), head: head.trim() }
}

describe('the Screenshots of a review', () => {
  it('shows what changed before and after, at each size it changed at, and nothing that did not', async () => {
    const w = world()
    const got = await w.ask()
    expect(got?.markdown).toMatch(/^## Screenshots\n/)
    expect(got?.markdown).toContain(
      `Before is \`${w.from.slice(0, 7)}\`, after is \`${w.head.slice(0, 7)}\``,
    )
    for (const size of ['phone', 'desktop']) {
      expect(got?.markdown).toContain(`**home, ${size}**\n\n| Before | After |`)
      expect(got?.markdown).toContain(
        `![home, ${size}, before](https://pictures.test/before-home-${size}.png) | ![home, ${size}, after]`,
      )
    }
    expect(got?.markdown).not.toContain('about')
    expect(w.kept.sort()).toEqual([
      'after-home-desktop.png',
      'after-home-phone.png',
      'before-home-desktop.png',
      'before-home-phone.png',
    ])
    // Nothing in the project's own checkout, and no picture left behind.
    expect(w.repo.git('status', '--porcelain').trim()).toBe('')
    expect(readdirSync(join(w.home, 'projects', 'shop', 'done-gate', 'reviews'))).toEqual([])
  })

  it('leaves out one only a clock moved on, where something larger changed, and says so', async () => {
    const draw = (name: string, from: string) => `cp ${from} "$DONE_GATE_SHOTS/${name}.png"`
    const w = world({
      shoot: [
        draw('home-phone-light', 'shots/home'),
        draw('clock-phone-light', 'shots/clock'),
      ].join('; '),
    })
    const screen = (rows: number) => png(100, 100, (_x, y) => (y < rows ? 200 : 40))
    const tick = png(100, 100, (x, y) => (x < 4 && y < 4 ? 200 : 40))
    const files = (home: Buffer, clock: Buffer) => {
      mkdirSync(join(w.repo.root, 'shots'), { recursive: true })
      writeFileSync(join(w.repo.root, 'shots', 'home'), home)
      writeFileSync(join(w.repo.root, 'shots', 'clock'), clock)
    }
    files(screen(0), screen(0))
    w.repo.git('add', 'shots')
    const from = w.repo.commit('was', { 'src/page.css': 'a' }).trim()
    files(screen(20), tick)
    w.repo.git('add', 'shots')
    const head = w.repo.commit('is', { 'src/page.css': 'b' }).trim()
    const got = await w.ask({ from, head })
    expect(got?.markdown).toContain('**home, phone**')
    expect(got?.markdown).not.toContain('clock, phone')
    expect(got?.markdown).toContain('1 more differs slightly')
    // Nothing larger: it is what there is to show.
    files(screen(20), screen(0))
    w.repo.git('add', 'shots')
    const last = w.repo.commit('small', { 'src/page.css': 'c' }).trim()
    expect((await w.ask({ from: head, head: last }))?.markdown).toContain('**clock, phone**')
  })

  it('has one picture for a screen that was not there before', async () => {
    const w = world()
    const head = w.repo.commit('third', { 'src/new.css': 'fresh' }).trim()
    const got = await w.ask({ from: w.head, head })
    expect(got?.markdown).toContain('**new, phone** (new)\n\n![new, phone, after]')
    expect(w.kept).toEqual(['after-new-phone.png'])
  })

  it('is no section for a change to no UI, and leaves the one there after a push that changed none', async () => {
    const w = world()
    const lib = w.repo.commit('lib', { 'src/lib.ts': '2' }).trim()
    expect(await w.ask({ from: w.head, head: lib })).toBeNull()
    expect(await w.ask({ head: lib, was: w.head })).toBeNull()
    expect(w.drew()).toBe(false)
    // The UI change taken back altogether: the section goes.
    const back = w.repo.commit('back', { 'src/page.css': 'old' }).trim()
    expect(await w.ask({ head: back, was: lib })).toEqual({ id: 'screenshots', markdown: '' })
  })

  it.each([
    [false, /^Left out: this repository is public/],
    [null, /^Left out: whether this repository is private could not be read, so it is treated as/],
  ])('posts no shot not known to be made up where private is %s', async (isPrivate, why) => {
    const w = world()
    const got = await w.ask({ private: isPrivate })
    expect(got?.markdown.split('\n\n')[1]).toMatch(why)
    expect(w.kept).toEqual([])
    expect(w.drew()).toBe(false)
  })

  it('posts a scripted project’s shots in public, and the simulator’s never', async () => {
    const scripted = world({ settings: { fixtures: ['shop'] } })
    expect((await scripted.ask({ private: false }))?.markdown).toContain('| Before | After |')
    const app = world({
      settings: {
        fixtures: ['shop'],
        simulator: { 'shop:app': 'Shop.app', 'shop:bundle': 'net.shop' },
      },
    })
    for (const isPrivate of [false, null]) {
      const got = await app.ask({ private: isPrivate })
      expect(got?.markdown).toMatch(/Left out: .*show real data from the machine/)
    }
    expect(app.drew()).toBe(false)
    expect(app.kept).toEqual([])
  })

  it('knows only Tade’s own harness as scripted, unless the person says so', () => {
    expect(drawsFixtures({}, 'tade')).toBe(true)
    expect(drawsFixtures({ shoot: { tade: 'pnpm shoot' } }, 'tade')).toBe(false)
    expect(drawsFixtures({ shoot: { tade: 'pnpm shoot' }, fixtures: ['tade'] }, 'tade')).toBe(true)
  })

  it('says a failed shoot failed, and keeps what was printed on this machine', async () => {
    const w = world({ shoot: 'echo "secret at /Users/somebody" >&2; exit 3' })
    const got = await w.ask()
    expect(got?.markdown).toContain('None: the project’s own shooting command drew no picture.')
    expect(got?.markdown).not.toContain('somebody')
    expect(got?.problem).toContain('secret at /Users/somebody')
    expect(w.kept).toEqual([])
  })

  it('shows after alone where only before could not be drawn', async () => {
    const w = world({ shoot: `grep -q new src/page.css || exit 1; ${DRAWS}` })
    const got = await w.ask()
    expect(got?.markdown).toMatch(/After only, at `\w{7}`: .* for the version before\./)
    expect(got?.markdown).not.toContain('(new)')
    expect(w.kept.every((name) => name.startsWith('after-'))).toBe(true)
  })

  it('says so where a picture cannot be attached, where none can be, and where something threw', async () => {
    const w = world()
    const refused = await w.ask({
      attach: async () => {
        throw new Error('no write access')
      },
    })
    expect(refused?.markdown).toContain('could not be attached here')
    expect(refused?.problem).toContain('no write access')
    expect((await w.ask({ attach: null }))?.markdown).toContain('this forge keeps no pictures')
    writeFileSync(join(w.home, 'config.yaml'), 'projects: [')
    const broken = await w.ask()
    expect(broken?.markdown).toContain('None: ')
    expect(broken?.problem).toBeTruthy()
  })

  it('says there are none where comparing them ran out of time or failed, and still answers', async () => {
    const slow = world()
    comparing.ms = 1
    const late = await slow.ask()
    expect(late?.markdown).toBe('## Screenshots\n\nNone: making them did not work.')
    expect(late?.problem).toMatch(/comparing the pictures took longer than 0\.001s/)
    expect(slow.kept).toEqual([])
    comparing.ms = undefined
    // A folder by a picture's name: there, and nothing that can be read.
    const broken = world({ shoot: 'mkdir "$DONE_GATE_SHOTS/home-phone.png"' })
    const failed = await broken.ask()
    expect(failed?.markdown).toBe('## Screenshots\n\nNone: making them did not work.')
    expect(failed?.problem).toMatch(/comparing the pictures failed: .*EISDIR/)
    expect(broken.kept).toEqual([])
  })

  it('gives the next its turn after one that threw, and says what threw to its own asker', async () => {
    const w = world()
    const broken = w.ask({
      tade: {
        boxes: () => {
          throw new Error('the window went')
        },
      } as unknown as DescribeRequest['tade'],
    })
    const next = w.ask()
    expect(await broken).toMatchObject({
      markdown: expect.stringContaining('None: making them did not work.'),
      problem: 'the window went',
    })
    expect((await next)?.markdown).toContain('| Before | After |')
  })

  it('never draws a box’s work outside it', async () => {
    const w = world()
    const tade = { boxes: () => true } as unknown as DescribeRequest['tade']
    expect((await w.ask({ tade }))?.markdown).toContain('None: this was made in a box')
    expect(w.drew()).toBe(false)
  })

  it('is made for the projects the gate looks at alone', async () => {
    const w = world()
    const ctx = { home: w.home, settings: { projects: ['other'] } } as never
    const request = { project: 'shop' } as never
    expect(await doneGateExtension.describe?.(ctx, request)).toBeNull()
    expect(existsSync(join(w.home, 'projects', 'shop', 'done-gate-tree'))).toBe(false)
  })

  it('captions a picture in words, whatever its file is called', () => {
    expect(captionOf('one-project-phone-light.png')).toBe('one project, phone')
    expect(captionOf('settings-desk-dark.png')).toBe('settings, desktop, dark')
    expect(captionOf('a](http://x)|b-phone.png')).toBe('a http x b, phone')
  })
})
