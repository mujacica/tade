// The list a character opens over a box (`trigger.js`): what `/` can invoke today, and whatever
// another character is given a source for.
//
// The words stay the box's: the focus never leaves it, closing the list keeps what was typed, and
// choosing only puts a word in, so more can be said before it is sent. What is listed was written
// in somebody's repository, so all of it is text and nothing else.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { askInTime, readSaid } from './in-time.js'

/**
 * The character being typed at the caret: `{ source, from, typed }`, or null. `at: 'start'` is one
 * that means something only as the first thing in a message, so a slash in a sentence is a slash;
 * `'word'` is one at the start of any word. A second one in the word ends it, as in a path.
 */
export function triggerAt(words, caret, sources) {
  const before = words.slice(0, caret)
  const word = /\S*$/.exec(before)[0]
  const from = before.length - word.length
  const source = sources.find((one) => one.char === word[0])
  if (source === undefined || word.indexOf(source.char, 1) !== -1) return null
  if (source.at === 'start' && before.slice(0, from).trim() !== '') return null
  return { source, from, typed: word.slice(1) }
}

/** The rows with what is typed in their name: the one that is it, those that begin with it, the rest. */
export function narrowed(rows, typed) {
  const want = typed.toLowerCase()
  const rank = ({ word, name, also = [] }) => {
    const names = [word.toLowerCase(), name.toLowerCase(), ...also]
    if (names[0] === want || also.includes(want)) return 0
    if (names.some((one) => one.startsWith(want))) return 1
    return names.some((one) => one.includes(want)) ? 2 : 3
  }
  const ranked = rows.map((one) => ({ one, at: rank(one) })).filter(({ at }) => at < 3)
  return ranked.sort((a, b) => a.at - b.at).map(({ one }) => one)
}

/** What `/` lists: the skills the conversation at `path()` can use, then its commands where it takes any. */
export const slashOf = (ctx, path, takes = true) => ({
  char: '/',
  at: 'start',
  label: 'Skills and commands',
  async read() {
    const got = await askInTime(ctx.ask, path())
    if (got.status !== 200 || !Array.isArray(got.body?.skills))
      return { rows: [], note: `Skills could not be read. ${readSaid(got, ctx.sentence)}` }
    const { skills, commands, why } = got.body
    const note = why ? `No skills: ${why}.` : skills.length === 0 ? 'There are no skills here.' : ''
    const typed = (takes ? commands : []).map((one) => ({
      ...one,
      name: one.word,
      from: 'command',
      off: null,
    }))
    return { rows: [...skills, ...typed], note }
  },
})

/** How somebody stands, as a picker says it. */
const STANDS = { 'needs-you': 'asks you', unknown: '' }

/**
 * What `@` lists: who can be asked at `path()`, those in the thread first, then orchestrators, then
 * agents. Whoever cannot be is there with why. `heard` is given the list each time it is read.
 */
export const mentionsOf = (ctx, path, heard) => ({
  char: '@',
  at: 'word',
  label: 'Who to ask',
  offSaid: () => '',
  async read() {
    const got = await askInTime(ctx.ask, path())
    if (got.status !== 200 || !Array.isArray(got.body?.who))
      return { rows: [], note: `Who is here could not be read. ${readSaid(got, ctx.sentence)}` }
    const { who, left, why } = got.body
    heard(got.body)
    const rows = who.map((one) => {
      const orchestrator = one.kind === 'orchestrator'
      const about = [
        // A thread's own agent is of no project: what it is stands there.
        // `@tade` is whoever's the channel is, whatever that one is called.
        orchestrator ? (one.says === 'tade' ? '' : '@tade too') : (one.project ?? one.name),
        one.state === null ? '' : (STANDS[one.state] ?? one.state),
      ]
      return {
        word: one.says,
        name: one.name,
        ...(orchestrator ? { also: ['orch', 'tade'] } : {}),
        about: '',
        from: one.why ?? about.filter(Boolean).join(' · '),
        off: one.why,
        group: one.inThread ? 'In this thread' : orchestrator ? 'Orchestrators' : 'Agents',
      }
    })
    const more = left > 0 ? `${left} more: type a name` : ''
    return { rows, note: why ?? (rows.length === 0 ? 'Nobody here can be asked.' : more) }
  },
})

/** What the box has while its list is open, and a plain box of words has none of. */
const POPUP = [
  'role',
  'aria-expanded',
  'aria-controls',
  'aria-activedescendant',
  'aria-autocomplete',
]

let lists = 0

