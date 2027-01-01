// One background job, opened in the jobs' sheet (`jobs-sheet.js`): a command's whole line, where
// and since when it runs, its limit and what it prints, followed as it is printed — or what a
// helper was asked, and the press to its own thread, which is its conversation. Read when it is
// opened and for as long as it is in front (`/api/job`), never for the list. What a program
// printed is put on the page as words and nothing else.

import { el, into, textIn } from '../dom.js'
import { duration } from '../figures.js'
import { askInTime, readSaid } from './in-time.js'
import { endSaid, runSaid } from './job-words.js'
import { button } from './make.js'
import { HOME } from './place.js'

const AGAIN_MS = 1_000
/** How much of what it printed is held at once; what was let go is read again when asked for. */
const HELD_MOST = 512 * 1024
/** How near its end somebody is who is reading the newest line. */
const NEAR = 24

const when = (said) =>
  new Date(said).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

/** What a job is, in the words over what it printed: how it stands, and its facts. */
export function jobWords(job, now) {
  const ended = job.ended
  const run = runSaid({ ...job, endedAt: ended?.at }, now)
  const end = ended === null ? { said: 'running', tone: 'work' } : endSaid(ended)
  return {
    stands: `${job.kind} · ${end.said} · ${run}`,
    tone: end.tone,
    facts: [
      ['Folder', job.cwd],
      ['Started', when(job.at)],
      ['Ended', ended === null ? null : when(ended.at)],
      ['Limit', typeof job.limit === 'number' ? duration(job.limit * 1000) : null],
    ].filter(([, said]) => said !== null),
  }
}

