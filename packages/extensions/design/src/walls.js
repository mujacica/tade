import { readFile, realpath } from 'node:fs/promises'
import { extname, join, sep } from 'node:path'

// What a page being photographed is answered with (`photograph.mjs`), and
// everything else refused: the document, the away view's own template where it
// is Markdown, and pictures out of its own folder with every link followed.
// **An agent wrote the page**, so its script may run and may reach nothing.

export const ORIGIN = 'http://document.invalid'
const TYPES = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}
/** As an opened page is walled: its own script and styles, and nothing loaded. */
export const WALLS =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'"
const SHELL = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark">
<link rel="stylesheet" href="/assets/next/desk.css"><link rel="stylesheet" href="/assets/next/share.css">
<link rel="stylesheet" href="/assets/next/doc-page.css"><script type="module" src="/draw.js"></script></head>
<body><main class="shared"><section class="shared-doc"></section></main></body></html>`

const DRAW = `import { docPage } from '/assets/next/doc-page.js'
const { words, look } = await (await fetch('/job')).json()
const pages = document.createElement('div'); pages.className = 'doc-pages'
const piece = document.createElement('div'); piece.className = 'ui-md'; pages.append(piece)
const page = docPage(pages)
document.querySelector('.shared-doc').append(page.node)
page.words(piece, words); page.draw(); page.house(look)
for (const said of piece.querySelectorAll('[data-picture]')) {
  const box = document.createElement('span'); box.className = 'doc-picture'
  const img = document.createElement('img'); img.alt = said.textContent
  img.src = new URL(said.getAttribute('data-picture'), '${ORIGIN}/beside/')
  box.append(img); said.replaceWith(box)
}
document.documentElement.dataset.drawn = 'yes'`

const inside = async (folder, asked) => {
  const [root, real] = await Promise.all([realpath(folder), realpath(join(folder, asked))])
  // biome-ignore lint/plugin: a page's own script, which imports nothing of Tade's; both are real paths
  return real.startsWith(root + sep) ? real : null
}

/** What the page is answered with for one address, or null to refuse it. */
export async function answered(job, path) {
  if (path === '/')
    return job.kind === 'markdown'
      ? { body: SHELL, contentType: 'text/html' }
      : {
          body: await readFile(job.file),
          contentType: 'text/html; charset=utf-8',
          headers: { 'content-security-policy': WALLS },
        }
  if (job.kind !== 'markdown') return null
  if (path === '/draw.js') return { body: DRAW, contentType: TYPES['.js'] }
  if (path === '/job')
    return {
      body: JSON.stringify({ words: await readFile(job.file, 'utf8'), look: job.look }),
      contentType: 'application/json',
    }
  const [, where, rest] = /^\/(assets|beside)\/(.+)$/.exec(path) ?? []
  const type = TYPES[extname(path).toLowerCase()]
  if (where === undefined || type === undefined) return null
  const file = await inside(where === 'assets' ? job.assets : job.folder, rest).catch((err) => {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null
    throw err
  })
  return file === null ? null : { body: await readFile(file), contentType: type }
}
