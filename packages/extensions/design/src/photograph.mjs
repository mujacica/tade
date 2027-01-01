// One document drawn in the pinned browser at each size it is read at, its
// picture kept and what is on it measured (`measure.js`). A program of its own
// (`look.ts` runs it), so a page that hangs or takes the browser with it takes
// nothing of Tade's.
//
//   node photograph.mjs <playwright> <job as JSON>
//
// **What an agent wrote is drawn walled in**: every request the page makes is
// answered from here or refused (`walls.js`). Markdown
// is drawn by the away view's own template, so what is judged is what is read.

import { pathToFileURL } from 'node:url'
import { measure } from './measure.js'
import { answered, ORIGIN } from './walls.js'

/** How long a page may take to load and to settle, and how tall a picture of it may be. */
const LOAD_MS = 20_000
const TALLEST = 12_000

async function look(browser, job, size) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: 2,
    colorScheme: size.scheme,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    acceptDownloads: false,
  })
  try {
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      const answer =
        url.origin === ORIGIN ? await answered(job, decodeURIComponent(url.pathname)) : null
      await (answer === null ? route.abort() : route.fulfill(answer))
    })
    await context.routeWebSocket(/.*/, (socket) => socket.close())
    const page = await context.newPage()
    page.on('dialog', (dialog) => dialog.dismiss())
    await page.goto(`${ORIGIN}/`, { waitUntil: 'load', timeout: LOAD_MS })
    if (job.kind === 'markdown')
      await page.waitForSelector('html[data-drawn]', { state: 'attached', timeout: LOAD_MS })
    await page.evaluate(() => document.fonts.ready.then(() => true))
    await page.evaluate(() =>
      Promise.allSettled([...document.images].map((one) => one.decode())).then(() => 0),
    )
    const measured = await page.evaluate(
      `(${measure.toString()})(document.querySelector('.doc-read') ?? document.body)`,
    )
    if (size.shot) {
      const height = await page.evaluate(() => document.documentElement.scrollHeight)
      await page.screenshot({
        path: size.shot,
        fullPage: true,
        animations: 'disabled',
        clip: {
          x: 0,
          y: 0,
          width: size.width,
          height: Math.min(TALLEST, Math.max(size.height, height)),
        },
      })
    }
    return { ...measured, name: size.name, scheme: size.scheme }
  } finally {
    await context.close()
  }
}

const [, , playwright, said] = process.argv
const job = JSON.parse(said)
const { chromium } = await import(pathToFileURL(playwright).href)
const browser = await chromium.launch({ chromiumSandbox: true })
try {
  const out = []
  for (const size of job.sizes) out.push(await look(browser, job, size))
  process.stdout.write(JSON.stringify(out))
} finally {
  await browser.close()
}
