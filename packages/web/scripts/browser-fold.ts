import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
import { until } from './browser-until.ts'
import { engine, findings, note, type Page, paired, shots } from './desk-harness.ts'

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
interface TalkGeometry {
  panel: Rect | null
  head: Rect | null
  scroll: Rect | null
  composer: Rect | null
  messages: number
  width: number
  height: number
}
const TALK_GEOMETRY = `(() => {
  const box = (selector) => {
    const node = document.querySelector(selector)
    if (!node?.checkVisibility()) return null
    const { left, top, right, bottom } = node.getBoundingClientRect()
    return { left, top, right, bottom }
  }
  return {
    panel: box('.tade'),
    head: box('.tade > .mh'),
    scroll: box('.talk-scroll'),
    composer: box('.talk-dock'),
    messages: [...document.querySelectorAll('.talk-scroll .ti')].filter((one) =>
      one.checkVisibility() && one.getBoundingClientRect().height > 0).length,
    width: innerWidth,
    height: innerHeight,
  }
})()`
interface KeyboardGeometry {
  top: number
  bodyTop: number
  bodyHeight: number
  bodyPosition: string
  htmlOverflow: string
  panel: Rect | null
  composer: Rect | null
  messages: number
  scrollY: number
  viewHeight: number
  offsetTop: number
  innerHeight: number
  root: string
  room: string
  roomTop: string
  bodyCssHeight: string
  bodyCssTop: string
}
const KEYBOARD_GEOMETRY = `(() => {
  const box = (selector) => {
    const node = document.querySelector(selector)
    if (!node?.checkVisibility()) return null
    const { left, top, right, bottom } = node.getBoundingClientRect()
    return { left, top, right, bottom }
  }
  const body = document.body
  const frame = body.getBoundingClientRect()
  return {
    top: document.querySelector('.top').getBoundingClientRect().top,
    bodyTop: frame.top,
    bodyHeight: frame.height,
    bodyPosition: getComputedStyle(body).position,
    htmlOverflow: getComputedStyle(document.documentElement).overflow,
    panel: box('.tade'),
    composer: box('.talk-dock'),
    messages: [...document.querySelectorAll('.talk-scroll .ti')].filter((one) =>
      one.checkVisibility() && one.getBoundingClientRect().height > 0).length,
    scrollY,
    viewHeight: visualViewport.height,
    offsetTop: visualViewport.offsetTop,
    innerHeight,
    root: document.documentElement.className,
    room: document.documentElement.style.getPropertyValue('--room'),
    roomTop: document.documentElement.style.getPropertyValue('--room-top'),
    bodyCssHeight: getComputedStyle(body).height,
    bodyCssTop: getComputedStyle(body).top,
  }
})()`
const rect = async (page: Page, selector: string) =>
  (await page.evaluate(`(${RECT})(${JSON.stringify(selector)})`)) as Rect

