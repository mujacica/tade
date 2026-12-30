// Usage and money's board, drawn above Usage's parts on a plain screen (`plain-screen.js`).

import { el, into } from '../dom.js'
import { HOME, pathOf } from './place.js'

// Usage and money's board: the figures the machine already said, drawn as tiles,
// a chart, a ranking, the token split, the agents and the at-list card
// (`web-plain-usage.ts`). Nothing is counted here, and it is built again only
// when what it says changed. Its rules are in Settings' sheet, linked with it.

const h = (tag, klass, ...kids) => into(el(tag, { class: klass }), ...kids)
const t = (tag, text, klass) => el(tag, { text, class: klass })
const wide = (node, name, share) => {
  node.style.setProperty(name, `${Math.round(share * 1000) / 10}%`)
  return node
}

export function usageBoard() {
  const node = h('div', 'ub')
  const range = h('nav', 'ub-seg')
  let open = false
  let is = ''
  let last = null

  const seg = (nav, list, view) => {
    nav.hidden = list.length < 2
    nav.replaceChildren(
      ...list.map((one) => {
        const link = t('a', one.words, one.on ? 'on' : '')
        link.setAttribute('href', pathOf({ ...HOME, view, at: one.at }))
        return link
      }),
    )
    return nav
  }
  const card = (klass, title, sub, ...kids) =>
    h('section', `ub-card ${klass}`, h('header', '', t('h3', title), sub), ...kids)
  const facts = (list) =>
    h('dl', 'ub-facts', ...list.map((one) => h('div', '', t('dt', one.name), t('dd', one.figure))))
  const row = (one) =>
    h(
      'li',
      `ub-row${one.key === 'other' ? ' is-other' : ''}`,
      t('span', one.name, 'ub-name'),
      h('span', 'ub-meter', wide(el('i'), '--w', Math.max(0.005, one.bar))),
      t('span', one.figure),
      t('span', one.percent, 'quiet'),
      t('span', one.cost, one.tone === 'quiet' ? 'quiet' : ''),
    )

  function draw(page, view) {
    const b = page.usage
    if (b.nothing !== '') return node.replaceChildren(t('p', b.nothing, 'quiet'))
    const r = b.ranked
    const all = t('button', open ? 'Show fewer' : `Show all ${r.rows.length}`, 'ub-all')
    all.addEventListener('click', () => {
      open = !open
      draw(page, view)
    })
    all.hidden = r.other === null
    const plans = [...b.plans, { name: '', said: b.swap, tone: 'quiet' }].filter((one) => one.said)
    const bars = h(
      'div',
      `ub-bars${b.chart.bars.length > 14 ? ' is-many' : ''}`,
      ...b.chart.bars.map((one) =>
        h('div', '', t('small', one.figure), wide(el('i'), '--h', one.share), t('span', one.label)),
      ),
    )
    node.replaceChildren(
      h(
        'div',
        'ub-tiles',
        ...b.tiles.map((one) =>
          h('div', '', t('span', one.word), t('b', one.figure), t('small', one.more)),
        ),
      ),
      h(
        'ul',
        'ub-plans',
        ...plans.map((one) => h('li', `is-${one.tone}`, t('b', one.name), one.said)),
      ),
      card(
        'ub-chart',
        b.chart.title,
        t('span', b.chart.said, 'quiet'),
        h(
          'div',
          'ub-plot',
          h('div', 'ub-axis', ...b.chart.axis.map((one) => t('span', one))),
          bars,
        ),
      ),
      card(
        '',
        r.title,
        seg(h('nav', 'ub-seg'), page.by, view),
        t('p', r.led, 'quiet'),
        h(
          'ul',
          'ub-rows',
          ...(open ? r.rows : r.rows.slice(0, r.shown)).map(row),
          ...(open || !r.other ? [] : [row(r.other)]),
        ),
        all,
      ),
      h(
        'div',
        'ub-low',
        card(
          'ub-split',
          'Tokens',
          '',
          h(
            'div',
            'ub-stack',
            ...b.split.map((one) => wide(el('i'), '--w', Math.max(0.004, one.share))),
          ),
          facts(b.split),
          h(
            'div',
            'ub-cost',
            h('p', '', t('span', b.cost.name), t('b', b.cost.figure)),
            ...b.cost.lines.map((one) => h('p', `is-${one.tone}`, t('span', one.name), one.figure)),
            t('small', b.cost.said, 'quiet'),
          ),
        ),
        card('', 'Agents', '', facts(b.agents)),
      ),
    )
  }

  return {
    node,
    range,
    update(page, place) {
      node.hidden = range.hidden = page.usage === undefined
      // Its screen takes the pane's width and says its name once (`settings.css`).
      node.closest?.('.plain-screen')?.classList.toggle('is-usage', !node.hidden)
      if (node.hidden) return
      seg(range, page.tabs, place.view)
      const now = JSON.stringify([page.usage, page.by])
      if (now === is && last === place.view) return
      is = now
      last = place.view
      draw(page, place.view)
    },
  }
}
