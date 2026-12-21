import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { projector } from '../src/reading.ts'
import { webServer } from '../src/server.ts'
import { OFF } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { exitFor, said, sayReport, worstOf } from '../test/browser-plan.ts'
import { deskTalk } from '../test/desk-talk-world.ts'
import { deskAgent, deskInput } from '../test/desk-world.ts'
import { NOW } from '../test/fixtures.ts'
import { engine, findings, note, type Page, paired } from './desk-harness.ts'

// A device metrics override, not just a wide viewport: Chromium exposes the
// very same segment media queries and env() variables it does on a foldable.
// Run by hand with TADE_PLAYWRIGHT as in browser-desk.ts.
const RECT = `(selector) => {
  const node = document.querySelector(selector)
  const { left, top, right, bottom } = node.getBoundingClientRect()
  return { left, top, right, bottom }
}`
interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}
const rect = async (page: Page, selector: string) =>
  (await page.evaluate(`(${RECT})(${JSON.stringify(selector)})`)) as Rect

async function run() {
  const made = await engine()
  if (made === null) return
  const home = await mkdtemp(join(tmpdir(), 'tade-fold-'))
  const tickets = new Tickets()
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...OFF, enabled: true, port: 0, installing: true },
    readingFor: () => projector(deskInput({ talk: deskTalk() }), NOW, { agent: () => deskAgent() }),
    tickets,
    tell: () => {},
    confirm: async () => ({ let: true }),
  })
  try {
    const bound = await server.listen()
    const origin = `http://${bound.find((one) => one.startsWith('127.0.0.1'))}`
    const context = await made.newContext({
      storageState: await paired(made, origin, tickets),
      hasTouch: true,
      isMobile: true,
    })
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    async function fold(width: number, height: number, verticalHinge: boolean) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        screenWidth: width,
        screenHeight: height,
        deviceScaleFactor: 2,
        mobile: true,
        displayFeature: {
          orientation: verticalHinge ? 'vertical' : 'horizontal',
          offset: 320,
          maskLength: 24,
        },
        devicePosture: { type: 'folded' },
      })
    }
    await fold(810, 670, true)
    await page.goto(`${origin}/?v=agents&j=parcel-api&t=parcel-api/refill-limiter`)
    await page.waitForSelector('.side .ag')
    await page.waitForSelector('.pane .agent-bar')
    const list = await rect(page, '.side')
    const pane = await rect(page, '.pane')
    note(
      'segments',
      'agent @ spanned',
      list.right === 320 && pane.left === 344 && pane.right === 810,
      `list ends at ${list.right}; pane is ${pane.left}–${pane.right}`,
    )
    await fold(670, 810, false)
    const above = await rect(page, '.side')
    const below = await rect(page, '.pane')
    note(
      'rotation',
      'same agent @ stacked',
      above.bottom <= 320 && below.top === 344 && below.bottom === 810,
      `list ends at ${above.bottom}; pane is ${below.top}–${below.bottom}`,
    )
    await fold(690, 670, true)
    await page.goto(`${origin}/?t=parcel-api/refill-limiter`)
    await page.waitForSelector('.list .row')
    await page.waitForSelector('.pane .agent-bar')
    await page.evaluate(`{
      const style = document.documentElement.style
      style.setProperty('--sal', '18px')
      style.setProperty('--sar', '12px')
      style.setProperty('--sab', '20px')
    }`)
    const inbox = await rect(page, '.list')
    const thread = await rect(page, '.pane')
    note(
      'insets',
      'Inbox @ compact spanned',
      inbox.left === 18 &&
        inbox.right === 320 &&
        thread.left === 344 &&
        thread.right === 678 &&
        thread.bottom === 650,
      `Inbox is ${inbox.left}–${inbox.right}; thread is ${thread.left}–${thread.right}, ends at ${thread.bottom}`,
    )
    await page.click('.list .pick-press')
    const filter = await rect(page, '.over.filter[open]')
    note(
      'dialog',
      'Inbox filter @ spanned',
      filter.left >= 344 && filter.right <= 678,
      `filter is ${filter.left}–${filter.right}`,
    )
    await page.goto(`${origin}/?v=tade`)
    await page.waitForSelector('.talk-scroll .ti')
    const talk = await rect(page, '.tade')
    const beside = await rect(page, '.side')
    note(
      'segments',
      'Tade @ compact spanned',
      talk.left === 344 && talk.right === 690 && beside.right === 320,
      `list ends at ${beside.right}; conversation is ${talk.left}–${talk.right}`,
    )
    // An installed worker can serve the opening shell with no host, but the
    // authenticated view itself must not come up as if it were live.
    const controlled = await page.evaluate(`new Promise((resolve) => {
      const workers = navigator.serviceWorker
      if (workers?.controller) return resolve(true)
      const time = setTimeout(() => resolve(false), 5000)
      workers?.addEventListener('controllerchange', () => {
        clearTimeout(time)
        resolve(Boolean(workers.controller))
      }, { once: true })
    })`)
    if (controlled !== true) throw new Error('the worker did not take control of Away')
    await context.setOffline(true)
    await page.goto(origin)
    await page.waitForSelector('.outside')
    const offline = await rect(page, '.outside')
    note(
      'offline',
      'shell @ spanned',
      offline.left === 344 && offline.right === 690,
      `offline shell is ${offline.left}–${offline.right}`,
    )
  } finally {
    await made.close()
    await server.close()
    await rm(home, { recursive: true, force: true })
  }
}

try {
  await run()
} catch (problem) {
  findings.push({ check: 'fold', where: '—', verdict: 'fail', said: said(problem) })
}
console.log(sayReport(findings))
process.exitCode = exitFor(worstOf(findings))
