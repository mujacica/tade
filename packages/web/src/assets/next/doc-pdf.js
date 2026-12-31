// A PDF drawn as pictures of its pages, by pdf.js (`packages/web/vendor/pdfjs`), fetched the first
// time one is opened. It runs on the page's own thread: a worker of its own would need the page's
// policy to let a second script address through (`headers.ts`, Trusted Types), and it does not.
// A page is drawn once it is near being seen, so a long one costs what is looked at.

import { classOn, el } from '../dom.js'

const FROM = '/assets/vendor/'
let library = null

async function reader() {
  library ??= (async () => {
    try {
      const [lib, worker] = await Promise.all([
        import(`${FROM}pdf.min.mjs`),
        import(`${FROM}pdf.worker.min.mjs`),
      ])
      globalThis.pdfjsWorker = worker
      return lib
    } catch (err) {
      // One that could not be fetched is asked for again the next time.
      library = null
      throw err
    }
  })()
  return library
}

/** The longest side of a page's picture, in pixels: past it a phone's canvas is refused. */
const SIDE_MOST = 4_096

/**
 * Draw one in `node`: `{ pages }`, how many it has. Throws where it cannot be read. `stopped()` says
 * another document was opened meanwhile.
 */
export async function pdfIn(node, bytes, { scroll, stopped, broke }) {
  const lib = await reader()
  const task = lib.getDocument({
    data: bytes,
    useWasm: false,
    useWorkerFetch: false,
    isOffscreenCanvasSupported: false,
    enableXfa: false,
    verbosity: 0,
  })
  const pdf = await task.promise
  if (stopped()) {
    void task.destroy()
    return { pages: 0, close: () => {} }
  }
  const first = (await pdf.getPage(1)).getViewport({ scale: 1 })
  const sheets = Array.from({ length: pdf.numPages }, (_, n) => {
    const canvas = el('canvas', {
      class: 'doc-sheet',
      attrs: { role: 'img', 'aria-label': `Page ${n + 1} of ${pdf.numPages}` },
    })
    // Its room is held before it is drawn, so what is below does not move.
    canvas.width = Math.round(first.width)
    canvas.height = Math.round(first.height)
    canvas.tadePage = n + 1
    return canvas
  })
  async function draw(canvas) {
    const page = await pdf.getPage(canvas.tadePage)
    const own = page.getViewport({ scale: 1 })
    const wide = canvas.clientWidth || own.width
    const scale = Math.min(
      (wide / own.width) * Math.min(globalThis.devicePixelRatio || 1, 2),
      SIDE_MOST / Math.max(own.width, own.height),
    )
    const viewport = page.getViewport({ scale })
    canvas.width = Math.round(viewport.width)
    canvas.height = Math.round(viewport.height)
    await page.render({ canvas, viewport }).promise
    classOn(canvas, 'is-drawn', true)
    page.cleanup()
  }
  const seen = new IntersectionObserver(
    (all) => {
      for (const one of all) {
        if (!one.isIntersecting) continue
        seen.unobserve(one.target)
        draw(one.target).catch((err) => {
          if (!stopped()) broke(err)
        })
      }
    },
    { root: scroll, rootMargin: '800px' },
  )
  node.replaceChildren(...sheets)
  for (const one of sheets) seen.observe(one)
  return {
    pages: pdf.numPages,
    close() {
      seen.disconnect()
      void task.destroy()
    },
  }
}
