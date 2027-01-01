// A channel as its messages (design `slack-channels-design` §5): each the start of a thread, oldest
// first, with what hangs under it — who answered, how many replies, what is happening there. What
// they said is in the thread, never here. Read with the Threads place (`threads-screen.js`).

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { askInTime, readSaid } from './in-time.js'
import { button, markIn, markOf } from './make.js'
import {
  clockOf,
  dayOf,
  newRoot,
  newSaid,
  repliesSaid,
  tagOf,
  threadsPath,
  typedAs,
  wentOf,
  whenSaid,
} from './threads.js'
import {
  cutIn,
  dayFill,
  dayRow,
  endOf,
  facedBy,
  faceOf,
  hrefIn,
  madeIn,
  nameTone,
  pieceIn,
  reactionIn,
} from './threads-parts.js'
import { exactSaid, timeShown } from './times.js'

/** How often a channel on the screen is read again: its newest page, and the earlier ones opened. */
const AGAIN_MS = 4_000
const EARLIER_MS = 20_000

/** What is happening in a thread, under its message: the machine's words where it says them, and their tone. */
export function happening(state) {
  const of = (said, tone, group) => ({ said: state.says ?? said, tone, group })
  switch (state?.is) {
    case 'asks':
      return of('Needs you', 'need', 'need')
    case 'failed':
      return of(`${state.who ?? 'Tade'} could not answer`, 'bad', 'fail')
    case 'thinking':
      return of(`${state.who ?? 'Tade'} is thinking…`, 'work', 'work')
    case 'working':
      return of(`${state.who ?? 'An agent'} is working`, 'work', 'work')
    default:
      return null
  }
}

/** One message as its row draws it. */
export function rootOf(root, now, owners = null) {
  const you = root.by === 'you' || root.by === 'device'
  const replies = repliesSaid(root.replies)
  const state = happening(root.state)
  return {
    key: root.thread,
    author: root.who,
    by: you ? 'you' : root.by,
    owner: root.from === undefined ? undefined : owners?.get(root.from),
    at: root.at,
    clock: clockOf(root.at),
    says: root.says,
    files: root.files ?? [],
    markdown: !you,
    // Only somebody it did ask is lit: a name that is nobody here stays words.
    names: [
      ...root.faces.flatMap((one) => typedAs(one.id, one.name)),
      ...(root.state?.who ? [root.state.who] : []),
    ],
    faces: root.faces.map((one) => facedBy(one, owners)),
    replies,
    // Nobody has answered: known, and never said of a count that is not.
    bare: root.replies === 0 && state === null,
    // What happens there now says more than when it last did: one of them, never both.
    last: replies !== '' && state === null && root.replied ? whenSaid(root.replied, now) : '',
    state,
    went: wentOf(root.by, root.says),
    loud: root.unread && !root.muted,
    // How many replies are new, in words: the machine's count, and never one of a muted thread.
    fresh: root.muted ? '' : newSaid(root.newReplies),
    automation: root.automation,
    reaction: root.mark,
    mark: [root.pinned ? 'pinned' : '', root.muted ? 'muted' : ''].filter(Boolean).join(' · '),
  }
}

/** Every page read as one list, oldest first, each thread once: where two pages have one, the newer says. */
export function rootsOf(pages) {
  const seen = new Set()
  const out = []
  for (const page of pages)
    for (const root of [...(page?.roots ?? [])].reverse())
      if (!seen.has(root.thread)) {
        seen.add(root.thread)
        out.push(root)
      }
  return out.reverse()
}

