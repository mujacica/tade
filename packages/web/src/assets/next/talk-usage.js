// How much of every account is used, beside the conversation with Tade: a ring
// for each limit with its figures in words, then the tokens each model used.
// Limits are an account's and never a model's, so the two are two lists.
//
// Read after the first visit (`talk.js`). What it says is pure
// (`test/desk-usage.test.ts`); the drawing is below it.

import { tokensSaid } from '../call-words.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { shortClockOf, whenSaid } from '../figures.js'
import { icon } from '../icons.js'
import { limitsOf } from './folds.js'
import { accountsSaid } from './foot.js'
import { HOME, pathOf } from './place.js'
import { agoSaid } from './words.js'

const USAGE_KEY = 'tade.next.usage'
/** Where there is room for it beside the conversation (`talk-usage.css`): open there until folded. */
const BESIDE = '(min-width: 901px)'

/** Whether it is open: as this device left it, else open where it stands beside the words. */
export function usageOpen(beside) {
  try {
    const kept = globalThis.localStorage?.getItem(USAGE_KEY)
    if (kept === 'open' || kept === 'folded') return kept === 'open'
  } catch {
    // A browser that keeps nothing: as it starts.
  }
  return beside
}

export function keepUsage(open) {
  try {
    globalThis.localStorage?.setItem(USAGE_KEY, open ? 'open' : 'folded')
  } catch {
    // Not kept: it holds until the page closes.
  }
}

/** Since when the tokens are counted: the machine's midnight, on this device's clock. */
export function sinceSaid(at, now) {
  if (at === null || at === undefined) return ''
  const today = new Date(at).toDateString() === new Date(now).toDateString()
  return today ? `since ${shortClockOf(at)} today` : `since ${whenSaid(at, now)}`
}

/** Everything it draws. Accounts by name, so one never moves as it fills. */
export function usageView(store, now) {
  const limits = limitsOf(store)
  const accounts = accountsSaid(limits, now)
  const at = new Map(limits.map((one, n) => [one.key, n]))
  const known = accounts.filter((one) => one.known)
  const quiet = accounts.length - known.length
  const [first] = known
  const most = first?.parts.reduce((a, b) => ((b.used ?? -1) > (a.used ?? -1) ? b : a))
  const models = store.models
  const rows = [
    ...(models?.rows ?? []).map((one) => ({
      key: one.model ?? '',
      name: one.model ?? 'Model not recorded',
      tokens: one.tokens,
    })),
    ...(models?.others
      ? [
          {
            key: '\u001fothers',
            name: `${models.others.models} more ${models.others.models === 1 ? 'model' : 'models'}`,
            tokens: models.others.tokens,
          },
        ]
      : []),
  ]
  const top = Math.max(1, ...rows.map((one) => one.tokens))
  const since = sinceSaid(store.fresh?.spendSince, now)
  return {
    accounts: accounts
      .map((one) => {
        const limit = limits[at.get(one.key)]
        const ago = agoSaid(limit.at, now)
        return {
          ...one,
          note:
            limit.remembered && ago !== '' ? `reported ${ago}${ago === 'now' ? '' : ' ago'}` : '',
        }
      })
      .sort((a, b) => at.get(a.key) - at.get(b.key)),
    models: rows.map((one) => ({
      ...one,
      said: `${tokensSaid(one.tokens)} tokens`,
      share: (one.tokens / top) * 100,
    })),
    period: `Tokens by model${since === '' ? '' : `, ${since}`}`,
    none:
      rows.length > 0
        ? ''
        : models === undefined
          ? 'This machine does not say.'
          : models === null
            ? 'Not read yet.'
            : 'None used yet.',
    // What it says folded: the fullest limit, and how many accounts have said nothing.
    folded: [
      most === undefined ? '' : `fullest is ${first.name}, ${most.label} ${most.said}`,
      quiet === 0 ? '' : `${quiet} not reported`,
    ]
      .filter((one) => one !== '')
      .join(' · '),
  }
}

/** One element of a ring, in the sprite's namespace (`icons.js`): no file here spells a URL. */
const svg = (tag, attrs) => {
  const space = document.querySelector('svg.sprite')?.namespaceURI ?? null
  const node =
    space === null ? document.createElement('span') : document.createElementNS(space, tag)
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value))
  return node
}

const circle = (klass) => svg('circle', { class: klass, cx: 18, cy: 18, r: 15, pathLength: 100 })