export function triggerList(input, on) {
  lists += 1
  const id = `trigger-${lists}`
  const node = el('div', { class: 'trigger' })
  const list = el('ul', { class: 'trigger-rows', attrs: { id, role: 'listbox' } })
  const note = el('p', { class: 'quiet trigger-note' })
  // How many there are, and why the one that is on cannot be used: heard, not seen.
  const heard = el('p', { class: 'sr-only trigger-heard', attrs: { role: 'status' } })
  into(node, list, note)
  node.hidden = true
  on.over.before(node, heard)
  const styled = sheet()

  /** What is open: its source, and what it lists once that is read. */
  let open = null
  let rows = []
  let at = 0
  /** Closed by hand, or pasted: not opened again until what is typed is something else. */
  let away = false

  const caret = () => input.selectionStart ?? input.value.length
  const now = () => triggerAt(input.value, caret(), on.sources)

  function close() {
    open = null
    rows = []
    node.hidden = true
    textIn(heard, '')
    for (const name of POPUP) input.removeAttribute(name)
  }

  function look() {
    const found = now()
    if (found === null) {
      away = false
      close()
    } else if (!away && open?.source !== found.source) void read(found.source)
    else if (open !== null) draw(true)
  }

  async function read(source) {
    const mine = { source, rows: null, note: '' }
    open = mine
    const [got] = await Promise.all([source.read(), styled])
    // Closed since, or opened again on another conversation.
    if (open !== mine) return
    Object.assign(mine, got)
    draw(true)
  }

  function draw(moved = false) {
    const found = now()
    if (open === null || open.rows === null || found === null) return
    rows = narrowed(open.rows, found.typed)
    if (moved)
      at = Math.max(
        0,
        rows.findIndex((one) => one.off === null),
      )
    // What is typed is nobody's name: ordinary words, with nothing over them.
    const said = found.typed === '' ? open.note : ''
    node.hidden = rows.length === 0 && said === ''
    list.setAttribute('aria-label', open.source.label)
    list.hidden = rows.length === 0
    note.hidden = said === ''
    textIn(note, said)
    // Its headings stand while nothing is typed: narrowed, the best match is first whoever it is.
    const drawn = rows.flatMap((one, n) =>
      found.typed === '' && one.group && one.group !== rows[n - 1]?.group
        ? [{ heads: one.group }, one]
        : [one],
    )
    const keyIn = (one) => (one.heads ? `group:${one.heads}` : `${open.rows.indexOf(one)}`)
    keyed(
      list,
      drawn,
      keyIn,
      (one) => {
        if (one.heads)
          return el('li', {
            class: 'trigger-group',
            text: one.heads,
            attrs: { role: 'presentation' },
          })
        const item = el('li', { class: 'trigger-row', attrs: { role: 'option' } })
        item.addEventListener('click', () => choose(open?.rows[item.getAttribute('data-key')]))
        return into(
          item,
          el('b'),
          el('span', { class: 'trigger-from' }),
          el('span', { class: 'trigger-about' }),
        )
      },
      (item, one) => {
        if (one.heads) return
        const [name, from, about] = item.children
        item.id = `${id}-${item.getAttribute('data-key')}`
        item.setAttribute('aria-selected', String(one === rows[at]))
        if (one.off !== null) item.setAttribute('aria-disabled', 'true')
        classOn(item, 'is-off', one.off !== null)
        textIn(name, one.word === '' ? one.name : `${open.source.char}${one.word}`)
        textIn(from, one.from)
        const off = open.source.offSaid ?? ((why) => `Cannot be used: ${why}`)
        textIn(about, one.off === null ? one.about : off(one.off))
      },
    )
    const on = list.children[drawn.indexOf(rows[at])]
    if (on === undefined) for (const name of POPUP) input.removeAttribute(name)
    else {
      // Only so is the list the box's own to a screen reader, reached by its arrows.
      input.setAttribute('role', 'combobox')
      input.setAttribute('aria-expanded', 'true')
      input.setAttribute('aria-autocomplete', 'list')
      input.setAttribute('aria-controls', id)
      input.setAttribute('aria-activedescendant', on.id)
      on.scrollIntoView({ block: 'nearest' })
    }
    if (moved) textIn(heard, rows.length === 0 ? said : `${rows.length} in the list`)
  }

  function choose(one) {
    const found = now()
    if (one === undefined || found === null) return
    if (one.off !== null) {
      textIn(heard, `${one.name} cannot be used: ${one.off}`)
      return
    }
    // The rest of the word the caret is in goes too: `/de|pl` is one name.
    const after = input.value.slice(caret()).replace(/^\S*\s?/, '')
    const words = `${input.value.slice(0, found.from)}${found.source.char}${one.word} `
    close()
    on.put(`${words}${after}`)
    input.focus()
    input.setSelectionRange?.(words.length, words.length)
    textIn(heard, `${found.source.char}${one.word} is in the box, not sent`)
  }

  function key(event) {
    if (node.hidden || event.isComposing) return false
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (event.key === 'Escape') {
      away = true
      close()
      // The page's own Escape would leave the box.
      event.stopPropagation()
    } else if (step !== undefined && rows.length > 0) {
      at = (at + step + rows.length) % rows.length
      draw()
    } else if (event.key === 'Enter' && rows.length > 0) {
      // A name typed whole is in the box already: Enter is the box's.
      const typed = now()?.typed.toLowerCase() ?? ''
      const whole = typed === rows[at].word.toLowerCase() || rows[at].also?.includes(typed)
      if (whole && rows[at].off === null) {
        close()
        return false
      }
      choose(rows[at])
    } else return false
    event.preventDefault()
    return true
  }

  // A press on the list never takes the focus from the box, or a phone's keyboard with it.
  node.addEventListener('mousedown', (event) => event.preventDefault())
  input.addEventListener('blur', close)
  input.addEventListener('click', look)
  input.addEventListener('keyup', (event) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) look()
  })

  return {
    key,
    typed(event) {
      // Pasted words are sent as they are, whatever they begin with.
      if (/^insertFrom(Paste|Drop)/.test(event?.inputType ?? '')) away = true
      look()
    },
    close() {
      away = false
      close()
    },
  }
}

/** Its sheet, linked once; drawn without it rather than never where it does not come. */
function sheet() {
  if (document.querySelector('.trigger-sheet') !== null) return Promise.resolve()
  const link = el('link', {
    class: 'trigger-sheet',
    attrs: { rel: 'stylesheet', href: '/assets/next/trigger-list.css' },
  })
  const came = new Promise((done) => {
    link.addEventListener('load', done)
    link.addEventListener('error', done)
  })
  into(document.head, link)
  return came
}
