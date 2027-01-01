import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { type Node, type Program, parse } from 'acorn'
import { FRAMED_RULES, NOTES_SCRIPT } from './headers.ts'

// An `.html` document whose own scripts run, as it is served at an address of its own
// (`document-origin.ts`). What holds it in, each of which
// `scripts/browser-doc-scripts.ts` tries with and without, in Chromium and WebKit:
//
// - **Its policy**: nothing is loaded, sent or connected to, and it is sandboxed into an origin
//   that is nobody's. A window is refused, and so is leaving: the page round it frames this address
//   and no other (`runningAround`).
// - **WebRTC answers to no policy** but Chromium's `Connection-Allowlist`. So every script that may
//   run is named by its hash, and each begins by taking WebRTC out of the window it runs in
//   (`FIRST`) — one put in a fresh frame by the page included. `unsafe-inline` or a nonce, which
//   the page can read, would let a script without that line run there.
// - **WebKit connects for a `<link rel=preconnect>`** whatever the policy says. So no link is made:
//   the page's own are written out, and `WALLS` takes away the ways a script makes one; nor a frame,
//   which would be a window without `WALLS`. That half is a list and not a wall: it is as good as
//   the ways somebody thought of.
// - **WebKit keeps a frame in its page's process**, so a loop with no end would freeze Tade's page.
//   Each loop and function asks the time (`asking`), and one that held the page for `HELD_MS` is
//   stopped and says so.

/** How long a document's script may hold the page before it is stopped. */
export const HELD_MS = 3_000

/** The most scripts of one document that run: each is a hash in a header. */
const SCRIPTS_MOST = 200

/** What no running document has one of, each made a `<base>`, which its policy makes nothing of. */
const NEVER = ['link', 'meta', 'iframe', 'frame', 'object', 'embed']
const NEVER_TAG = new RegExp(`<(?:${NEVER.join('|')})(?=[\\s/>]|$)`, 'gi')

/** What a loop and a function ask, by a name no page would use. */
const ASK = '__tadeHeld'

/**
 * Before every script. `window` and no other name for it: a script can declare a function called
 * `globalThis`, which is there before its first line runs, and none called `window`.
 */
const FIRST = 'delete window.RTCPeerConnection;delete window.webkitRTCPeerConnection;'

interface Block extends Node {
  body: (Node & { directive?: string })[]
}

/**
 * What makes `asking`. Nothing outside it is named in it, because a running page is handed it too,
 * as its own words: what a page makes as it runs is read there as its scripts are here.
 */
const askingBy = (read: typeof parse, ask: string, first: string) => {
  const loops = /^(?:For|ForIn|ForOf|While|DoWhile)Statement$/
  const functions = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/
  /** Where a block's or a program's first statement after its directives begins. */
  const afterDirectives = (block: Block, from: number): number => {
    let at = from
    for (const one of block.body) {
      if (one.directive === undefined) break
      at = one.end
    }
    return at
  }
  return (code: string, module: boolean): string | null => {
    // One that names what it is asked by could answer for it.
    if (code.includes(ask)) return null
    const puts: { at: number; put: string }[] = []
    let program: Program
    try {
      program = read(code, {
        ecmaVersion: 'latest',
        sourceType: module ? 'module' : 'script',
        allowHashBang: false,
      })
    } catch {
      return null
    }
    // A module's own function is there before its first line, `window` included. Asked of a script
    // too, which could not declare one: its hash would let the same words run as a module.
    for (const one of program.body) {
      const is =
        one.type === 'ExportNamedDeclaration' || one.type === 'ExportDefaultDeclaration'
          ? one.declaration
          : one
      if (is?.type === 'FunctionDeclaration' && is.id?.name === 'window') return null
    }
    // A list and not a recursion: what a page nests is not how deep this goes.
    const todo: Node[] = [program]
    for (let node = todo.pop(); node !== undefined; node = todo.pop()) {
      const { body } = node as Node & { body?: Node }
      if (body !== undefined && loops.test(node.type))
        puts.push({ at: body.start, put: `{${ask}();` }, { at: body.end, put: '}' })
      else if (body !== undefined && functions.test(node.type)) {
        if (body.type === 'BlockStatement')
          puts.push({ at: afterDirectives(body as Block, body.start + 1), put: `;${ask}();` })
        else puts.push({ at: body.start, put: `(${ask}(),` }, { at: body.end, put: ')' })
      }
      for (const value of Object.values(node))
        for (const one of Array.isArray(value) ? value : [value])
          if (typeof one?.type === 'string' && typeof one.start === 'number') todo.push(one)
    }
    puts.push({ at: afterDirectives(program as Block, 0), put: `;${first}` })
    // Where two meet, what closes comes before what opens; the outer of two that open was found first.
    const order = puts.map((one, n) => ({ ...one, n, closes: /^[)}]/.test(one.put) ? 0 : 1 }))
    order.sort((a, b) => a.at - b.at || a.closes - b.closes || (a.closes ? a.n - b.n : b.n - a.n))
    let out = ''
    let from = 0
    for (const { at, put } of order) {
      out += code.slice(from, at) + put
      from = at
    }
    return out + code.slice(from)
  }
}

