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
import { exitFor, sayReport, worstOf } from '../test/browser-plan.ts'
import { PLAIN } from '../test/desk-plain-world.ts'
import { deskAgent, deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import {
  contextOf,
  engine,
  findings,
  note,
  paired,
  SCRATCH,
  SIZES,
  type Size,
} from './desk-harness.ts'

// The Agents side's sections pressed in a real browser, and what reaches the machine: an
// automation's ‖, its menu's Run now, Rename… and Remove, New automation from Every… and Watch…, and an
// old Automations, Branches or Proposed work address landing in its new home. By hand, never in CI:
//   node scripts/browser-side-press.ts

const asked: Record<string, unknown>[] = []
const acting = Object.fromEntries([
  ['unlocked', () => true],
  ...VERBS.map(({ name }) => [
    name,
    (call: { was: string }) => {
      asked.push({ verb: name, ...call })
      return Promise.resolve({ did: true, rev: call.was, said: `${name}: done.` })
    },
  ]),
]) as unknown as WebActing

async function run(): Promise<void> {
  const made = await engine()
  if (made === null) return
  await mkdir(SCRATCH, { recursive: true })
  const home = await mkdtemp(join(SCRATCH, 'tade-side-press-'))
  const tickets = new Tickets()
  const held = new Map<string, ReturnType<typeof projector>>()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, acting: true, talking: true, installing: false },
    acting,
    // The schedules page's New automation, which Every… and Watch… read for its asks and revision.
    plain: { read: async (page, wanted) => PLAIN[page](wanted) },
    readingFor: (reach: Reach) => {
      const one =
        held.get(reach.device) ?? projector(deskInput({ reach }), NOW, { agent: () => deskAgent() })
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
    for (const size of [SIZES[0], SIZES[6]] as Size[]) {
      const context = await contextOf(made, size, true, state)
      const page = await context.newPage()
      const at = async (path: string) => {
        await page.goto(`${origin}${path}`)
        await page.waitForSelector('.side .sb, .list', { state: 'attached', timeout: 10_000 })
        await page.waitForTimeout(600)
        return new URL(page.url()).search
      }
      const where = size.name
      for (const [old, now] of [
        ['?v=schedules&at=parcel-api', '?v=agents&j=parcel-api&s=automations'],
        ['?v=branches&at=parcel-api', '?v=agents&j=parcel-api&s=git'],
        ['?v=proposals', ''],
      ] as const)
        note('old address', `${old} @ ${where}`, (await at(`/${old}`)) === now, page.url())
      await at('/?v=agents&j=parcel-api&s=automations')
      const open = Boolean(
        await page.evaluate(
          `document.querySelector('[data-section=automations] .c-list')?.checkVisibility() === true`,
        ),
      )
      note('opened by the address', where, open, 'AUTOMATIONS is open')
      const row = '[data-section=automations] .c-list li:nth-child(1)'
      asked.length = 0
      await page.click(`${row} .side-row-more`)
      await page.waitForTimeout(500)
      await page.click('dialog.agent-actions[open] .action-row:has-text("Run now")')
      await page.waitForTimeout(500)
      const ran = asked.at(-1) ?? {}
      note('run now', where, ran.verb === 'timer' && ran.change === 'run', JSON.stringify(ran))
      await page.click(`${row} .side-row-more`)
      await page.waitForTimeout(500)
      await page.click('dialog.agent-actions[open] .action-row:has-text("Pause")')
      await page.waitForTimeout(500)
      const paused = asked.at(-1) ?? {}
      note(
        'pause',
        where,
        paused.verb === 'clock' && paused.change === 'pause',
        JSON.stringify(paused),
      )
      await page.click(`${row} .side-row-more`)
      await page.waitForTimeout(500)
      await page.click('dialog.agent-actions[open] .action-row:has-text("Rename")')
      await page.waitForTimeout(500)
      await page.fill('dialog.wmenu[open] input', 'Nightly look')
      await page.click('dialog.wmenu[open] button[type=submit]')
      await page.waitForTimeout(500)
      const renamed = asked.at(-1) ?? {}
      note(
        'rename',
        where,
        renamed.verb === 'timer' && renamed.change === 'rename' && renamed.name === 'Nightly look',
        JSON.stringify(renamed),
      )
      // Watch…: New automation over the side, `watch` already chosen, sent as `schedule` with what was filled in.
      await page.click('[data-section=automations] .c-new button:has-text("Watch")')
      await page.waitForSelector('dialog.wmenu[open] .c-form', { timeout: 5_000 })
      const chose = await page.evaluate(
        "document.querySelector('dialog.wmenu[open] [name=does]')?.value ?? ''",
      )
      await page.fill('dialog.wmenu[open] [name=name]', 'New errors')
      await page.fill('dialog.wmenu[open] [name=words]', 'sentry.new-errors')
      await page.click('dialog.wmenu[open] button[type=submit]')
      await page.waitForTimeout(500)
      const scheduled = asked.at(-1) ?? {}
      note(
        'new automation',
        where,
        chose === 'watch' &&
          scheduled.verb === 'schedule' &&
          scheduled.project === 'parcel-api' &&
          scheduled.does === 'watch' &&
          scheduled.name === 'New errors' &&
          scheduled.when === 'day 09:00',
        JSON.stringify(scheduled),
      )
      const zero = await page.evaluate(
        `[...document.querySelectorAll('.side .sb-n')].map((one) => one.textContent).filter((one) => one === '0').length`,
      )
      note('no zero', where, zero === 0, `${zero} headings say 0`)
      await context.close()
    }
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

await run().catch((problem) => note('side press', '—', false, String(problem)))
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
