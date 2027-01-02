// The Inbox catching the person's eye when something new waits on them: a
// pulse on the Inbox as it arrives that then settles to steady violet, the
// count in the tab's title and on its icon, and a notification where they
// allowed this browser to show them. The away view and the Server desk both
// fold what waits through here, so the two say it alike.
//
// **What waits is the machine's word** (`waitingItems`, carried as
// `snapshot.inbox` on the away view and as the glance's rows on the desk), and
// **when it asks for the eye is the one rule every surface keeps**
// (`inbox-attention.js`, core's `inboxAttention` said without its types): a
// pulse as something new arrives, a softer one every few minutes it goes
// unseen, a notification only for an arrival, and nothing while the Inbox is
// in front of you. Pure but for the three effects at the bottom, which are
// handed what to do.

import { ARRIVAL_MS, inboxAttention, inboxPulseAt, REMINDER_MS } from './inbox-attention.js'

/** The most titles a notification names; more are counted. */
const NAMED = 3

// A copy of `noticed.ts`'s table and status rule: a served asset cannot import
// a `.ts` file. `attention-client.test.ts` holds every word and the reminder
// and unknown fallbacks to the server original; change both together.
const NOTICE_STATUS = {
  done: 'Finished',
  approval: 'Approve',
  asked: 'Question',
  document: 'Decide',
  blocked: 'Stopped',
  stuck: 'Failed',
  red: 'Failed',
  held: 'Held',
  proposal: 'Proposal',
  request: 'Request',
  guest: 'Comments',
  replied: 'Reply',
  reminder: 'Reminder',
  unknown: 'Unknown',
}

function noticeStatus(kind, key = '', fallback = 'unknown') {
  const named = key.startsWith('reminder:') ? 'reminder' : kind
  return NOTICE_STATUS[named] ?? NOTICE_STATUS[fallback] ?? NOTICE_STATUS.unknown
}

/** The fields held between looks and handed to a notification. */
const kept = (one) => ({
  key: one.key,
  title: one.title,
  ...(one.kind === undefined ? {} : { kind: one.kind }),
})

/**
 * Where the attention stands after a look: what is held for the next, whether
 * the Inbox pulses and until when, and what to notify. `at` is this device's
 * clock, used only to end a pulse it started. An item is `{ key, title, kind? }`,
 * and its `rev`, `seen` and `owner` where the page knows them (else unseen and
 * yours). `looking`: the Inbox is in front of you, so nothing moves.
 */
export function attentionAfter(held, items, at, { looking = false, level = 'full' } = {}) {
  const step = inboxAttention(held?.state ?? null, {
    items: items.map((one) => ({ rev: '', seen: false, owner: 'person', ...one })),
    now: at,
    looking,
    level,
  })
  const pulse = inboxPulseAt(step.next, at)
  const kind = step.next.pulse?.kind ?? null
  const until =
    step.next.pulse === null
      ? 0
      : step.next.pulse.at + (kind === 'arrival' ? ARRIVAL_MS : REMINDER_MS)
  return {
    state: step.next,
    items: items.map(kept),
    until,
    pulsing: pulse !== null,
    kind: pulse?.kind ?? null,
    came: step.ring.map(kept),
  }
}

/** The tab's title: `(3) Tade` while anything waits, `Tade` while nothing does. */
export const titleSaid = (n, name = 'Tade') => (n > 0 ? `(${n > 99 ? '99+' : n}) ${name}` : name)

/** What a notification says of what came: its title and body, or null for nothing. */
export function noticeOf(came) {
  if (came.length === 0) return null
  const first = came[0]
  const lead = `[${noticeStatus(first?.kind ?? '', first?.key ?? '')}] `
  const named = came.slice(0, NAMED).map((one) => one.title)
  const more = came.length - named.length
  return {
    title: came.length === 1 ? 'Tade needs you' : `Tade needs you: ${came.length} things`,
    body: `${lead}${named.join(', ')}${more > 0 ? `, and ${more} more` : ''}`,
    // One notification for the Inbox, replaced by the next rather than piled up.
    tag: 'tade-inbox',
  }
}

/**
 * The icon with the count on it, as an SVG data address: Tade's mark, and the
 * count on a violet disc in its corner, as the rail's badge. None for nothing.
 */
const SVG_NS = ['http:', '//www.w3.org/2000/svg'].join('')

export function iconWith(n) {
  if (n <= 0) return null
  const said = n > 99 ? '99' : String(n)
  const size = said.length > 1 ? 11 : 13
  // The SVG namespace, spelt in two halves: it is a name, never an address anybody reaches.
  const svg =
    `<svg xmlns="${SVG_NS}" viewBox="0 0 32 32">` +
    '<rect width="32" height="32" rx="6" fill="#1c1c1c"/>' +
    '<rect x="16" y="4" width="10" height="10" fill="#ffaf00"/>' +
    '<rect x="6" y="14" width="10" height="10" fill="#ffaf00"/>' +
    '<circle cx="22" cy="22" r="10" fill="#d787d7"/>' +
    `<text x="22" y="22" dy="0.35em" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="${size}" fill="#121212">${said}</text>` +
    '</svg>'
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

// ── The effects ───────────────────────────────────────────────────────────────

/**
 * The tab's title, the app's badge and the icon, written only when the count
 * changed. `base` is the icon the page links when nothing waits.
 */
export function countShown(n, base, doc = document, nav = globalThis.navigator) {
  const title = titleSaid(n)
  if (doc.title !== title) doc.title = title
  if (n > 0) void nav?.setAppBadge?.(n)?.catch?.(() => {})
  else void nav?.clearAppBadge?.()?.catch?.(() => {})
  let link = doc.querySelector('link[rel="icon"]')
  if (link === null) {
    link = doc.createElement('link')
    link.setAttribute('rel', 'icon')
    doc.head?.append(link)
  }
  const href = iconWith(n) ?? base
  if (link.getAttribute('href') !== href) link.setAttribute('href', href)
}

/**
 * A notification for what came, through the page's own worker, where the
 * person already allowed it. Never asks: asking is a press in Settings. Not
 * while the page is in front of them, where the pulse is the news, and not on
 * a device the machine already pushes to. A failure to show one is the
 * browser's to say: it is thrown to whoever called, who says it.
 */
export async function notify(came, doc = document) {
  const notice = noticeOf(came)
  if (notice === null) return false
  if (typeof Notification !== 'function' || Notification.permission !== 'granted') return false
  if (doc.visibilityState === 'visible' && doc.hasFocus?.() === true) return false
  const reg = await globalThis.navigator?.serviceWorker?.getRegistration?.('/')
  if (reg === undefined || reg === null) return false
  // A device the machine pushes to is told by the machine (`noticed.ts`): never twice.
  if ((await reg.pushManager?.getSubscription?.()) ?? null) return false
  await reg.showNotification(notice.title, {
    body: notice.body,
    tag: notice.tag,
    renotify: true,
    icon: '/assets/icon-192.png',
    badge: '/assets/icon-192.png',
    data: { url: '/' },
  })
  return true
}
