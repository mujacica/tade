import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// A page used and recorded, a frame at a time: `record.mjs <playwright> <job>`.
//
// The page's own clock stands still and is moved a thirtieth of a second for
// each frame, its animations with it, so the recording is smooth however slow
// the machine is, and the same one twice. The pointer is drawn in: a browser
// with no screen has none.

const [, , playwright, written] = process.argv
const job = JSON.parse(written)
const { chromium } = await import(pathToFileURL(playwright).href)

const FRAME = 1000 / 30
const POINTER =
  'position:fixed;width:26px;height:26px;z-index:2147483647;pointer-events:none;margin:-2px 0 0 -3px'

/** In the page: its animations moved on by a frame, and the pointer put where it is. */
function moved({ x, y, by, look }) {
  for (const one of document.getAnimations()) {
    if (one.playState === 'finished') continue
    if (one.tadeAt === undefined) {
      one.tadeAt = Number(one.currentTime) || 0
      one.pause()
    }
    one.tadeAt += by
    const end = one.effect?.getComputedTiming().endTime ?? Number.POSITIVE_INFINITY
    if (one.tadeAt >= end) one.finish()
    else one.currentTime = one.tadeAt
  }
  let hand = document.getElementById('tade-pointer')
  if (!hand) {
    const ns = 'http://www.w3.org/2000/svg'
    hand = document.createElementNS(ns, 'svg')
    hand.id = 'tade-pointer'
    hand.setAttribute('viewBox', '0 0 24 24')
    hand.setAttribute('aria-hidden', 'true')
    const arrow = document.createElementNS(ns, 'path')
    arrow.setAttribute('d', 'M3 2v17l4.5-4 3 7 3-1.3-3-6.7H17z')
    arrow.setAttribute('fill', '#17181c')
    arrow.setAttribute('stroke', '#fff')
    arrow.setAttribute('stroke-width', '1.5')
    hand.append(arrow)
    hand.style.cssText = look
    document.documentElement.append(hand)
  }
  hand.style.left = `${x}px`
  hand.style.top = `${y}px`
}

const browser = await chromium.launch()
let encoder = null
try {
  const context = await browser.newContext({
    viewport: { width: job.width, height: job.height },
    deviceScaleFactor: job.scale,
    colorScheme: job.scheme,
  })
  const page = await context.newPage()
  const start = new Date(job.clock)
  await page.clock.install({ time: start })
  await page.goto(job.url, { waitUntil: 'load', timeout: 60_000 })
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  await page.clock.pauseAt(new Date(start.getTime() + 60_000))

  encoder = spawn(
    job.ffmpeg,
    [
      ...['-hide_banner', '-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg'],
      ...['-framerate', '30', '-i', '-', '-c:v', 'libx264', '-preset', 'medium', '-crf', '14'],
      ...['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-g', '15', job.out],
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  )
  let trouble = ''
  encoder.stderr.on('data', (text) => {
    trouble += text
  })
  // A pipe that broke is said with the encoder's own end.
  encoder.stdin.on('error', (err) => {
    trouble += String(err)
  })
  let over = null
  const ended = new Promise((done) => {
    encoder.on('error', (err) => done(err))
    encoder.on('close', (code) =>
      done(code === 0 ? null : new Error(`the recording could not be written: ${trouble}`)),
    )
  }).then((err) => {
    over = { err }
  })

  let frames = 0
  let owed = 0
  let at = { x: job.width * 0.7, y: job.height * 0.75 }
  const draw = async () => {
    // Whole milliseconds, with what is left over carried: a minute of thirtieths is a minute.
    owed += FRAME
    const ms = Math.floor(owed)
    owed -= ms
    await page.clock.runFor(ms)
    await page.evaluate(moved, { ...at, by: FRAME, look: POINTER })
    const shot = await page.screenshot({ type: 'jpeg', quality: 95, scale: 'device' })
    if (over) throw over.err ?? new Error('the recording ended early')
    if (!encoder.stdin.write(shot))
      await Promise.race([new Promise((done) => encoder.stdin.once('drain', done)), ended])
    frames++
  }
  const wait = async (seconds) => {
    for (let n = Math.round(seconds * 30); n > 0; n--) await draw()
  }
  /** The pointer brought to a place, slower at both ends. */
  const point = async (to) => {
    const from = at
    for (let n = 1; n <= 18; n++) {
      const t = n / 18
      const by = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2
      at = { x: from.x + (to.x - from.x) * by, y: from.y + (to.y - from.y) * by }
      await page.mouse.move(at.x, at.y)
      await draw()
    }
  }

  /** Each thing that can be done, once the pointer is where it is done. */
  const DOES = {
    click: () => page.mouse.click(at.x, at.y),
    type: async (step) => {
      await page.mouse.click(at.x, at.y)
      for (const letter of step.text ?? '') {
        await page.keyboard.type(letter)
        await wait(2 / 30)
      }
    },
    press: (step) => page.keyboard.press(step.text ?? 'Enter'),
    scroll: async (step) => {
      for (let n = 0; n < 30; n++) {
        await page.mouse.wheel(0, (step.by ?? 400) / 30)
        await draw()
      }
    },
  }

  const steps = []
  await wait(0.5)
  for (const [n, step] of job.steps.entries()) {
    const from = frames / 30
    try {
      let box = null
      if (step.at) {
        // A step at two things is a mistake to hear about, not the first of them.
        const target = page.locator(step.at)
        await target.scrollIntoViewIfNeeded({ timeout: 10_000 })
        box = await target.boundingBox({ timeout: 10_000 })
        if (!box) throw new Error('it is not seen on the page')
        const y = Math.min(box.y + box.height / 2, job.height - 20)
        if (step.do !== 'box') await point({ x: box.x + box.width / 2, y })
      }
      const acted = frames / 30
      await DOES[step.do]?.(step)
      await wait(step.hold ?? 0.8)
      if (step.still)
        await page.screenshot({ path: `${job.stem}-${step.still}.png`, scale: 'device' })
      const sizes = box && [box.x, box.y, box.width, box.height]
      steps.push({
        do: step.do,
        ...(step.at ? { at: step.at } : {}),
        from: Number(from.toFixed(2)),
        acted: Number(acted.toFixed(2)),
        to: Number((frames / 30).toFixed(2)),
        ...(sizes ? { box: sizes.map((one) => Math.round(one * job.scale)) } : {}),
      })
    } catch (err) {
      throw new Error(`step ${n + 1}, ${step.do} ${step.at ?? ''}: ${err.message}`)
    }
  }
  encoder.stdin.end()
  await ended
  if (over.err) throw over.err
  const size = [job.width * job.scale, job.height * job.scale]
  const said = { url: job.url, size, seconds: frames / 30, steps }
  writeFileSync(`${job.stem}.json`, `${JSON.stringify(said, null, 2)}\n`)
  process.stdout.write(JSON.stringify(said))
} catch (err) {
  encoder?.kill()
  process.stderr.write(err instanceof Error ? err.message : String(err))
  process.exitCode = 1
} finally {
  await browser.close()
}
