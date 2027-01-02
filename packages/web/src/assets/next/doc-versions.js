// A document's older versions: one was kept each time it was handed over. The
// press that lists them, one of them read in the document's own place, and what
// changed between any two. Read when a document is first opened (`docs-pane.js`),
// and what compares them when two first are (`doc-diff.js`).

import { el, into, keyed, textIn } from '../dom.js'
import { actionList } from './agent-action-list.js'
import { docPath, drawnAs } from './docs.js'
import { askInTime } from './in-time.js'
import { button } from './make.js'
import { sheetRead } from './pane-later.js'
import { machineOf } from './place.js'
import { capital, whySaid } from './words.js'
import { momentSaid } from './work.js'

/** What is drawn by its words, so two of it can be compared. */
const WORDED = ['markdown', 'plain', 'page', 'table']
/** What the one there is now is called, where it was written since it was handed over. */
const NOW = 'As it is now'

/**
 * `parts`: `slot` for the press, `page` what the document is drawn in, `col` what holds it,
 * `turned()` once another version is to be read, `draw()` once the list came.
 */
export function docVersions(ctx, parts) {
  const { slot, page, col } = parts
  let of = null
  let on = ''
  let list = { versions: [], now: false, refresh: false }
  /** Which writing of the file the list was asked at: asked again once it is another. */
  let asked = ''
  let turn = 0
  /** The older one that is read, by its id; empty for the one there is now. */
  let at = ''
  /** The two compared, by id, or null: `{ from, to }`. */
  let pair = null
  let now = 0

  const pick = button('', { kind: 'bare doc-vers', icon: 'chevron', does: () => void opens() })
  pick.setAttribute('aria-haspopup', 'menu')
  pick.setAttribute('aria-expanded', 'false')
  pick.hidden = true
  into(slot, pick)
  const menu = actionList('Versions of this document')

  // ── what is said over an older one, and over two compared ─────────────────
  const bar = el('section', { class: 'doc-vbar', attrs: { 'aria-label': 'Version' } })
  const words = el('p', { attrs: { role: 'status' } })
  const from = chooser('The older one', (id) => compare(id, pair.to))
  const to = chooser('The newer one', (id) => compare(pair.from, id))
  const two = into(el('div', { class: 'doc-two' }), from, el('span', { text: 'to' }), to)
  const changed = button('What changed', { does: () => compare(at, '') })
  const back = button('Read the newest', { kind: 'main', does: () => turns('') })
  into(bar, words, two, changed, back)
  const lines = el('div', {
    class: 'doc-changes',
    attrs: { role: 'region', 'aria-label': 'What changed' },
  })
  bar.hidden = lines.hidden = true
  page.before(bar, lines)

  function chooser(label, does) {
    const node = el('select', { class: 'doc-whose', attrs: { 'aria-label': label } })
    node.addEventListener('change', () => does(node.value))
    return node
  }

  const one = (id) => list.versions.find((each) => each.id === id)
  const numbered = (id) => (id === '' ? NOW : `Version ${one(id)?.n ?? ''}`.trim())
  /** The newest is the file as it is now: it is read as the document itself, with its decision. */
  const current = () => (list.now ? list.versions[0]?.id : '')
  /** Every one there is to read, newest first: the one there is now among them, by the empty id. */
  const all = () => {
    const kept = list.versions.map((each) => ({
      id: each.id === current() ? '' : each.id,
      name: `Version ${each.n}`,
      when: momentSaid(each.at, now),
      said: each.said?.words ?? '',
    }))
    return list.now ? kept : [{ id: '', name: NOW, when: '', said: '' }, ...kept]
  }
  const nameOf = (id) => all().find((each) => each.id === id)?.name ?? numbered(id)
  const compares = () => WORDED.includes(drawnAs(of.name))

  function turns(id) {
    pair = null
    const same = id === at
    at = id
    if (same) draw()
    else parts.turned()
  }

  async function opens() {
    try {
      await sheetRead('agent-pane-sheet', 'agent.css')
    } catch (err) {
      return ctx.announce(`The menu could not open (${err?.message ?? err}).`)
    }
    if (of === null || !menu.open(pick, 'Versions')) return
    const rows = all().map(({ id, name, when, said }) => ({
      label: name,
      value: when,
      title: said || undefined,
      glyph: 'file',
      on: pair === null && id === at ? 'true' : 'false',
      pick: () => turns(id),
    }))
    const before = all()[1]
    const what = {
      label: 'What changed',
      glyph: 'diff',
      pick: () => compare(at === '' ? before.id : at, ''),
    }
    menu.draw([rows, ...(compares() && before !== undefined ? [[what]] : [])])
  }

  // ── what changed ──────────────────────────────────────────────────────────

  async function wordsOf(id) {
    let said = ''
    let next = 0
    let file = ''
    while (next !== null) {
      const asks = { ...of, from: String(next), file, ...(id === '' ? {} : { version: id }) }
      const html = drawnAs(of.name) === 'page' ? { words: '1' } : {}
      const answer = await askInTime(ctx.ask, docPath('piece', { ...asks, ...html }))
      if (answer.status !== 200) throw new Error('the machine did not answer')
      if (answer.body.why !== null) throw new Error(whySaid(answer.body.why))
      said += answer.body.words
      next = answer.body.next
      file = answer.body.file
    }
    return said
  }

  function compare(older, newer) {
    pair = { from: older, to: newer }
    lines.replaceChildren(el('p', { class: 'quiet ld-s', text: 'Loading…' }))
    draw()
    void compared()
  }

  async function compared() {
    turn += 1
    const mine = turn
    try {
      const [{ linesOf }, was, is] = await Promise.all([
        import('./doc-diff.js'),
        wordsOf(pair.from),
        wordsOf(pair.to),
      ])
      if (mine !== turn || pair === null) return
      const drawn = linesOf(was, is).flatMap(lineOf)
      lines.replaceChildren(
        ...(drawn.length > 0
          ? drawn
          : [el('p', { class: 'quiet', text: 'Nothing changed in its words.' })]),
      )
    } catch (err) {
      if (mine !== turn || pair === null) return
      const why = capital(String(err?.message ?? err))
      lines.replaceChildren(
        el('p', { class: 'quiet', text: `They could not be compared. ${why}.` }),
        button('Try again', { does: () => compare(pair.from, pair.to) }),
      )
    }
  }

  function lineOf({ sign, parts: said, same }) {
    if (same !== undefined) {
      const fold = button(`${same.length} lines the same`, {
        kind: 'bare doc-same',
        does: () => fold.replaceWith(...same.flatMap(lineOf)),
      })
      return [fold]
    }
    const is = { '-': 'is-gone', '+': 'is-new' }[sign] ?? ''
    const line = el(sign === '-' ? 'del' : sign === '+' ? 'ins' : 'p', { class: `doc-line ${is}` })
    for (const [text, hit] of said) line.append(hit ? el('mark', { text }) : text)
    return [line]
  }

  // ── the paint ─────────────────────────────────────────────────────────────

  function draw() {
    const rows = of === null ? [] : all()
    // One that is as it was handed over has nothing older to read.
    pick.hidden = rows.length < 2
    if (!pick.hidden) {
      const name = nameOf(at)
      textIn(pick.querySelector('.btn-words'), name)
      pick.setAttribute('aria-label', `${name}. Pick another version`)
    }
    bar.hidden = pair === null && at === ''
    lines.hidden = pair === null
    page.hidden = pair !== null
    col.classList.toggle('is-compared', pair !== null)
    if (bar.hidden) return
    words.hidden = pair !== null
    two.hidden = pair === null
    changed.hidden = pair !== null || !compares()
    if (pair !== null) {
      for (const [node, id] of [
        [from, pair.from],
        [to, pair.to],
      ]) {
        keyed(
          node,
          rows.map(({ id: key, name, when }) => ({
            key,
            text: [name, when].filter(Boolean).join(', '),
          })),
          (each) => each.key,
          (each) => el('option', { attrs: { value: each.key } }),
          (option, each) => textIn(option, each.text),
        )
        node.value = id
      }
      return
    }
    const is = rows.find((each) => each.id === at)
    const said = is?.said ? ` ${is.said}` : ''
    textIn(words, `${nameOf(at)}, handed over ${is?.when ?? ''}.${said}`)
  }

  async function read(mark) {
    asked = mark
    const mine = of
    const answer = await askInTime(ctx.ask, docPath('versions', { task: of.task, name: of.name }))
    if (mine !== of || asked !== mark) return
    if (answer.status !== 200) {
      // Asked again with the next paint after it is written again, or opened.
      ctx.announce('Its versions could not be read: the machine did not answer.')
      return
    }
    list = answer.body
    // The one that was read is not kept any more, or is the one there is now.
    if (at !== '' && (one(at) === undefined || at === current())) turns('')
    parts.draw()
  }

  return {
    /** The older version that is read, or nothing. */
    at: () => at,
    /** Whether an open document is read again by itself (`documents.refresh`). */
    refresh: () => list.refresh,
    /** The document that is open and how it is held (`readerOf`), or null; `held` null as it is opened. */
    update(next, held, moment) {
      now = moment
      const same = on === machineOf(ctx) && next?.task === of?.task && next?.name === of?.name
      if (next === null || !same) {
        of = next
        on = machineOf(ctx)
        list = { versions: [], now: false, refresh: false }
        asked = at = ''
        pair = null
        turn += 1
        menu.close(false)
      }
      const mark = held === null || held === undefined ? '' : `${held.file} ${held.row?.rev ?? ''}`
      if (of !== null && at === '' && held?.row?.state === 'written' && mark !== asked)
        void read(mark)
      draw()
    },
  }
}
