// The headers every answer carries, and the content policy that is the backstop
// under all of it.
//
// Pure: what kind of answer this is in, the header pairs out. One function, so
// there is no route that forgot one — the server writes these before it writes
// anything else, including before a refusal, because a refusal is a page a
// browser renders too.
//
// **The policy is `default-src 'none'` and it is deliberately total.** The page
// may load its own scripts, its own stylesheet, its own images and nothing
// else: no CDN, no webfont, no analytics, no remote source map, and
// `connect-src 'self'` means no `fetch`, socket or beacon reaches anywhere but
// this machine. The page renders text a person typed, text an agent wrote and
// text from a forge, so the useful question is not "is this page trustworthy"
// but "what can script on it reach if it gets there". **Not "nothing else"**:
// no content policy governs a navigation (`location = …` carries what it likes
// in a URL) or WebRTC, so script that got here could still send something out.
// What stands against that is script never getting here — no HTML sink in the
// page at all, and Trusted Types below so a browser refuses one if it appears.
//
// `manifest-src` and `worker-src` are the two the installed shell needs, and
// both are `'self'`: the manifest is a file out of this folder and the worker
// is served from the root of this origin. Neither widens what the page can
// reach — `connect-src` is still this machine and nothing else, and a worker
// inherits it.
//
// `form-action 'none'` is not a leftover: there is no HTML form in the design.
// Everything is `fetch` with JSON and a token, so a form post is not a shape
// the page has — which is also the thing that makes a cross-site form post
// useless against it.

/** The content policy, as one header value. */
export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  // **Written out rather than left to the fallback chain.** A service worker
  // is governed by `worker-src`, which falls back to `child-src`, then to
  // `script-src`, then to `default-src` — so `script-src 'self'` does allow
  // one today. A policy whose most load-bearing script survives by a
  // three-step fallback is a policy somebody has to remember the chain of, and
  // the failure mode is a registration the browser refuses with nothing on the
  // page able to say why.
  "worker-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  // A film that is a document, and its captions (`document film`).
  "media-src 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  // One frame: a document an agent wrote as a page, answered with `FRAMED_CSP`. Said here too, so a
  // link pressed inside it can take the frame nowhere but this machine.
  "frame-src 'self'",
  "object-src 'none'",
  // **Trusted Types: every script sink refuses a string.** Nothing in the page
  // writes `innerHTML` or a script's `src`, so this costs nothing, and the day
  // something does a browser that keeps Trusted Types refuses it rather than
  // running what an agent wrote. The one policy is the worker's, which makes
  // `/sw.js` and nothing else (`install.js`'s `WORKER_POLICY`).
  "require-trusted-types-for 'script'",
  'trusted-types tade-worker',
].join('; ')

/**
 * What an `.html` document is drawn under, in the Desk's frame: its own styles and pictures written
 * into it, and nothing else — no script, no form, nothing loaded from anywhere, this machine included
 * — in an origin of its own (`sandbox`), so it can read nothing of the Desk's.
 */
export const FRAMED_RULES = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  'font-src data:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')
export const FRAMED_CSP = `${FRAMED_RULES}; frame-ancestors 'self'; sandbox`

/**
 * A framed document with its links out made to ask for a window of their own, which the sandbox
 * refuses: pressed by hand or by key they do nothing, where one followed in the frame would leave it
 * on the browser's error (`frame-src`). One to a part of the same page still goes there. Not what
 * keeps the page in: that is the policy.
 */