/**
 * A script with each of its loops and functions asking whether it has held the page too long, and
 * `FIRST` before it. Null where it is not one a browser would read, or where it could be running
 * without that line.
 */
export const asking = askingBy(parse, ASK, FIRST)

/** The same reader in the page, for what the page makes as it runs. */
const READER = `const reader = (() => { const exports = {}, module = {};
${readFileSync(createRequire(import.meta.url).resolve('acorn'), 'utf8')}
return exports })()
const asking = (${askingBy})(reader.parse, '${ASK}', '${FIRST}')`

/**
 * Ours, before anything of the page's. What it uses is taken before the page can change it, and it
 * calls nothing the page could put a method on.
 */
const WALLS = `${FIRST}(() => {
'use strict'
try {
const W = window, D = document, call = Reflect.apply, S = String.prototype
const find = S.indexOf, last = S.lastIndexOf, cut = S.slice, low = S.toLowerCase
const never = ${JSON.stringify(NEVER)}
const ends = ['', ' ', '\\n', '\\t', '\\f', '\\r', '/', '>', '<'], among = Array.prototype.includes
const local = (name) => call(low, call(cut, name, [call(last, name, [':']) + 1]), [])
const clean = (s) => {
  let out = '', from = 0, i = 0
  while ((i = call(find, s, ['<', i])) !== -1) {
    let end = ++i
    while (!call(among, ends, [call(cut, s, [end, end + 1])])) end++
    // XML may put a prefix before the name.
    if (call(among, never, [local(call(cut, s, [i, end]))])) {
      out += call(cut, s, [from, i]) + 'base'
      from = end
    }
  }
  return out + call(cut, s, [from])
}
// What a page makes as it runs is read first (\`asking\`), and then is the one thing let by here.
let ours = false
W.trustedTypes.createPolicy('default', {
  createHTML: (s) => clean(s),
  createScript: (s, _, where) => {
    if (ours || call(find, '' + where, ['ScriptElement']) !== -1) { ours = false; return s }
    return null
  },
})
${READER}
const evaluate = W.eval, Wrong = SyntaxError
const run = (code) => {
  const runs = asking(code, false)
  if (runs === null) throw new Wrong('Tade could not read this script')
  ours = true
  try { return evaluate(runs) } finally { ours = false }
}
W.eval = (code) => typeof code === 'string' ? run(code) : code
for (const [kind, one] of [['function', function () {}], ['async function', async function () {}], ['function*', function* () {}], ['async function*', async function* () {}]]) {
  const on = Object.getPrototypeOf(one)
  const made = function (...all) {
    const body = all.length === 0 ? '' : '' + all.pop()
    return run('(' + kind + ' anonymous(' + all.join() + '\\n) {\\n' + body + '\\n})')
  }
  Object.defineProperty(made, 'prototype', { value: on })
  Object.defineProperty(on, 'constructor', { value: made, writable: true, configurable: true })
  if (kind === 'function') W.Function = made
}
for (const name of ['setTimeout', 'setInterval']) {
  const was = W[name]
  W[name] = (does, ...more) => {
    if (typeof does !== 'function') { const code = '' + does; does = () => { run(code) } }
    return call(was, W, [does, ...more])
  }
}
const put = (on, name, made) => {
  const was = on[name]
  Object.defineProperty(on, name, { value: made(was), writable: true, configurable: true })
}
const allowed = (q) => call(among, never, [local(q)]) ? 'base' : q
put(Document.prototype, 'createElement', (was) => function createElement(n, o) { return call(was, this, [allowed('' + n), o]) })
for (const [on, name] of [[Document.prototype, 'createElementNS'], [DOMImplementation.prototype, 'createDocument']])
  put(on, name, (was) => function (ns, q, o) { return call(was, this, [ns, q === null ? q : allowed('' + q), o ?? null]) })
const named = Document.prototype.getElementsByTagNameNS, item = HTMLCollection.prototype.item, gone = Element.prototype.remove
put(DOMParser.prototype, 'parseFromString', (was) => function parseFromString(s, type) {
  type = '' + type
  const made = call(was, this, [s, type])
  if (type !== 'text/html')
    // A template too: what is in one is not found by looking through the document.
    for (let i = 0; i <= never.length; i++) {
      const all = call(named, made, ['http://www.w3.org/1999/xhtml', i < never.length ? never[i] : 'template'])
      for (let one; (one = call(item, all, [0])); ) call(gone, one, [])
    }
  return made
})
const beside = Element.prototype.insertAdjacentHTML
const write = () => function () {
  let s = ''
  for (let i = 0; i < arguments.length; i++) s += arguments[i]
  const by = D.currentScript
  if (by?.isConnected) call(beside, by, ['beforebegin', s])
  else if (D.body) call(beside, D.body, ['beforeend', s])
}
put(Document.prototype, 'write', write)
put(Document.prototype, 'writeln', write)
// Opening the page again would take every listener off it, ours with them.
const empty = Element.prototype.replaceChildren
put(Document.prototype, 'open', () => function open() { if (this === D && D.body) call(empty, D.body, []); return this })
put(Document.prototype, 'close', () => function close() {})
// A class of its own could be a frame's or a link's.
put(CustomElementRegistry.prototype, 'define', (was) => function define(name, made) { return call(was, this, [name, made]) })
// Its way back is Tade's page's too.
for (const name of ['back', 'forward', 'go']) put(History.prototype, name, () => function () {})
delete W.XSLTProcessor
const typed = ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'getHTML', 'createHTMLDocument']
for (const on of [Document, Document.prototype, Element.prototype, ShadowRoot.prototype])
  for (const name of Object.getOwnPropertyNames(on)) if (/html/i.test(name) && !typed.includes(name)) delete on[name]

let asked = 0, began = 0, over = false
const now = performance.now.bind(performance), turn = new MessageChannel(), next = turn.port2.postMessage.bind(turn.port2, 0)
turn.port1.onmessage = () => { began = 0 }
const look = () => {
  if (!over) {
    const at = now()
    if (began === 0) { began = at; return next() }
    if (at - began < ${HELD_MS}) return
    over = true
    top.postMessage({ tade: 'stuck', is: 0 }, '*')
  }
  throw new Error('Tade stopped this page: it did not let go')
}
Object.defineProperty(W, '${ASK}', { value: () => { asked = (asked + 1) & 63; if (over || asked === 0) look() } })

// A handler in an attribute has no hash: each is made one of the page's own.
const handlers = new Map()
const handler = (code) => {
  if (!handlers.has(code)) handlers.set(code, run('(function(event){with(document)with(this){' + code + '\\n}})'))
  return handlers.get(code)
}
const handle = (el) => {
  for (const { name, value } of [...(el.attributes ?? [])])
    if (/^on[a-z]+$/.test(name) && typeof el[name] !== 'function')
      try { el[name] = handler(value) } catch (err) { console.error(err) }
}
new MutationObserver((all) => {
  for (const one of all)
    if (one.type === 'attributes') {
      if (one.attributeName.startsWith('on') && one.target.hasAttribute(one.attributeName)) { one.target[one.attributeName] = null; handle(one.target) }
    } else for (const el of one.addedNodes) if (el.nodeType === 1) { handle(el); el.querySelectorAll('*').forEach(handle) }
}).observe(D, { childList: true, subtree: true, attributes: true })
// A link is never followed by the browser: WebKit connects to where one would open a window before
// it is refused. One inside the page goes there, unless the page's own listener says not to.
const matches = Element.prototype.matches, read = Element.prototype.getAttribute, path = Event.prototype.composedPath
const stop = Event.prototype.preventDefault, root = Node.prototype.getRootNode, later = W.setTimeout
const got = (on, name) => Object.getOwnPropertyDescriptor(on, name).get
const space = got(Element.prototype, 'namespaceURI'), typeOf = got(Event.prototype, 'type'), bubbles = got(Event.prototype, 'bubbles')
const again = Event.prototype.initEvent
// Anything in a formula can be a link, and what a <use> draws again is one that is not in the path.
const links = (el) => {
  try { return call(matches, el, ['a,area,use']) || call(space, el, []) === 'http://www.w3.org/1998/Math/MathML' } catch { return false }
}
const pressed = (e) => {
  const all = call(path, e, [])
  for (let i = 0; i < all.length; i++) {
    const one = all[i]
    if (one === D) return
    if (!links(one)) continue
    call(stop, e, [])
    let no = false
    Object.defineProperty(e, 'preventDefault', { value: () => { no = true } })
    Object.defineProperty(e, 'defaultPrevented', { get: () => no })
    const to = call(read, one, ['href']) ?? ''
    later(() => {
      if (no) return
      if (call(cut, to, [0, 1]) === '#') location.hash = to
      if (/^javascript:/i.test(to)) run(decodeURIComponent(call(cut, to, [11])))
    }, 0)
    return
  }
}
addEventListener('click', pressed, true)
addEventListener('auxclick', pressed, true)
// Pressed where the page is not, it would not come by here; nor would one in a shut shadow root.
const inside = (el) => { try { return call(root, el, [{ composed: true }]) === D } catch { return true } }
put(HTMLElement.prototype, 'click', (was) => function click() { if (inside(this)) call(was, this, []) })
put(EventTarget.prototype, 'dispatchEvent', (was) => function dispatchEvent(e) {
  const type = call(typeOf, e, [])
  if (type === 'click' || type === 'auxclick') {
    if (!inside(this ?? W)) return true
    // One that could not be stopped is made one that can.
    call(again, e, [type, call(bubbles, e, []), true])
  }
  return call(was, this ?? W, [e])
})
put(Element.prototype, 'attachShadow', (was) => function attachShadow(o) { return call(was, this, [{ ...o, mode: 'open' }]) })
} catch (err) {
  // A browser these cannot be put up in reads no further: nothing of the page's is run.
  top.postMessage({ tade: 'cannot', is: 0 }, '*')
  window.stop()
}
})();`

