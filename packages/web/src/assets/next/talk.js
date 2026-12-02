// The conversation with Tade, whole: the screen, and on a wide one the column
// that is always there. It is one thing on the page, moved between the two by
// the stylesheet alone, so the place, the draft and what is open are the same.

import { afterAnswer, stopBody } from '../acts.js'
import { keyOf } from '../controls.js'
import { classOn, el, into, textIn } from '../dom.js'
import { ageSaid } from '../figures.js'
import { chatOf, omitted, talkOf } from '../store.js'
import { doingOf } from '../talk.js'
import { composerOf } from './composer.js'
import { button } from './make.js'
import { outboxOf } from './outbox.js'
import { itemsOf, wordsOf } from './talk-items.js'
import { linesOf } from './talk-lines.js'
import { rowsOf } from './talk-row.js'
import { vlistOf } from './vlist.js'

/** How near the top reads further back, in pixels. */
const NEAR = 1_200

export function talkScreen(ctx) {
  const node = el('section', { class: 'tade', attrs: { tabindex: '-1', 'aria-label': 'Tade' } })
  const head = el('header', { class: 'mh' })
  const back = button('', {
    kind: 'bare back',
    icon: 'back',
    label: 'Back to For you',
    does: () => ctx.screen('you'),
  })
  const sub = el('span', { class: 'sub' })
  into(head, back, el('h2', { text: 'Tade' }), sub)
  const scroll = el('div', {
    class: 'scroll talk-scroll',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'The conversation with Tade' },
  })
  const list = el('div', { class: 'tlist', attrs: { role: 'list' } })
  into(scroll, list)
  const latest = button('Newest', { kind: 'latest', icon: 'chevron', does: () => items.toFoot() })
  latest.hidden = true

  const lines = linesOf()
  let view = null
  let reading = false
  let failed = false
  let names = ''
  let byKey = new Map()
  let ticking = null
  /** The turn that was going at the last paint, so its end is said once. */
  let busy = false
  /** What the machine's clock last said, and when that was here. */
  let heard = { at: '', machine: 0, here: 0 }

  const outbox = outboxOf({
    ask: ctx.ask,
    sentence: ctx.sentence,
    rev: ctx.revOf,
    was: () => talkOf(ctx.store())?.rev ?? '',
    now: () => Date.now(),
    key: keyOf,
    later: (does, ms) => setTimeout(does, ms),
    unlater: (timer) => clearTimeout(timer),
    changed: () => ctx.paint(),
  })

  const composer = composerOf(ctx, {
    send(words, files) {
      outbox.send(words, files)
      items.toFoot()
    },
    async stop() {
      const talk = talkOf(ctx.store())
      const answer = await ctx.ask('POST', '/api/ask/stop', stopBody(talk, keyOf(), ctx.revOf()))
      const came = afterAnswer(answer, ctx.sentence(answer))
      return { ok: came.ok, said: came.said }
    },
  })

  const rows = rowsOf({
    ask: (words) => composer.put(words),
    again: (key) => outbox.again(key),
    change(key) {
      const one = outbox.take(key)
      if (one !== null) composer.put(one.words, one.files)
    },
    retry() {
      failed = false
      draw()
      void readBack()
    },
  })
  const items = vlistOf({
    scroll,
    node: list,
    create: rows.create,
    fill: (one, item) => rows.fill(one, item, drawing()),
    keeps: rows.keeps,
    guess: rows.guess,
    moved: () => {
      latest.hidden = items.pinned()
      void readBack()
    },
  })
  const drop = el('p', { class: 'drop-here', text: 'Drop it to add it to your message' })
  drop.hidden = true
  into(node, head, scroll, latest, composer.node, drop)

  const drawing = () => ({
    now: view.now,
    device: ctx.session()?.device ?? null,
    rows: view.rows,
    names,
    byKey,
    mine: talkOf(view.store)?.mine === true,
  })

  // ── reading back ──────────────────────────────────────────────────────────

  /** Read the page before, where somebody is near the top or something between is unread. */
  async function readBack() {
    if (reading || failed || view === null || scroll.clientHeight === 0) return
    const next = lines.next()
    if (next === null) return
    const gapShown = next.gap && list.querySelector('.ti-gap') !== null
    if (!gapShown && items.top() > NEAR) return
    reading = true
    const got = await ctx.ask('GET', `/api/chat?before=${encodeURIComponent(next.before)}`)
    reading = false
    if (got.status !== 200 || got.body?.v !== 1 || got.body.why === 'unread') failed = true
    else lines.older(got.body)
    draw()
  }

  // ── the paint ─────────────────────────────────────────────────────────────

  function all() {
    const talk = talkOf(view.store)
    const held = lines.all()
    const out = itemsOf(held, outbox.all(), lines.gap())
    if (failed)
      out.unshift({
        key: 'top',
        kind: 'top',
        said: 'What came before could not be read.',
        again: true,
      })
    else if (lines.earlier())
      out.unshift({ key: 'top', kind: 'top', said: 'Reading what came before…' })
    else if (held.length > 0)
      out.unshift({ key: 'top', kind: 'top', said: 'The conversation starts here.' })
    if (talk?.busy === true)
      out.push({ key: 'doing', kind: 'doing', said: doingNow(held, talk), took: tookSaid(talk) })
    else if (held.length === 0 && outbox.all().length === 0 && view.store.had)
      out.push({ key: 'none', kind: 'none' })
    return out
  }

  /** What it is at. A call in flight is the line above, whole, and is not said twice. */
  const doingNow = (held, talk) =>
    held.at(-1)?.outcome === 'running' ? 'Working…' : doingOf(held, talk)

  const tookSaid = (talk) => {
    if (talk.since === null || talk.since === undefined) return ''
    // The machine's own clock, moved on by this one's: the two are never the same.
    return ageSaid(talk.since, heard.machine + (Date.now() - heard.here)) ?? ''
  }

  function draw() {
    if (view === null) return
    items.update(all())
  }

  // Dropped anywhere on the conversation: the box has it.
  let over = 0
  const carries = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files')
  node.addEventListener('dragenter', (event) => {
    if (!carries(event)) return
    over += 1
    drop.hidden = false
  })
  node.addEventListener('dragover', (event) => {
    if (carries(event)) event.preventDefault()
  })
  node.addEventListener('dragleave', (event) => {
    if (!carries(event)) return
    over = Math.max(0, over - 1)
    drop.hidden = over === 0
  })
  node.addEventListener('drop', (event) => {
    over = 0
    drop.hidden = true
    if (!carries(event)) return
    event.preventDefault()
    composer.take([...event.dataTransfer.files])
  })
  // A message that is still only here would go with the page.
  globalThis.addEventListener('beforeunload', (event) => {
    if (outbox.unsent() || composer.typed()) event.preventDefault()
  })

  return {
    node,
    type: () => composer.focus(),
    /** The stream is back, or the page is looked at again. */
    back: () => {
      outbox.back()
      failed = false
    },
    /** Every line held, for Find: by its words, newest first. */
    findable(does) {
      return [...lines.all()].reverse().flatMap((line) => {
        const words = wordsOf(line)
        if (words === '') return []
        const name = line.kind === 'asked' ? 'You' : line.kind === 'tool' ? 'Step' : 'Tade'
        return [
          {
            key: `said:${line.id}`,
            name,
            said: '',
            group: 'Said',
            words,
            does: () => does(line.id),
          },
        ]
      })
    },
    /** Put one line on the screen, found by its words. */
    reveal(id) {
      const item = all().find(
        (one) => one.line?.id === id || one.calls?.some((call) => call.id === id),
      )
      if (item === undefined) return
      const row = items.reveal(item.key)
      row?.classList.add('is-found')
      setTimeout(() => row?.classList.remove('is-found'), 2_000)
    },
    /** `{ store, rows, now, on, live }`; `on` is whether it has the pane's place. */
    update(next) {
      view = next
      node.setAttribute('role', next.on ? 'main' : 'complementary')
      const talk = talkOf(next.store)
      const at = next.store.fresh?.at ?? ''
      if (at !== heard.at) heard = { at, machine: Date.parse(at) || next.now, here: Date.now() }
      const moreBefore = omitted(next.store, 'chat') > 0 || talk?.earlier === true
      lines.newest(chatOf(next.store), next.store.fresh?.epoch ?? null, moreBefore)
      outbox.seen(lines.all().slice(-200), ctx.session()?.device ?? null)
      names = next.rows.map((row) => `${row.key}:${row.name}`).join('|')
      byKey = new Map(next.rows.map((row) => [row.key, row]))
      textIn(sub, next.on ? '' : 'Always here')
      classOn(node, 'is-off', talk === null)
      composer.update(talk)
      draw()
      const now = talk?.busy === true
      if (busy && !now) ctx.announce('Tade answered.')
      busy = now
      if (now && ticking === null)
        ticking = setInterval(() => {
          if (document.visibilityState === 'visible') draw()
        }, 1_000)
      if (!now && ticking !== null) {
        clearInterval(ticking)
        ticking = null
      }
    },
  }
}
