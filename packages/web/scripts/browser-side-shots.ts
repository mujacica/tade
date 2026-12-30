import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { WebActing } from '../src/acting.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import type { Reach } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { VERBS } from '../src/verbs.ts'
import { treesInput, treesWorld } from '../test/desk-trees-world.ts'
import { deskAgent, deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import { contextOf, engine, paired, SCRATCH, SIZES, type Size } from './desk-harness.ts'

// The Agents place's side at a phone, a Duo upright and a desk, photographed:
// `node scripts/browser-side-shots.ts DIR [path] [selector-to-scroll-to] [label] [press]`, where
// `press` is a selector clicked first (a section's heading, Tade's mark for the drawer).
// By hand, never in CI, like every browser script here.

const [dir = 'shots', path = '/?v=agents&j=parcel-api', scrollTo = '', label = 'side', press = ''] =
  process.argv.slice(2).filter((one) => !one.startsWith('--'))
const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [
    name,
    (call: { was: string }) =>
      Promise.resolve({ did: true, rev: call.was, said: `${name}: done.` }),
  ]),
]) as unknown as WebActing

/** What `--lists` serves: dependencies, Sentry and reviews, as their extensions keep them. */
const LISTS = {
  why: null,
  sections: [
    {
      id: 'deps.outdated',
      title: 'Dependencies',
      more: 0,
      problem: null,
      rows: [
        {
          id: 'zod',
          title: 'zod',
          label: 'npm',
          marks: [{ text: 'major', tone: 'warning' }],
          figures: [{ text: '4.1.0 → 5.0.2' }],
          links: [{ title: 'changelog', url: 'https://github.com/colinhacks/zod/releases' }],
        },
        {
          id: 'ws',
          title: 'ws',
          label: 'npm',
          marks: [{ text: 'vulnerable', tone: 'bad' }],
          figures: [{ text: '8.17.0 → 8.18.3' }, { text: 'GHSA-3h5v', tone: 'bad' }],
          links: [{ title: 'advisory', url: 'https://github.com/advisories' }],
        },
      ],
    },
    {
      id: 'sentry.issues',
      title: 'Sentry',
      more: 0,
      problem: null,
      rows: [
        {
          id: 'PARCEL-1A',
          title: 'TypeError: cannot read limit of undefined',
          label: 'PARCEL-1A',
          marks: [{ text: 'new', tone: 'warning' }],
          figures: [{ text: '214 events' }, { text: '38 users' }],
          age: { since: NOW - 3 * 3_600_000, says: 'ago' },
          links: [{ title: 'Sentry', url: 'https://sentry.io/issues/1' }],
        },
      ],
    },
    {
      id: 'review.reviews',
      title: 'Reviews',
      more: 0,
      problem: null,
      rows: [
        {
          id: '412',
          title: 'Refill limiter: retry on 429',
          label: '#412',
          marks: [{ text: 'you' }],
          figures: [{ text: 'checks ✓', tone: 'good' }, { text: '1 approval' }],
          age: { since: NOW - 26 * 3_600_000, says: 'open' },
          links: [{ title: 'GitHub', url: 'https://github.com/acme/parcel/pull/412' }],
        },
      ],
    },
  ],
}

const made = await engine()
if (made === null) process.exit(0)
await mkdir(SCRATCH, { recursive: true })
const home = await mkdtemp(join(SCRATCH, 'tade-side-shots-'))
const tickets = new Tickets()
// `--trees`: the world `browser-desk-trees.ts` draws, whose checkouts git answers for.
const trees = process.argv.includes('--trees') ? treesWorld() : null
const held = new Map<string, ReturnType<typeof projector>>()
const server = webServer({
  home,
  roots: FALLBACK_ROOTS,
  surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
  acting,
  ...(trees === null ? {} : { trees: { read: (kind, wanted) => trees.read(kind, wanted) } }),
  // `--lists`: the extensions' own sections down the side, as `tade/1`'s `lists` says them.
  ...(process.argv.includes('--lists') ? { lists: async () => JSON.stringify(LISTS) } : {}),
  readingFor: (reach: Reach) => {
    const input = trees === null ? deskInput({ reach }) : treesInput(true, { reach })
    const one = held.get(reach.device) ?? projector(input, NOW, { agent: () => deskAgent() })
    held.set(reach.device, one)
    return one
  },
  tickets,
  tell: () => {},
  confirm: async () => ({ let: true }),
})
const bound = await server.listen()
const origin = `http://${bound.find((one) => one.startsWith('127.0.0.1')) ?? ''}`
try {
  const state = await paired(made, origin, tickets)
  await mkdir(dir, { recursive: true })
  const sizes = ['phone', 'duo-large-up', 'desk'].map((name) =>
    SIZES.find((one) => one.name === name),
  )
  for (const size of sizes) {
    const context = await contextOf(made, size as Size, true, state)
    const page = await context.newPage()
    await page.goto(`${origin}${path}`)
    await page.waitForSelector('.side .sb, .list, .screen', { state: 'attached', timeout: 10_000 })
    await page.waitForTimeout(800)
    if (press !== '') {
      await page.click(press)
      await page.waitForTimeout(900)
    }
    if (scrollTo !== '')
      await page.evaluate(
        `document.querySelector(${JSON.stringify(scrollTo)})?.scrollIntoView({ block: 'start' })`,
      )
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(dir, `${label}-${size?.name}.png`) })
    await context.close()
  }
} finally {
  await made.close()
  await server.close()
  await rm(home, { recursive: true, force: true })
}