const hashOf = (script: string): string =>
  `'sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}'`

/** The types a browser runs, of those a document writes: absent or empty is one. */
const RUNS = /^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script|module|)$/i

/** One attribute of a start tag, or null where it has none. */
function attribute(attrs: string, name: string): string | null {
  const found = new RegExp(
    `(?:^|[\\s/"'])${name}(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]*))|(?=[\\s/>]|$))`,
    'i',
  ).exec(attrs)
  return found === null ? null : (found[1] ?? found[2] ?? found[3] ?? '')
}

/** A document that runs, and the policy it is served under. */
export interface Running {
  html: string
  policy: string
}

/**
 * A document made to run: its scripts each with what goes before it and its hash in the policy, and
 * ours first. Where this reads a page otherwise than a browser does, a script has no hash and does
 * not run.
 */
export function runningHtml(html: string, notes: boolean, framedBy: string): Running {
  const first = notes ? `${WALLS}\n${NOTES_SCRIPT}` : WALLS
  const hashes = [hashOf(first)]
  const made = html
    // Everywhere, inside a script too: where a tag begins is the browser's to say, not this line's.
    .replace(/\r\n?/g, '\n')
    .replace(NEVER_TAG, '<base')
    // A shadow root made by the page's own tags is an open one, as one a script makes is.
    .replace(
      /([\s/"'])shadowrootmode\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi,
      '$1shadowrootmode="open"',
    )
    .replace(
      /(<script(?=[\s/>])((?:"[^"]*"|'[^']*'|[^"'>])*)>)([\s\S]*?)(?=<\/script[\s/>])/gi,
      (all, open: string, attrs: string, code: string) => {
        const type = (attribute(attrs, 'type') ?? '').trim()
        if (attribute(attrs, 'src') !== null || !RUNS.test(type) || code.trim() === '') return all
        if (hashes.length > SCRIPTS_MOST) return all
        const runs = asking(code, /^module$/i.test(type))
        if (runs === null) return all
        hashes.push(hashOf(runs))
        return open + runs
      },
    )
  const at = /^\uFEFF?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(made)?.[0].length ?? 0
  return {
    html: `${made.slice(0, at)}<script>${first}</script>${made.slice(at)}`,
    policy: [
      FRAMED_RULES,
      `script-src ${[...new Set(hashes)].join(' ')} 'unsafe-eval'`,
      "worker-src 'none'",
      "require-trusted-types-for 'script'",
      'trusted-types default',
      `frame-ancestors ${framedBy}`,
      'sandbox allow-scripts',
    ].join('; '),
  }
}

/** The headers a running document is answered with, at its own address. */
export const runningHeaders = (policy: string): Record<string, string> => ({
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy': policy,
  // Chromium's own wall round everything a page connects with, WebRTC included.
  'connection-allowlist': '()',
  'x-dns-prefetch-control': 'off',
  'origin-agent-cluster': '?1',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), display-capture=()',
})

/**
 * The page round a running document, which is the away view's own and runs nothing: it frames that
 * one address, so the document can take its frame nowhere else.
 */
export function runningAround(at: string): Running {
  const origin = new URL(at).origin
  return {
    html: `<!doctype html><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block}</style><iframe sandbox="allow-scripts" src="${at}"></iframe>`,
    policy: `default-src 'none'; style-src 'unsafe-inline'; frame-src ${origin}; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
  }
}