export const framedHtml = (html: string, nonce = ''): string => {
  const kept = html.replace(/<(a|area)(?=\s)(?![^>]*\shref\s*=\s*["']?#)/gi, '<$1 target="_blank"')
  if (nonce === '') return kept
  // A frame that may run our script may also follow a `<meta>` refresh, which one that runs none may
  // not. Each is made a `<link>` that links nothing: what else a page says in one is nothing here.
  const still = kept.replace(/<meta(?=[\s/>])/gi, '<link')
  // After its doctype: before it, a page is laid out as one that has none.
  const at = /^\uFEFF?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(still)?.[0].length ?? 0
  return `${still.slice(0, at)}<script nonce="${nonce}">${NOTES_SCRIPT}</script>${still.slice(at)}`
}

/**
 * What a framed document says to the Desk so its passages can be commented on (`doc-comments.js`):
 * the words selected in it, and how far down it is, which it is put back to where it is drawn again.
 * The Desk cannot look: the frame is an origin of its own. It is told nothing but where to scroll.
 * `top` is the Desk whether the document runs, in a page of its own (`runningAround`), or not.
 */
export const NOTES_SCRIPT = `(() => {
const say = (tade, is) => top.postMessage({ tade, is }, '*')
let due = 0
document.addEventListener('selectionchange', () => say('passage', String(getSelection())))
addEventListener('scroll', () => { due ||= setTimeout(() => { due = 0; say('at', scrollY) }, 200) }, { passive: true })
addEventListener('message', (e) => { if (e.source === top && e.data?.tade === 'to') scrollTo(0, e.data.is) })
addEventListener('load', () => say('ready', 0))
})()`

/**
 * The headers of a document drawn in the Desk's own frame. With a `nonce`, one made for this answer
 * alone, the script that carries it runs and nothing the document wrote does: a tag without it and
 * a handler in an attribute are refused as before.
 */
export const framedHeaders = (nonce = ''): Record<string, string> => ({
  ...headersFor('api', 'text/html; charset=utf-8'),
  'content-security-policy':
    nonce === ''
      ? FRAMED_CSP
      : `${FRAMED_RULES}; script-src 'nonce-${nonce}'; frame-ancestors 'self'; sandbox allow-scripts`,
  'x-frame-options': 'SAMEORIGIN',
})

/** What a page may ask the browser for: nothing, and on the Desk the microphone for dictation. */
function permissions(microphone: '' | 'self'): string {
  return `camera=(), microphone=(${microphone}), geolocation=()`
}

/**
 * The companions, on every answer.
 *
 * `no-referrer` because the pairing page has a ticket in its fragment and a
 * referrer is the one way a fragment has ever leaked; the two cross-origin
 * policies because a control room in somebody else's `window.opener` or
 * `<img>` is a control room they can probe; the permissions policy because
 * nothing here wants a camera or a location and saying so costs one header. The
 * microphone is the Desk's own document's alone (`hears`), where the browser's
 * speech recognition may dictate into a box (`next/mic.js`).
 */
export const COMPANIONS: Readonly<Record<string, string>> = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': permissions(''),
  /**
   * Nothing frames the Desk, and `frame-ancestors` above already
   * says so (`framedHeaders` is the one answer that is framed, by the Desk). This is here for the browser that does not read the policy, which
   * is the whole idea of a backstop having a backstop.
   */
  'x-frame-options': 'DENY',
}

/** What kind of answer, which decides only how it may be cached. */
export type Kind =
  /** A file out of `assets/`: revalidate always, 304 nearly always. */
  | 'asset'
  /** Anything under `/api`: never stored, without exception. */
  | 'api'
  /** The live stream: never stored, and never buffered on the way out. */
  | 'stream'
  /** A refusal. Cached like an API answer, whatever it was refusing. */
  | 'refusal'

/**
 * Every header for one answer.
 *
 * `no-store` on `/api` has no exception and no TTL worth the saving: what these
 * routes answer is what is happening in somebody's work, and a browser cache is
 * a copy of it on a disk nobody decided to put it on. Assets revalidate rather
 * than being immutable, because in Phases 1–3 there is no version in their
 * URLs and a stale script is a page that is subtly wrong with no way to say so.
 */
export function headersFor(
  kind: Kind,
  type: string,
  etag?: string,
  hears = false,
): Record<string, string> {
  const out: Record<string, string> = { ...COMPANIONS, 'content-type': type }
  if (hears) out['permissions-policy'] = permissions('self')
  if (kind === 'asset') {
    out['cache-control'] = 'no-cache'
    if (etag !== undefined) out.etag = etag
  } else {
    out['cache-control'] = 'no-store'
  }
  if (kind === 'stream') {
    // Two hints for a proxy somebody deliberately put in front of this — the
    // only kind there is, since `trusted_hosts` or the public name is how a
    // host gets to be one (`NEVER_TRUSTED` is the other half). A proxy that buffers a
    // response until it has a few hundred bytes turns a live stream into a
    // page that says nothing for a minute, which is indistinguishable from a
    // machine that went to sleep — and the freshness line's whole job is telling those
    // apart. Sent as hints and relied on by nothing: `STREAM_OPENING` pads
    // past the usual buffer, so the stream works through a proxy that ignores
    // both.
    out['x-accel-buffering'] = 'no'
    out.connection = 'keep-alive'
  }
  return out
}

/**
 * The headers that say what *not* to trust, as a list a test can read.
 *
 * Nothing here reads any of them, and that is the point. **A proxy may be in
 * front of this** — `tailscale serve` is the recommended way to give a phone
 * HTTPS — and it is *still* not read, because a forwarded header is only worth
 * anything if everything that can reach the port is the proxy, and nothing
 * here can know that. What a deliberate proxy gets instead is a deliberate
 * configuration: its name in `surfaces.web.trusted_hosts` or `public`, which
 * is what makes its host pass the allow-list and its `https` origin a trusted
 * one (`schemesFor`, `trusted`) — a setting only the person's own words reach
 * (`surfaces.web`, `asked` in `reach.ts`), not a header anybody on the network
 * can write. The client's address behind Caddy
 * is the PROXY header on a socket only Caddy can open (`proxied.ts`), which
 * comes before the request and so is nothing a client sends.
 *
 * Read one and four defences become whatever the attacker typed:
 * `X-Forwarded-For` is the rate limit and the journalled address;
 * `X-Forwarded-Host` walks through the `Host` allow-list, which is the
 * rebinding defence; `X-Forwarded-Proto` makes a plaintext session look
 * trusted enough to act.
 *
 * So the rule is "the socket and the `Host` header, and nothing else", and
 * `test/guard.test.ts` asserts no source file in this package so much as names
 * one of these.
 */
export const NEVER_TRUSTED = [
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-forwarded-port',
  'x-real-ip',
  'forwarded',
  // A tunnel's own spelling of the same thing. Named for the same reason: the
  // day somebody puts `cloudflared` in front of this, a header that was being
  // read would start carrying a stranger's claim about who they are.
  'cf-connecting-ip',
  'true-client-ip',
] as const