async function run() {
  const made = await engine()
  if (made === null) return
  if (shots !== null) await mkdir(shots, { recursive: true })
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
    const shot = async (name: string) => {
      if (shots === null) return
      const { data } = (await cdp.send('Page.captureScreenshot', { format: 'png' })) as {
        data: string
      }
      await writeFile(join(shots, `${name}.png`), Buffer.from(data, 'base64'))
    }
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
      // The screens' own 64px rail stands inside the 810px metrics override.
      list.right === 320 && pane.left === 344 && pane.right === 810 - 64,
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
      // A foldable's screens stand down the right, however narrow it is.
      talk.left === 344 && talk.right === 690 - 64 && beside.right === 320,
      `list ends at ${beside.right}; conversation is ${talk.left}–${talk.right}`,
    )

    // Keep the folded state as well as the page: a rotation must not leave the
    // conversation at the height of the line it was folded to.
    await page.evaluate(`localStorage.setItem('tade.next.sizes', JSON.stringify({ folded: true }))`)
    await page.reload()
    await page.waitForSelector('.talk-scroll .ti')

    // Amir turned his Duo on Tade's page: the conversation keeps the page, without
    // a second head beside the navigation's Tade tab. Cross the phone/segmented
    // breakpoint in both directions, waiting for the layout itself rather than a fixed sleep.
    const duo = async (width: number, height: number, upright: boolean) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        screenWidth: width,
        screenHeight: height,
        deviceScaleFactor: 2,
        mobile: true,
        displayFeature: {
          orientation: upright ? 'horizontal' : 'vertical',
          offset: 475,
          maskLength: 0,
        },
        devicePosture: { type: 'folded' },
      })
      const query = upright
        ? '(vertical-viewport-segments: 2), (spanning: single-fold-horizontal)'
        : '(horizontal-viewport-segments: 2), (spanning: single-fold-vertical)'
      await until(
        page,
        `matchMedia(${JSON.stringify(query)}).matches &&
         document.documentElement.classList.contains('rail-right') &&
         document.documentElement.classList.contains('nav-tade')`,
      )
    }
    const measured = async (name: string) => {
      const seen = (await page.evaluate(TALK_GEOMETRY)) as TalkGeometry
      const okay =
        seen.panel !== null &&
        seen.head === null &&
        seen.scroll !== null &&
        seen.composer !== null &&
        seen.messages > 0 &&
        seen.panel.bottom - seen.panel.top >= seen.height * 0.4 &&
        seen.scroll.bottom - seen.scroll.top >= seen.height * 0.2 &&
        Math.abs(seen.composer.bottom - seen.panel.bottom) <= 1
      note('rotation', `Tade @ ${name}`, okay, JSON.stringify(seen))
      await shot(`tade-duo-${name}`)
    }
    const turned = async (name: string, width: number, height: number, upright: boolean) => {
      await duo(width, height, upright)
      await measured(name)
    }
    await turned('upright', 669, 951, true)
    await turned('sideways', 951, 669, false)
    await turned('upright-again', 669, 951, true)

    // The same crossing with no viewport segments: a resize, not a fold event.
    const resized = async (name: string, width: number, height: number) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        screenWidth: width,
        screenHeight: height,
        deviceScaleFactor: 2,
        mobile: true,
        devicePosture: { type: 'continuous' },
      })
      await until(
        page,
        `innerWidth === ${width} && innerHeight === ${height} &&
         matchMedia('(max-width: 720px)').matches === ${width <= 720}`,
      )
      await measured(name)
    }
    await resized('resize-sideways', 951, 669)
    await resized('resize-upright', 669, 951)
    await resized('resize-sideways-again', 951, 669)
    await fold(690, 670, true)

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

    // iOS sometimes scrolls the layout page to reveal the focused composer,
    // and rotation and keyboard events can arrive in either order. Replace the
    // viewport before the next boot, then vary both while typing and closing.
    await context.setOffline(false)
    await context.addInitScript({
      content: `(() => {
        const full = innerHeight
        class View extends EventTarget { height = full; scale = 1; offsetTop = 0 }
        const view = new View()
        Object.defineProperty(window, 'visualViewport', { configurable: true, value: view })
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: full, writable: true })
        window.__scrollY = 0
        Object.defineProperty(window, 'scrollY', { configurable: true, get: () => window.__scrollY })
        window.scrollTo = (_x, y) => { window.__scrollY = y; if (y === 0) view.offsetTop = 0 }
        window.__view = view
      })()`,
    })
    const metrics = async (width: number, height: number) =>
      cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        screenWidth: width,
        screenHeight: height,
        deviceScaleFactor: 2,
        mobile: true,
        devicePosture: { type: 'continuous' },
      })
    const view = async (height: number, offset: number, event: string, inner: number) =>
      page.evaluate(`(() => {
        innerHeight = ${inner}
        window.__view.height = ${height}
        window.__view.offsetTop = ${offset}
        window.__scrollY = ${offset}
        window.__view.dispatchEvent(new Event(${JSON.stringify(event)}))
      })()`)
    const keyboardOkay = (seen: KeyboardGeometry) =>
      seen.top === 0 &&
      seen.bodyTop === 0 &&
      seen.bodyPosition === 'fixed' &&
      seen.htmlOverflow === 'hidden' &&
      Math.abs(seen.bodyHeight - seen.viewHeight) <= 1 &&
      seen.panel !== null &&
      seen.composer !== null &&
      seen.messages > 0 &&
      seen.panel.bottom - seen.panel.top >= seen.viewHeight * 0.35 &&
      seen.panel.bottom <= seen.viewHeight + 1 &&
      Math.abs(seen.composer.bottom - seen.panel.bottom) <= 1 &&
      seen.scrollY === 0
    const UP = `document.documentElement.classList.contains('keyboard-up') &&
      Number.parseFloat(document.documentElement.style.getPropertyValue('--room')) === Math.round(visualViewport.height) &&
      scrollY === 0 && visualViewport.offsetTop === 0`
    const DOWN = `!document.documentElement.classList.contains('keyboard-up') &&
      document.documentElement.style.getPropertyValue('--room') === '' &&
      scrollY === 0 && visualViewport.offsetTop === 0`
    await metrics(669, 951)
    await page.goto(`${origin}/?v=tade`)
    await page.waitForSelector('.talk-scroll .ti')
    for (const [orientation, width, full] of [
      ['upright', 669, 951],
      ['sideways', 951, 669],
    ] as const) {
      let current: { width: number; full: number } = { width, full }
      for (let iteration = 0; iteration < 6; iteration += 1) {
        await metrics(current.width, current.full)
        await view(current.full, 0, 'resize', current.full)
        await until(
          page,
          `innerWidth === ${current.width} && innerHeight === ${current.full} && ${DOWN}`,
        )
        if (iteration === 0) await shot(`keyboard-${orientation}-before`)
        await page.click('.talk-dock textarea')
        const open = Math.round(current.full * 0.55)
        const offset = [40, 0, 96, 24, 72, 128][iteration] ?? 0
        const inner = iteration % 3 === 0 ? current.full : open
        const first = iteration % 2 === 0 ? 'resize' : 'scroll'
        const second = first === 'resize' ? 'scroll' : 'resize'
        await view(open, offset, first, inner)
        if (iteration % 2 === 1) await page.waitForTimeout(60)
        await view(open, offset, second, inner)
        await until(page, UP)
        await page.fill('.talk-dock textarea', `${orientation} keyboard iteration ${iteration}`)

        let rotated = false
        if (iteration === 2) {
          const next = current.width === 669 ? { width: 951, full: 669 } : { width: 669, full: 951 }
          await metrics(next.width, next.full)
          current = next
          rotated = true
          const turned = Math.round(current.full * 0.55)
          await view(turned, 72, 'scroll', turned)
          await page.waitForTimeout(60)
          await view(turned, 72, 'resize', turned)
          await until(page, `innerWidth === ${current.width} && ${UP}`)
          await shot(`keyboard-${orientation}-rotation`)
        }
        const typing = (await page.evaluate(KEYBOARD_GEOMETRY)) as KeyboardGeometry
        note(
          'keyboard',
          `${orientation} typing ${iteration}`,
          keyboardOkay(typing),
          JSON.stringify(typing),
        )
        if (iteration === 0) await shot(`keyboard-${orientation}-typing`)

        await page.evaluate(`document.activeElement?.blur()`)
        const stale = iteration % 2 === 0 ? 80 : 0
        await view(current.full, stale, first, current.full)
        if (iteration % 2 === 1) await page.waitForTimeout(60)
        await view(current.full, stale, second, current.full)
        await until(page, DOWN)
        const closed = (await page.evaluate(KEYBOARD_GEOMETRY)) as KeyboardGeometry
        note(
          'keyboard',
          `${orientation} closed ${iteration}`,
          keyboardOkay(closed),
          JSON.stringify(closed),
        )
        if (iteration === 0) await shot(`keyboard-${orientation}-after`)

        if (rotated) {
          current = { width, full }
          await metrics(current.width, current.full)
          await view(current.full, 0, 'resize', current.full)
          await until(
            page,
            `innerWidth === ${current.width} && innerHeight === ${current.full} && ${DOWN}`,
          )
        }
      }
    }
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