/** `on`: `href(thread)`, `open(thread)`, `paint()`. */
export function channelStream(ctx, on) {
  const node = el('div', { class: 'th-stream', attrs: { tabindex: '0', 'aria-label': 'Messages' } })
  const earlier = button('Earlier messages', { kind: 'quiet th-earlier', does: () => void more() })
  const list = el('ol', { class: 'th-roots' })
  into(node, earlier, list)
  const end = endOf(node, list)
  /** The channels lately open, each with its pages newest first. */
  const held = new Map()
  let open = ''
  /** Said here and not in a read yet: drawn at the foot from the moment it was sent. */
  let sent = []
  let sents = 0
  /** The height before an earlier page is drawn, so what was being read stays where it was. */
  let hold = null
  /** The first new message of the open channel, NEW over it until the channel is left. */
  let newFrom

  const of = (channel) => {
    if (!held.has(channel)) {
      if (held.size > 8) held.delete(held.keys().next().value)
      held.set(channel, {
        pages: [{ body: null, path: null, at: 0, reading: false }],
        why: '',
        off: false,
      })
    }
    return held.get(channel)
  }

  async function readPage(channel, one, page, before, now, wait) {
    const path = threadsPath('channel', { channel, before })
    if (page.reading || (page.path === path && now - page.at < wait)) return
    Object.assign(page, { path, at: now, reading: true })
    const answer = await askInTime(ctx.ask, path)
    page.reading = false
    if (answer.status === 200 && Array.isArray(answer.body?.roots)) {
      page.body = answer.body
      one.why = answer.body.why ?? ''
      one.off = false
      sent = sent.filter((each) => !answer.body.roots.some((root) => root.thread === each.thread))
    } else {
      // A Tade that does not say a channel's messages: its threads are listed instead.
      one.off = answer.status === 400 || (answer.status === 200 && !answer.body?.roots)
      one.why = readSaid(answer, ctx.sentence)
    }
    on.paint()
  }

  async function more() {
    const one = of(open)
    if (!one.pages.at(-1).body?.before) return
    hold = node.scrollHeight - node.scrollTop
    one.pages.push({ body: null, path: null, at: 0, reading: false })
    on.paint()
  }

  function rootRow() {
    const foot = into(
      el('a', { class: 'th-root-foot' }),
      el('span', { class: 'th-faces' }),
      el('b'),
      el('span', { class: 'th-new' }),
      el('span', { class: 'quiet' }),
      into(el('span', { class: 'th-st' }), markOf('off'), el('span')),
      el('i', { class: 'th-dot' }),
    )
    const item = into(
      el('li', { class: 'th-root' }),
      el('span'),
      into(
        el('div'),
        into(
          el('p'),
          el('b'),
          el('em', { class: 'th-tag' }),
          el('time', { class: 'quiet' }),
          el('span', { class: 'quiet' }),
        ),
        el('div', { class: 'th-w' }),
        foot,
      ),
    )
    // The whole message opens its thread; a link in it is itself, and words being selected stay so.
    item.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey) return
      const link = event.target.closest?.('a, button')
      if (link && link !== foot) return
      if (!link && String(globalThis.getSelection?.() ?? '') !== '') return
      event.preventDefault()
      const thread = item.getAttribute('data-key')
      if (!thread.startsWith('sent:')) on.open(thread)
    })
    return item
  }

  function fillRoot(item, one, at) {
    const [face, body] = item.children
    const drawn = faceOf(one)
    if (face.className !== drawn.className || face.textContent !== drawn.textContent)
      face.replaceWith(drawn)
    const [who, box, foot] = body.children
    textIn(who.children[0], one.author)
    if (who.children[0].className !== nameTone(one)) who.children[0].className = nameTone(one)
    madeIn(who.children[1], one.automation, tagOf(one), ctx.place().machine)
    timeShown(who.children[2], one.at, one.clock, exactSaid(one.at, Date.now()))
    textIn(who.children[3], one.mark)
    box.dataset.went = one.went
    // Its first lines, ending at a whole one: all of it is in the thread the message opens.
    cutIn(pieceIn(box, one), one.says, 9)
    reactionIn(box, one.reaction)
    classOn(item, 'on', one.key === at)
    classOn(item, 'is-loud', one.loud)
    classOn(item, 'is-sending', one.sending === true)
    const [faces, replies, fresh, last, state, dot] = foot.children
    foot.hidden = one.sending === true
    // With nothing under it yet it is still the way in, said where it is pointed at or stepped to.
    classOn(foot, 'is-bare', one.bare)
    hrefIn(foot, on.href(one.key))
    keyed(
      faces,
      one.faces.map((each, n) => ({ ...each, key: `${n}:${each.author}` })),
      (each) => each.key,
      (each) => faceOf(each, true),
      () => {},
    )
    const open = one.replies === '' && one.state === null ? 'View thread' : one.replies
    textIn(replies, one.bare ? 'Reply in thread' : open)
    textIn(fresh, one.fresh)
    textIn(last, one.last)
    // With the agent rows' own mark, turning while somebody is at it.
    state.hidden = one.state === null
    if (one.state !== null) {
      markIn(state.firstChild, one.state.group)
      state.firstChild.setAttribute('aria-hidden', 'true')
      textIn(state.lastChild, one.state.said)
      state.title = one.state.said
      state.dataset.tone = one.state.tone
    }
    // A dot alone where what is new has no count: a thread begun for you, unanswered yet.
    dot.hidden = !one.loud || one.fresh !== ''
  }

  return {
    node,
    newer: end.newer,
    /** Whether this machine says no channel's messages, so its threads are listed. */
    off: (channel) => of(channel).off,
    /** Read again at the next paint: something was said, or changed. */
    again() {
      for (const one of held.values()) one.pages[0].at = 0
    },
    /** Words said here, on the screen before any read has them; `settled(thread)` or `gone()` after. */
    /** What the person said in the open channel, oldest first: what ↑ in its box goes back through. */
    said() {
      const roots = rootsOf(of(open).pages.map((page) => page.body))
      return [
        ...roots.filter((one) => one.by === 'you' || one.by === 'device'),
        ...sent.filter((one) => one.channel === open),
      ].map((one) => one.says)
    },
    sending(channel, says) {
      const one = { channel, says, at: new Date().toISOString(), thread: `sent:${++sents}` }
      sent.push(one)
      end.reset()
      on.paint()
      return {
        settled: (thread) => {
          one.thread = thread
        },
        gone: () => {
          sent = sent.filter((each) => each !== one)
        },
      }
    },
    /** Read and draw `channel`, the thread `at` lit in it; answers what the column says of it. */
    update(channel, at, now, owners) {
      const one = of(channel)
      if (open !== channel) {
        open = channel
        newFrom = undefined
        end.reset()
      }
      let before = null
      for (const [n, page] of one.pages.entries()) {
        void readPage(channel, one, page, before, now, n === 0 ? AGAIN_MS : EARLIER_MS)
        before = page.body?.before ?? null
        if (before === null) break
      }
      const roots = rootsOf(one.pages.map((page) => page.body)).map((root) =>
        rootOf(root, now, owners),
      )
      const mine = sent
        .filter(
          (each) => each.channel === channel && !roots.some((root) => root.key === each.thread),
        )
        .map((each) => ({
          ...rootOf(
            {
              ...each,
              by: 'you',
              who: 'You',
              with: { name: '' },
              faces: [],
              replies: 0,
              state: null,
            },
            now,
          ),
          sending: each.thread.startsWith('sent:'),
        }))
      if (newFrom === undefined && one.pages[0].body !== null) newFrom = newRoot(roots)
      const rows = []
      let day = ''
      for (const root of [...roots, ...mine]) {
        const its = dayOf(root.at, now)
        const fresh = root.key === newFrom
        if (its !== day || fresh)
          rows.push({ key: its === day ? 'new' : `day:${its}`, day: its === day ? '' : its, fresh })
        day = its
        rows.push(root)
      }
      keyed(
        list,
        rows,
        (row) => row.key,
        (row) => (row.day === undefined ? rootRow() : dayRow()),
        (item, row) => (row.day === undefined ? fillRoot(item, row, at) : dayFill(item, row)),
      )
      const last = one.pages.at(-1)
      earlier.hidden = !(last.body?.before || (one.pages.length > 1 && last.body === null))
      const loading = one.pages.length > 1 && last.body === null
      earlier.disabled = loading
      const left = last.body?.left ?? 0
      textIn(
        earlier.querySelector('.btn-words'),
        loading ? 'Reading…' : `Earlier messages · ${left}`,
      )
      if (hold !== null && !loading) {
        node.scrollTop = node.scrollHeight - hold
        hold = null
      }
      end.drawn([...roots, ...mine].map((root) => root.key))
      return {
        reading: one.pages[0].body === null && one.why === '',
        empty: rows.length === 0,
        why: one.why,
      }
    },
  }
}