/** A ring: the whole, and the share used from the top round. What it says is beside it. */
const ring = () =>
  into(
    svg('svg', { class: 'us-ring', viewBox: '0 0 36 36', 'aria-hidden': 'true' }),
    circle('us-whole'),
    circle('us-used'),
  )

function limitNode() {
  const words = into(
    el('span', { class: 'us-words' }),
    into(el('span', { class: 'us-share' }), el('b'), el('span')),
    el('span', { class: 'us-reset' }),
  )
  return into(el('li', { class: 'us-limit' }), ring(), words)
}

function limitIn(node, one) {
  const [drawn, words] = node.children
  const klass = `us-limit is-${one.tone}`
  if (node.className !== klass) node.className = klass
  const dash = `${Math.min(100, one.used ?? 0)} 100`
  const used = drawn.lastChild
  if (used.getAttribute('stroke-dasharray') !== dash) used.setAttribute('stroke-dasharray', dash)
  const [share, reset] = words.children
  textIn(share.firstChild, one.label)
  textIn(share.lastChild, ` ${one.said}`)
  textIn(reset, one.resets)
}

export function usagePanel() {
  const node = el('section', { class: 'usage', attrs: { 'aria-label': 'Usage' } })
  const folded = el('span', { class: 'us-folded' })
  const head = into(
    el('button', { class: 'us-h', attrs: { type: 'button', 'aria-controls': 'usage-body' } }),
    icon('chevron'),
    el('span', { class: 'us-title', text: 'Usage' }),
    folded,
  )
  const accounts = el('ul', { class: 'us-accounts' })
  const nobody = el('p', { class: 'us-none', text: 'No accounts said here.' })
  const period = el('h3')
  const models = el('ul', { class: 'us-models' })
  const none = el('p', { class: 'quiet' })
  const all = el('a', {
    class: 'us-all',
    text: 'All usage and money',
    attrs: { href: pathOf({ ...HOME, view: 'usage' }) },
  })
  const body = into(
    el('div', {
      class: 'us-body',
      attrs: {
        id: 'usage-body',
        tabindex: '0',
        role: 'region',
        'aria-label': 'Every account and model',
      },
    }),
    into(el('div'), accounts, nobody),
    into(el('div', { class: 'us-by-model' }), period, models, none, all),
  )
  into(node, head, body)
  let open = usageOpen(globalThis.matchMedia?.(BESIDE).matches === true)
  const fold = () => {
    head.setAttribute('aria-expanded', open ? 'true' : 'false')
    classOn(node, 'is-open', open)
    body.hidden = !open
    folded.hidden = open
  }
  head.addEventListener('click', () => {
    open = !open
    keepUsage(open)
    fold()
  })
  fold()
  return {
    node,
    update(store, now) {
      const view = usageView(store, now)
      textIn(folded, view.folded)
      keyed(
        accounts,
        view.accounts,
        (one) => one.key,
        () =>
          into(
            el('li', { class: 'us-account' }),
            into(el('div', { class: 'us-who' }), el('b'), el('span')),
            el('ul', { class: 'us-limits' }),
            el('p', { class: 'us-none' }),
          ),
        (item, one) => {
          const [who, limits, quiet] = item.children
          textIn(who.firstChild, one.name)
          textIn(who.lastChild, one.note)
          keyed(limits, one.known ? one.parts : [], (part) => part.label, limitNode, limitIn)
          limits.hidden = !one.known
          quiet.hidden = one.known
          textIn(quiet, one.known ? '' : one.parts[0].said.replace(/^n/, 'N'))
          if (item.title !== one.why) item.title = one.why
        },
      )
      nobody.hidden = view.accounts.length > 0
      textIn(period, view.period)
      keyed(
        models,
        view.models,
        (one) => one.key,
        () =>
          into(
            el('li', { class: 'us-model' }),
            el('span', { class: 'us-name' }),
            el('span', { class: 'us-tokens' }),
            into(el('span', { class: 'us-bar', attrs: { 'aria-hidden': 'true' } }), el('i')),
          ),
        (item, one) => {
          const [name, tokens, bar] = item.children
          textIn(name, one.name)
          textIn(tokens, one.said)
          const width = `${one.share.toFixed(1)}%`
          if (bar.firstChild.style.width !== width) bar.firstChild.style.width = width
        },
      )
      models.hidden = view.models.length === 0
      none.hidden = view.none === ''
      textIn(none, view.none)
    },
  }
}
