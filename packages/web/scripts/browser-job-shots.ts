import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { FALLBACK_ROOTS, homeShortened } from '../src/fields.ts'
import { backgroundEndedOut, backgroundOut } from '../src/foot.ts'
import { type JobOpenedIn, type JobRead, jobOut } from '../src/job-out.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskTalk } from '../test/desk-talk-world.ts'
import { deskAgent, deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import {
  contextOf,
  engine,
  findings,
  note,
  paired,
  SCRATCH,
  type Size,
  shots,
  toTalk,
} from './desk-harness.ts'

// Each background job opened, on a desk, a phone and a Duo closed and open: what
// runs, what ended and how, output that is gone, a helper, a key taken out, and a
// command and lines far longer than the glass. It asks that nothing goes off the
// side and that every press is big enough to hit.
//
// Run by hand, never in CI: `node scripts/browser-job-shots.ts --shots DIR`, with
// `--size=` and `--job=` for a single look.

const given = (flag: string) => {
  const all = process.argv
    .filter((one) => one.startsWith(flag))
    .map((one) => one.slice(flag.length))
  return (name: string) => all.length === 0 || all.includes(name)
}
const wanted = { size: given('--size='), job: given('--job=') }

const SCREENS: Size[] = [
  { name: 'desk', width: 1440, height: 900, touch: false, insets: [0, 0, 0, 0] },
  { name: 'phone', width: 390, height: 844, touch: true, insets: [59, 0, 34, 0] },
  { name: 'duo-closed', width: 466, height: 678, touch: true, insets: [0, 84, 34, 0] },
  { name: 'duo-open', width: 951, height: 669, touch: true, insets: [0, 0, 21, 0] },
]

const MINUTE = 60_000
const KEY = 'sk-abcdefghijklmnopqrstuvwx'
interface Made {
  name: string
  id: string
  kind: 'command' | 'helper'
  what: string
  ago: number
  last?: string
  command?: string
  asked?: string
  ended?: { at: number; how: 'finished' | 'stopped' | 'lost'; said: string }
  /** What it printed; absent where it is no longer kept. */
  out?: string
  from?: number
}
const WATCH = [
  ...Array.from({ length: 30 }, (_, n) => `refreshing every 10s, look ${n + 1}`),
  'main CI 18422907713',
  '  ✓ lint in 41s',
  '  ✓ types in 1m12s',
  '  * tests running',
  '',
].join('\n')
const MADE: Made[] = [
  {
    name: 'running',
    id: 'j-4c1e9a',
    kind: 'command',
    what: 'Watch tade CI on 46b3b4202',
    ago: 6,
    last: '* tests running',
    command: 'gh run watch 18422907713 --exit-status --interval 10',
    out: WATCH,
    from: 4_096,
  },
  {
    name: 'helper',
    id: 'j-7d20b3',
    kind: 'helper',
    what: 'Find what fills the disk',
    ago: 2,
    asked:
      'Find what fills the disk on this Mac. Look at the caches, the simulators and the build folders first, largest first.\n\nSay what is safe to remove and how much each gives back. Remove nothing.',
  },
  {
    name: 'long',
    id: 'j-9e21c4',
    kind: 'command',
    what: 'Build every app and say what each one weighs',
    ago: 11,
    last: 'dist/index.js',
    command: Array.from(
      { length: 24 },
      (_, n) => `pnpm --filter app-${n} build -- --outDir=dist/app-${n} --sourcemap && \\`,
    )
      .concat('du -sh dist/*')
      .join('\n'),
    out: `${'dist/a-very-long-path-with-nowhere-to-break-'.repeat(12)}index.js  412 kB\n`.repeat(
      40,
    ),
    from: 90_000,
  },
  {
    name: 'failed',
    id: 'j-0a93f2',
    kind: 'command',
    what: 'typecheck harbor-web',
    ago: 14,
    last: 'Found 1 error.',
    command: 'pnpm exec tsc --noEmit',
    out: "src/cart.ts(41,7): error TS2322: Type 'string' is not assignable to type 'number'.\n\nFound 1 error.\n",
    ended: { at: NOW - 11 * MINUTE, how: 'finished', said: 'exit 2' },
  },
  {
    name: 'key',
    id: 'j-2b77d0',
    kind: 'command',
    what: 'Ask the billing API what it has',
    ago: 20,
    command: `curl -s -H "Authorization: Bearer ${KEY}" https://billing.example.com/v1/plans`,
    out: `{"plans": 3, "api_key": "${KEY}"}\n`,
    ended: { at: NOW - 19 * MINUTE, how: 'finished', said: 'exit 0' },
  },
  {
    name: 'gone',
    id: 'j-5b71ce',
    kind: 'command',
    what: 'pnpm test in parcel-api',
    ago: 52,
    command: 'pnpm test --reporter=dot',
    ended: { at: NOW - 22 * MINUTE, how: 'stopped', said: 'stopped: past its time limit of 30m' },
  },
  {
    name: 'helper-ended',
    id: 'j-61fa08',
    kind: 'helper',
    what: 'Read the release notes of pi',
    ago: 40,
    asked: 'Read the release notes of pi since 0.9 and say what changes for us.',
    ended: { at: NOW - 31 * MINUTE, how: 'finished', said: 'exit 0' },
  },
]
const LISTED = MADE.map((one) => ({
  id: one.id,
  what: one.what,
  kind: one.kind,
  at: NOW - one.ago * MINUTE,
  ...(one.kind === 'command' ? { limit: 1_800 } : {}),
  ...(one.last ? { last: one.last } : {}),
  ...(one.ended ? { ended: one.ended } : {}),
}))

function read(ask: { id: string; from?: number }): JobRead | null {
  const one = MADE.find((each) => each.id === ask.id)
  if (!one) return null
  const from = one.from ?? 0
  const words = ask.from === undefined ? (one.out ?? '') : ''
  const next = from + (one.out?.length ?? 0)
  const opened: JobOpenedIn = {
    job: {
      id: one.id,
      kind: one.kind,
      what: one.what,
      asked: one.asked ?? null,
      cwd: '/Users/sam/src/harbor-web',
      at: NOW - one.ago * MINUTE,
      limit: one.kind === 'command' ? 1_800 : null,
    },
    ended: one.ended ?? null,
    thread: one.kind === 'helper' ? 'topic:k7f2' : null,
    command: one.command ?? null,
    out:
      one.out === undefined
        ? null
        : { before: '', text: words, open: '', after: '', from, next, size: next, more: false },
  }
  // At the person's own devices a path is shown, its home `~`, as their Tade does it.
  return jobOut(opened, [], (text) => homeShortened(text, '/Users/sam'))
}

async function serve(home: string) {
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    job: async (ask) => read(ask),
    readingFor: (reach: Reach) => {
      const input = deskInput({
        reach,
        talk: deskTalk({ busy: false, model: 'anthropic/claude-opus-5-6' }),
        background: backgroundOut(LISTED, []),
        backgroundEnded: backgroundEndedOut(LISTED, []),
      })
      const one = held.get(reach.device) ?? projector(input, NOW, { agent: () => deskAgent() })
      held.set(reach.device, one)
      return one
    },
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
  })
  const bound = await server.listen()
  const at = bound.find((one) => one.startsWith('127.0.0.1')) ?? ''
  return { server, origin: `http://${at}`, tickets }
}