/** `shown()` is whether the sheet is up, `stop(id)` stops it, `leave()` closes the sheet. */
export function jobOpenOf(ctx, { shown, stop, leave }) {
  const node = el('div', { class: 'job-one' })
  const stands = el('p', { class: 'job-meta' })
  const facts = el('dl', { class: 'job-facts' })
  const line = el('pre', { class: 'job-line', attrs: { tabindex: '0' } })
  const asked = el('p', { class: 'job-asked' })
  const outHead = el('h3', { class: 'jobs-h', text: 'Output' })
  const none = el('p', { class: 'jobs-none' })
  const earlier = button('Show earlier', { kind: 'quiet job-earlier', does: () => before() })
  const said = el('pre', { class: 'job-said' })
  const unfinished = el('span')
  const scroll = into(
    el('div', { class: 'job-out', attrs: { tabindex: '0', role: 'log', 'aria-label': 'Output' } }),
    earlier,
    said,
  )
  const newest = button('Newest', { kind: 'job-newest', does: () => toFoot() })
  const thread = button('Open its thread', {
    kind: 'main job-thread',
    does: () => {
      const at = job?.thread
      leave()
      if (at) ctx.go({ ...HOME, view: 'threads', at })
    },
  })
  const halt = button('Stop', { kind: 'danger job-halt' })
  halt.addEventListener('click', async () => {
    halt.disabled = true
    const mine = id
    await stop(mine)
    halt.disabled = false
    if (id === mine) void read()
  })
  const acts = into(el('div', { class: 'job-acts' }), newest, thread, halt)
  into(node, stands, facts, line, outHead, asked, none, scroll, acts)

  let id = null
  let job = null
  let trouble = ''
  /** What is held of its output: each part's node, and where it is in the whole of it. */
  let parts = []
  let timer = null
  let follow = true
  let reading = false
  let round = 0

  const toFoot = () => {
    follow = true
    scroll.scrollTop = scroll.scrollHeight
    draw()
  }
  scroll.addEventListener('scroll', () => {
    const was = follow
    follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= NEAR
    if (was !== follow) draw()
  })

  function draw() {
    const words = job === null ? null : jobWords(job, Date.now())
    textIn(stands, trouble || (words === null ? 'Reading…' : words.stands))
    stands.className = `job-meta is-${trouble ? 'fail' : (words?.tone ?? 'wait')}`
    const rows = words?.facts ?? []
    while (facts.children.length > rows.length) facts.lastChild.remove()
    rows.forEach(([name, value], at) => {
      const row = facts.children[at] ?? into(el('div'), el('dt'), el('dd'))
      if (row.parentNode !== facts) facts.append(row)
      textIn(row.children[0], name)
      textIn(row.children[1], value)
    })
    facts.hidden = rows.length === 0
    const helper = job?.kind === 'helper'
    line.hidden = !job?.command
    textIn(line, job?.command ?? '')
    asked.hidden = !helper
    textIn(
      asked,
      helper ? (job.asked ?? 'What it was asked was not kept. It is in its thread.') : '',
    )
    const says = job?.out?.says ?? null
    outHead.hidden = job === null
    textIn(outHead, helper ? 'Asked' : 'Output')
    const held = parts.length > 0 || unfinished.textContent !== ''
    none.hidden = helper || job === null || (says !== 'gone' && held)
    textIn(
      none,
      says === 'gone'
        ? 'What it printed is no longer kept.'
        : job?.ended === null
          ? 'It has printed nothing yet.'
          : 'It printed nothing.',
    )
    scroll.hidden = helper || !held || says === 'gone'
    earlier.hidden = (parts[0]?.from ?? 0) === 0
    newest.hidden = scroll.hidden || follow || job?.ended !== null
    thread.hidden = !job?.thread
    halt.hidden = job === null || job.ended !== null
    acts.hidden = newest.hidden && thread.hidden && halt.hidden
  }

  const partOf = (out) => {
    const text = el('span', { text: out.text })
    return { node: text, from: out.from, next: out.next, long: out.text.length }
  }

  function took(body) {
    job = body
    const out = body.out
    if (out === null || out.says === 'gone') return
    if (out.text !== '') {
      const part = partOf(out)
      parts.push(part)
      said.insertBefore(part.node, unfinished.parentNode === said ? unfinished : null)
    } else if (parts.length > 0) parts.at(-1).next = out.next
    textIn(unfinished, out.open)
    if (unfinished.parentNode !== said) said.append(unfinished)
    // Only while the newest is followed: what somebody is reading stays where it is.
    while (follow && parts.length > 1 && parts.reduce((sum, one) => sum + one.long, 0) > HELD_MOST)
      parts.shift().node.remove()
  }

  async function read() {
    if (reading || id === null) return
    reading = true
    clearTimeout(timer)
    const mine = round
    const query = new URLSearchParams({ id })
    const from = parts.at(-1)?.next
    if (from !== undefined) query.set('from', String(from))
    const came = await askInTime(ctx.ask, `/api/job?${query}`)
    if (mine !== round) return
    reading = false
    const gone = came.status === 404
    if (came.status === 200) {
      trouble = ''
      took(came.body)
    } else trouble = gone ? 'This job is not listed any more.' : readSaid(came, ctx.sentence)
    draw()
    if (follow && !scroll.hidden) scroll.scrollTop = scroll.scrollHeight
    const more = job?.out?.more === true
    if (gone || (job !== null && job.ended !== null && !more && trouble === '')) return
    timer = setTimeout(beat, more ? 0 : AGAIN_MS)
  }

  /** Nothing is read for a sheet that is closed or a page nobody looks at. */
  function beat() {
    if (!shown()) return
    if (document.hidden === true) timer = setTimeout(beat, AGAIN_MS)
    else void read()
  }

  /** What it printed before what is held, put over it with what is being read kept in place. */
  async function before() {
    const first = parts[0]
    if (first === undefined) return
    const mine = round
    earlier.disabled = true
    const query = new URLSearchParams({ id, before: String(first.from) })
    const came = await askInTime(ctx.ask, `/api/job?${query}`)
    earlier.disabled = false
    if (mine !== round || parts[0] !== first) return
    if (came.status !== 200) return ctx.announce(readSaid(came, ctx.sentence))
    if (came.body.out?.says !== 'words') return
    follow = false
    const part = partOf(came.body.out)
    const foot = scroll.scrollHeight - scroll.scrollTop
    parts.unshift(part)
    said.insertBefore(part.node, first.node)
    draw()
    scroll.scrollTop = scroll.scrollHeight - foot
  }

  function close() {
    round += 1
    clearTimeout(timer)
    id = null
    job = null
    trouble = ''
    reading = false
    follow = true
    parts = []
    textIn(unfinished, '')
    said.replaceChildren()
  }

  return {
    node,
    id: () => id,
    open(next) {
      close()
      id = next
      draw()
      void read()
    },
    close,
  }
}
