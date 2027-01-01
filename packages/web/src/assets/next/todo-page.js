// One to-do, opened (`todos.js`): what was asked, what came of it, and the person's own presses.
// What came of it is each piece of work in a line, and its agent is a link away, never opened by
// opening this. A to-do of their own has no work under it until it is given to Tade.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { draftToTade, handing } from './hand.js'
import { button } from './make.js'
import { HOME, pathOf } from './place.js'
import { TODO_MOST, whenOf } from './todo-form.js'
import { askedSaid, cameSaid, stageSaid, wordsSplit, workSaid } from './todo-words.js'

export function todoPage(ctx, { tick, change, may }) {
  const node = el('div', {
    class: 'td-page',
    attrs: { tabindex: '0', role: 'region', 'aria-label': 'The to-do' },
  })
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const body = el('article', { class: 'td-one' })
  const title = el('h3', { class: 'td-title' })
  const rest = el('p', { class: 'td-rest' })
  const asked = el('p', { class: 'quiet td-asked' })
  const askedWords = el('span')
  const show = el('button', { class: 'td-link', attrs: { type: 'button' } })
  show.addEventListener('click', () => {
    shown = !shown
    draw()
  })
  into(asked, askedWords, el('span', { text: ' · ' }), show)
  const message = el('blockquote', { class: 'td-message' })

  const acts = el('div', { class: 'td-acts' })
  const check = button('Tick it off', { kind: 'main', icon: 'check', does: () => void tick(one) })
  const ask = button('Ask for a change', { does: () => toTade('Change this: ') })
  const later = button('Later', {
    does: () => {
      choosing = !choosing
      draw()
    },
  })
  const edit = button('Edit', { does: () => editing(true) })
  into(acts, check, ask, later, edit)

  const whens = el('section', { class: 'td-back' })
  const back = button('Bring it back now', { does: () => void leave(0) })
  into(
    whens,
    el('h4', { text: 'Bring it back' }),
    whenOf(ctx, (at) => void leave(at)),
    back,
    el('p', {
      class: 'quiet',
      text: 'It leaves the list until then, and comes back at the top and in the Inbox.',
    }),
  )

  const box = el('textarea', {
    attrs: { rows: '4', maxlength: String(TODO_MOST), 'aria-label': 'What it says' },
  })
  const editor = into(
    el('div', { class: 'td-edit' }),
    box,
    into(
      el('div', { class: 'td-acts' }),
      button('Save', { kind: 'main', does: () => void save() }),
      button('Cancel', { does: () => editing(false) }),
    ),
  )

  const came = el('section', { class: 'td-came' })
  const cameHead = into(el('h4', { text: 'What came of it ' }), el('span', { class: 'td-n' }))
  const works = el('ul', { class: 'td-works' })
  into(came, cameHead, works)
  const follow = el('details', { class: 'td-follow' })
  const followHead = into(
    el('summary', { text: 'Follow-up work you did not ask for ' }),
    el('span', { class: 'td-n' }),
  )
  const follows = el('ul', { class: 'td-works' })
  into(follow, followHead, follows)

  const none = el('p', { class: 'td-none' })
  const noneWords = el('span', { text: 'Nothing runs for this one.' })
  const give = el('button', {
    class: 'td-link',
    text: 'Give it to Tade',
    attrs: { type: 'button' },
  })
  give.addEventListener('click', () => toTade('Start work on this: '))
  const noneAfter = el('span', { text: ' to start work from it; it stays the same to-do.' })
  into(none, noneWords, el('span', { text: ' ' }), give, noneAfter)

  into(body, title, rest, asked, message, acts, editor, whens, came, follow, none)
  into(node, said, body)

  let one = null
  let view = null
  let shown = false
  let choosing = false
  let edits = false

  function editing(up) {
    edits = up
    if (up) box.value = one.words
    draw()
    if (up) box.focus()
  }

  async function save() {
    const words = box.value.trim()
    if (words === '') return box.focus()
    const got = await change(one, { words })
    if (got.ok) editing(false)
  }

  async function leave(until) {
    const got = await change(one, { until })
    if (!got.ok) return
    choosing = false
    draw()
  }

  /** Put in the box to Tade and shown there, naming this to-do so the work it starts joins it. */
  function toTade(begins) {
    const { title: first } = wordsSplit(one.words)
    draftToTade(`About “${first}” ${one.names}. ${begins}`, [], one.project || null, one.with)
  }

  function workNode() {
    const item = el('li', { class: 'td-work' })
    const head = into(
      el('div', { class: 'td-work-h' }),
      el('b'),
      el('span', { class: 'td-pj' }),
      el('span', { class: 'pill' }),
    )
    const foot = into(
      el('p', { class: 'td-work-f' }),
      el('a', { attrs: { target: '_blank', rel: 'noreferrer' } }),
      el('span'),
      el('a', { text: 'Open agent' }),
    )
    const back = button('Bring its work back', {
      does: () => void change(one, { back: item.dataset.task }),
    })
    const kept = into(el('div', { class: 'td-work-k' }), el('span', { class: 'td-work-f' }), back)
    return into(item, head, el('p', { class: 'td-work-s' }), foot, kept)
  }

  function workIn(item, work) {
    const [head, summary, foot, kept] = item.children
    item.dataset.task = work.task
    // What removing it kept, until it is back or main has it.
    kept.hidden = !work.kept
    textIn(kept.firstChild, work.kept ? `${work.kept}, kept when it was removed` : '')
    kept.lastChild.hidden = !may()
    const [name, project, pill] = head.children
    const row = ctx.rows().find((each) => each.id === work.task)
    textIn(name, work.task.slice(work.task.indexOf('/') + 1))
    const by = work.from === null ? '' : `, started by ${work.from.split('/').at(-1)}`
    textIn(project, `${work.project}${by}`)
    const stage = stageSaid(work)
    textIn(pill, stage.said)
    pill.className = `pill ${stage.kind}`.trim()
    textIn(
      summary,
      work.summary !== ''
        ? work.summary
        : work.stage === 'working'
          ? 'Has not said it is finished.'
          : '',
    )
    summary.hidden = summary.textContent === ''
    const is = workSaid(work, row?.task?.review ?? null)
    const [review, checks, agent] = foot.children
    textIn(review, is.review)
    if (is.url === null) review.removeAttribute('href')
    else if (review.getAttribute('href') !== is.url) review.setAttribute('href', is.url)
    // The agent, where there is one still: closed work has none to open.
    agent.hidden = row === undefined
    textIn(checks, ` · ${is.checks}${row === undefined ? '' : ' · '}`)
    const href = pathOf({ ...HOME, task: work.task })
    if (agent.getAttribute('href') !== href) agent.setAttribute('href', href)
  }

  function draw() {
    if (view === null || one === null) return
    const { now } = view
    const { title: first, rest: more } = wordsSplit(one.words)
    textIn(title, first)
    textIn(rest, more)
    rest.hidden = more === '' || edits
    textIn(askedWords, askedSaid(one, now))
    // The message is worth opening where it said more than the words taken from it.
    const whole = one.said !== null && one.said.words.trim() !== one.words.trim()
    show.hidden = !whole
    show.previousSibling.hidden = !whole
    textIn(show, shown ? 'Hide the message' : 'Show the message')
    show.setAttribute('aria-expanded', String(shown))
    message.hidden = !(whole && shown)
    textIn(message, one.said?.words ?? '')

    const own = one.kind === 'yours'
    const due = one.until !== null && one.until <= now
    const mine = may()
    acts.hidden = !mine || edits
    textIn(check.querySelector('.btn-words'), one.confirmed ? 'Put it back' : 'Tick it off')
    classOn(check, 'main', !one.confirmed)
    ask.hidden = one.work.length === 0 || !handing()
    edit.hidden = !own || one.confirmed
    // One that came due, or is away, has its times open already.
    const open = !one.confirmed && (choosing || one.until !== null)
    later.hidden = one.confirmed || one.until !== null
    later.setAttribute('aria-expanded', String(open))
    whens.hidden = !mine || !open || edits
    back.hidden = one.until === null || due
    editor.hidden = !edits

    came.hidden = one.work.length === 0
    textIn(cameHead.lastChild, cameSaid(one.work))
    keyed(works, one.work, (work) => work.task, workNode, workIn)
    follow.hidden = one.followUps.length === 0
    textIn(followHead.lastChild, one.followUps.length)
    keyed(follows, one.followUps, (work) => work.task, workNode, workIn)
    none.hidden = one.work.length > 0 || one.confirmed
    give.hidden = noneAfter.hidden = !handing()
  }

  return {
    node,
    /** `{ id, one, now }`: the to-do the address names, and it whole once it is read. */
    update(next) {
      if (view?.id !== next.id) {
        shown = choosing = edits = false
        node.scrollTop = 0
        one = null
      }
      view = next
      // Read again it is null for a moment: what is drawn stays until the new one is there.
      if (next.one !== null) one = next.one ?? null
      const words =
        next.id === null
          ? 'Choose a to-do to see what came of it.'
          : one !== null
            ? ''
            : next.one === undefined
              ? 'That one is not on the list any more.'
              : 'Loading…'
      textIn(said, words)
      said.hidden = words === ''
      body.hidden = one === null
      draw()
    },
  }
}