/** What goes off the side of the sheet, and each press in it too small to hit. */
const SEEN = `(() => {
  const sheet = document.querySelector('dialog.jobs-sheet')
  const shown = (one) => one.checkVisibility({ checkVisibilityCSS: true })
  const box = sheet.getBoundingClientRect()
  return {
    off: [sheet, ...sheet.querySelectorAll('*')].filter((one) => shown(one) && one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).overflowX !== 'visible' && one.clientWidth > 0 && getComputedStyle(one).textOverflow !== 'ellipsis').map((one) => one.className),
    past: box.left < 0 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1,
    small: [...sheet.querySelectorAll('button')].filter(shown).map((one) => one.getBoundingClientRect()).filter((one) => one.height < 44 || one.width < 44).length,
    key: sheet.textContent.includes('${KEY}'),
  }
})()`

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  if (shots !== null) await mkdir(shots, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-job-shots-'))
  const { server, origin, tickets } = await serve(home)
  try {
    const state = await paired(made, origin, tickets)
    for (const size of SCREENS.filter((one) => wanted.size(one.name)))
      for (const dark of [true, false]) {
        const context = await contextOf(made, size, dark, state)
        const page = await context.newPage()
        page.on('pageerror', (one) => note('no trouble', size.name, false, one.message ?? ''))
        await toTalk(page, origin)
        await page.waitForSelector('.talk-bg', { state: 'visible' })
        await page.click('.talk-bg:visible')
        await page.waitForSelector('dialog.jobs-sheet[open]')
        const look = async (name: string) => {
          await page.waitForTimeout(350)
          const where = `${name} ${size.name} ${dark ? 'dark' : 'light'}`
          const seen = (await page.evaluate(SEEN)) as {
            off: string[]
            past: boolean
            small: number
            key: boolean
          }
          note('nothing off the side', where, seen.off.length === 0 && !seen.past, `${seen.off}`)
          if (size.touch) note('presses are 44', where, seen.small === 0, `${seen.small} small`)
          note('no key', where, !seen.key, '')
          if (shots)
            await page.screenshot({
              path: join(shots, `${size.name}-${name}-${dark ? 'dark' : 'light'}.png`),
            })
        }
        if (wanted.job('list')) await look('list')
        for (const one of MADE.filter((each) => wanted.job(each.name))) {
          await page.click(`.jobs-sheet [data-key="${one.id}"] .job-go`)
          await page.waitForSelector('.jobs-sheet .job-one .job-meta:not(:empty)')
          await look(one.name)
          await page.click('.jobs-sheet .job-back')
        }
        await context.close()
      }
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run()
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
