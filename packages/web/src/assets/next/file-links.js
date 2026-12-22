// Paths the person's own device was shown, made into presses where they name
// something it can read (Amir, 22 Dec: "make them clickable etc for the docs I
// can read"). The machine says where files open (`GET /api/open/roots`: an open
// project's checkout, a task's worktree, a project's documents in Tade's home);
// a path under one of them, with no sensitive name in it, becomes a link that
// opens it in the page (`file-view.js`, read on the first press). Anything else
// stays the words it was. The machine asks all of it again, links followed,
// when the file is asked for (`web-opened.ts`): this only says what to offer.
//
// Pure but for `linkPaths`, which only wraps text nodes it was handed.

import { el } from '../dom.js'
import { afterMarkdown } from '../markdown.js'

/** Names never offered: `opened.ts`'s `SENSITIVE`, held equal by `test/opened.test.ts`. */
export const SENSITIVE = [
  /^\.env(\..*)?$/i,
  /\.env$/i,
  /^env$/i,
  /^\.(ssh|gnupg|aws|azure|kube|docker|git)$/i,
  /^\.(netrc|npmrc|pypirc|pgpass|git-credentials)$/i,
  /^id_[a-z0-9]+(\.pub)?$/i,
  /\.(pem|key|p12|pfx|jks|keystore|kdbx|asc|gpg)$/i,
  /^credentials?(\..*)?$/i,
  /^secrets?(\..*)?$/i,
  /^config\.yaml$/i,
]

/** Whether any name in a path is one never opened. */
export const sensitive = (path) =>
  path
    .split('/')
    .filter((one) => one !== '')
    .some((name) => SENSITIVE.some((rule) => rule.test(name)))

/** The root a path opens under, or null: `opened.ts`'s `opensAt`, the same rule. */
export function opensAt(path, roots) {
  if (sensitive(path)) return null
  if (path.split('/').some((one) => one === '..' || one === '.')) return null
  let best = null
  for (const root of roots) {
    const at = root.at.replace(/\/+$/, '')
    if (!path.startsWith(`${at}/`) || path.length === at.length + 1) continue
    if (root.documents) {
      const rest = path.slice(at.length + 1).split('/')
      if (rest.length < 3 || rest[1] !== 'documents') continue
    }
    if (best === null || at.length > best.at.length) best = root
  }
  return best
}

/** A path in some words: `~/…` or `/…`, its sentence's punctuation left off. */
const PATH = /(?<![\w.~/-])(~\/|\/)[^\s"'`<>()[\]{}|,;]+/g

/** The paths in some words that open, with where each is: `[{ from, to, path }]`. */
export function pathsIn(text, roots) {
  if (roots.length === 0) return []
  const found = []
  for (const match of text.matchAll(PATH)) {
    // A line number after it is not the file's: `a.ts:12`.
    const path = match[0].replace(/[.:!?]+$/, '').replace(/:\d+(:\d+)?$/, '')
    if (path.endsWith('/') || opensAt(path, roots) === null) continue
    found.push({ from: match.index, to: match.index + path.length, path })
  }
  return found
}

let held = []

/** Where files open, as the machine said: none until it did, and none where it does not. */
export const openRoots = () => held

/** Ask the machine once where files open, and link what is drawn already. */
export async function readRoots(ask) {
  const answer = await ask('GET', '/api/open/roots')
  const roots = answer.status === 200 ? answer.body?.roots : null
  held = Array.isArray(roots) ? roots.filter((one) => typeof one?.at === 'string') : []
  if (held.length > 0) for (const node of document.querySelectorAll('.ui-md')) linkPaths(node)
}

/**
 * Every path that opens in a node's words made a link, in place: text nodes
 * only, never inside a code block or a link already, so nothing else moves.
 */
export function linkPaths(node) {
  if (held.length === 0) return
  const texts = []
  const walk = (one) => {
    for (const child of one.childNodes) {
      if (child.nodeType === 3) texts.push(child)
      else if (child.nodeType === 1 && !['A', 'PRE', 'BUTTON'].includes(child.tagName)) walk(child)
    }
  }
  walk(node)
  for (const text of texts) {
    const words = text.nodeValue ?? ''
    const found = pathsIn(words, held)
    if (found.length === 0) continue
    const parts = []
    let at = 0
    for (const one of found) {
      if (one.from > at) parts.push(document.createTextNode(words.slice(at, one.from)))
      parts.push(fileLink(one.path))
      at = one.to
    }
    if (at < words.length) parts.push(document.createTextNode(words.slice(at)))
    text.replaceWith(...parts)
  }
}

/** One path as a press: the page's own address, so a new tab still has nothing to go to. */
function fileLink(path) {
  return el('a', {
    class: 'file-link',
    text: path,
    attrs: { href: '#', 'data-path': path, title: `Open ${path}` },
  })
}

/** Open a path's file when one of its links is pressed, anywhere on the page. */
export function wireFileLinks(ctx) {
  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('a.file-link')
    if (link === null || link === undefined) return
    event.preventDefault()
    const path = link.getAttribute('data-path') ?? ''
    void import('./file-view.js').then((made) => made.openFile(ctx, path, link))
  })
}

/** Paths this machine shows its owner's devices, linked wherever markdown draws them, and opened. */
export function fileLinksOn(ctx) {
  afterMarkdown(linkPaths)
  wireFileLinks(ctx)
  void readRoots(ctx.ask)
}
