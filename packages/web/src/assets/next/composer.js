// The box that says something to Tade: its words — typed, or dictated by the
// microphone beside it (`mic.js`) without the keyboard coming up — its pictures
// and files, Send, and Stop while Tade is answering.
//
// **What was typed stays until it is sent.** The draft is this page's and not a
// screen's, so going to an agent and back keeps it, and nothing the machine
// sends touches it. Its words are kept in this browser past the page
// (`unsent.js`), and its pictures and files never are.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { isLogin, signInSheet } from '../sign-in.js'
import { draftStore, reasonFor } from '../talk.js'
import { isPicture, readFile, refusedFor } from './attach.js'
import { button } from './make.js'
import { micOf } from './mic.js'

/** The press beside every box, an agent's too (`pane.js`), which reads it from here. */
export { micOf }

import { lostSaid } from './outbox.js'
import { saidKeysOf } from './said-keys.js'
import { triggerOn } from './trigger.js'

/** How long a message may be (`ASK_BOUND`). Longer is said, and never cut. */
export const WORDS_MOST = 4_000

/** A model as a chip says it: `anthropic/claude-opus-5-5` is `Opus 5.5` (`modelLabel`). */
export function modelShort(model) {
  const id = (model.split('/').at(-1) ?? model).replace(/^claude-/, '').replace(/-\d{8}$/, '')
  const words = []
  for (const part of id.split('-').filter((one) => one !== '')) {
    const last = words.at(-1)
    if (/^\d+$/.test(part) && last !== undefined && /\d$/.test(last))
      words[words.length - 1] = `${last}.${part}`
    else words.push(part)
  }
  const [first = id, ...rest] = words
  const head = /^gpt$/i.test(first)
    ? first.toUpperCase()
    : `${first[0]?.toUpperCase() ?? ''}${first.slice(1)}`
  const said = [head, ...rest].join(' ')
  return said.length <= 40 ? said : `${said.slice(0, 39)}…`
}

/** The longest the box grows before it scrolls, in pixels. */
const TALLEST = 200
/** How long a width change is allowed to settle before the box is measured. */
const RESIZE_MS = 40

/** Said under the box where the browser keeps nothing. */
export const NOT_KEPT = 'This browser is not keeping this. Closing the page loses it.'

/** What the send press says about what is typed: whether it goes, and why not. */
export function sendSaid(words, files) {
  const n = words.length - WORDS_MOST
  if (n > 0) return { goes: false, said: `${n} characters too long to send. Nothing is cut.` }
  if (words.trim() === '')
    return {
      goes: false,
      said: files > 0 ? 'Add a few words to say what it is.' : '',
    }
  return { goes: true, said: '' }
}

/**
 * `on`: `send(words, files)`, `stop()` which answers what came of it,
 * `keep(words, files)`, which keeps the draft and answers whether it is kept, and
 * `history()`, what was said to Tade, oldest first, for ↑, ↓ and ctrl+r (`said-keys.js`),
 * and `whose()`, which orchestrator's box it is (`{ id }`, null for Tade's), for its model chip.
 * The box is made once: the wide column and the screen are the same one.
 */
export function composerOf(ctx, on) {
  const draft = draftStore()
  let files = []
  let pasted = 0
  let signing = null
  let mine = false
  /** Whether the words are kept past the page, and how many files an earlier page had with them. */
  let kept = true
  let lost = 0

  const node = el('form', { class: 'dock talk-dock' })
  const field = el('div', { class: 'composer talk-field' })
  const chips = el('ul', { class: 'chips', attrs: { 'aria-label': 'Goes with the message' } })
  const row = el('div', { class: 'talk-row' })
  const input = el('textarea', {
    attrs: {
      rows: '1',
      'aria-label': 'Ask or tell Tade',
      placeholder: 'Ask or tell Tade',
      enterkeyhint: 'enter',
    },
  })
  const picker = el('input', { attrs: { type: 'file', multiple: '', tabindex: '-1' } })
  picker.hidden = true
  const attach = button('', {
    kind: 'bare talk-clip',
    icon: 'clip',
    label: 'Add a picture or a file',
    does: () => picker.click(),
  })
  const stop = button('Stop', {
    kind: 'talk-stop',
    icon: 'stop',
    label: 'Stop what Tade is doing',
  })
  const stopName = () =>
    stop.setAttribute(
      'aria-label',
      globalThis.matchMedia?.('(max-width: 720px)').matches === true
        ? 'Stop'
        : 'Stop what Tade is doing',
    )
  stopName()
  const send = button('', { kind: 'send', icon: 'send', label: 'Send' })
  send.setAttribute('type', 'submit')
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  const why = el('p', { class: 'quiet' })
  // Said here too: a phone may close a page without asking anything first.
  const loose = el('p', { class: 'quiet talk-loose', text: NOT_KEPT, attrs: { role: 'status' } })
  loose.hidden = true
  const say = (words, bad = false) => {
    came.hidden = words === ''
    classOn(came, 'is-bad', bad)
    textIn(came, words)
  }
  // What was said before, back on ↑, ↓ and ctrl+r, as on the window's line.
  const said = saidKeysOf(input, {
    history: () => on.history?.() ?? [],
    put: (words) => put(words),
    send: () => go(),
  })
  // What can be invoked here, listed on a slash.
  const slash = triggerOn(input, {
    opens: /^\s*\//,
    sources: (list) => [list.slashOf(ctx, () => '/api/talk/skills')],
    over: field,
    put: (words) => put(words),
    failed: (why) => say(why, true),
  })
  // What is said goes after what is typed, to be read before it is sent.
  const mic = micOf({ input, put: (words) => put(words), say })
  // What it runs on and how hard it thinks, changed where you type to it (`talk-model.js`).
  let models = null
  const model = button('', { kind: 'bare talk-model', label: 'What it runs on' })
  model.hidden = true
  model.addEventListener('click', async () => {
    try {
      models ??= (await import('./talk-model.js')).talkModelMenu(
        ctx,
        () => on.whose?.() ?? { id: null },
      )
    } catch (err) {
      say(`The model menu could not be read (${err?.message ?? err}).`, true)
      return
    }
    await models.open(model)
  })
  into(row, attach, input, model, mic.node, stop, send)
  into(field, chips, row)
  into(node, field, said.node, came, why, loose, picker)

  /** The overlay above this box uses its measured height, attachments included. */
  const dockRoom = () => {
    const parent = node.parentNode
    if (parent != null)
      parent.style.setProperty('--dock-h', `${Math.ceil(node.getBoundingClientRect().height)}px`)
  }
  const fit = () => {
    const tall = input.value !== ''
    input.style.height = ''
    if (tall) input.style.height = `${Math.min(input.scrollHeight, TALLEST)}px`
    dockRoom()
  }
  // Hidden, as it is when a draft is put back, it has no height to read. It is read
  // once the box is on the screen, and again where the box is another width.
  let wide = 0
  let resizeDue = null
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => {
      if (resizeDue !== null) return
      resizeDue = setTimeout(() => {
        resizeDue = null
        const moved = row.clientWidth !== wide
        wide = row.clientWidth
        if (moved) fit()
        dockRoom()
      }, RESIZE_MS)
    })
    observer.observe(row)
    observer.observe(node)
  }
  const settle = () => {
    const now = sendSaid(input.value, files.length)
    classOn(send, 'is-quiet', !now.goes)
    if (input.value.length > WORDS_MOST) say(now.said, true)
    else if (came.classList.contains('is-bad') && now.goes) say('')
  }
  const keep = () => {
    draft.set(input.value)
    if (input.value === '') lost = 0
    kept = on.keep(input.value, files.length + lost)
    loose.hidden = kept || input.value.trim() === ''
  }
  const put = (words) => {
    input.value = words
    keep()
    fit()
    settle()
  }

  function go() {
    const words = input.value
    const now = sendSaid(words, files.length)
    if (!mine) return
    slash.close()
    if (!now.goes) {
      if (now.said !== '') say(now.said, true)
      return
    }
    if (isLogin(words)) {
      // Carried out here and never sent as a sentence (`sign-in.js`).
      put('')
      signing ??= signInSheet(ctx)
      void signing.open(send)
      return
    }
    if (files.some((one) => one.reading)) {
      say('A picture is still being read. Press Send again in a moment.')
      return
    }
    const going = files.map(({ key: _key, reading: _reading, ...one }) => one)
    files = []
    put('')
    say('')
    chipsIn()
    on.send(words, going)
  }

  async function take(list) {
    for (const file of list) {
      const no = refusedFor(file, files.length)
      if (no !== '') {
        say(no, true)
        continue
      }
      pasted += 1
      if (lost > 0) say('')
      lost = 0
      const key = `f${pasted}`
      files = [
        ...files,
        { key, reading: true, name: file.name || 'picture', picture: isPicture(file.type) },
      ]
      chipsIn()
      try {
        const read = await readFile(file, pasted)
        files = files.map((one) => (one.key === key ? { ...read, key, reading: false } : one))
      } catch (err) {
        files = files.filter((one) => one.key !== key)
        say(`It was not added: ${err.message}.`, true)
      }
      chipsIn()
    }
  }

  function chipsIn() {
    chips.hidden = files.length === 0
    keep()
    keyed(
      chips,
      files,
      (one) => one.key,
      () => {
        const item = el('li', { class: 'chip' })
        const picture = el('img', { attrs: { alt: '' } })
        picture.hidden = true
        const off = button('', { kind: 'bare', icon: 'close', label: 'Take it off' })
        off.addEventListener('click', () => {
          files = files.filter((one) => one.key !== item.getAttribute('data-key'))
          chipsIn()
          input.focus()
        })
        return into(item, picture, el('span', { class: 'chip-name' }), off)
      },
      (item, one) => {
        const [picture, name, off] = item.children
        const shown = one.shown ?? null
        picture.hidden = shown === null
        if (shown !== null && picture.getAttribute('src') !== shown)
          picture.setAttribute('src', shown)
        textIn(name, one.reading ? `Reading ${one.name}…` : one.name)
        off.setAttribute('aria-label', `Take ${one.name} off`)
      },
    )
    settle()
    dockRoom()
  }

  node.addEventListener('submit', (event) => {
    event.preventDefault()
    go()
  })
  input.addEventListener('input', (event) => {
    said.typed()
    keep()
    fit()
    settle()
    slash.typed(event)
  })
  input.addEventListener('keydown', (event) => {
    if (slash.key(event) || said.key(event)) return
    // Enter sends at a keyboard; on a phone it is the only way to a new line.
    const keyboard = globalThis.matchMedia?.('(pointer: fine)').matches === true
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !keyboard) return
    event.preventDefault()
    go()
  })
  input.addEventListener('paste', (event) => {
    const given = [...(event.clipboardData?.files ?? [])]
    if (given.length === 0) return
    event.preventDefault()
    void take(given)
  })
  picker.addEventListener('change', () => {
    const given = [...picker.files]
    picker.value = ''
    void take(given)
    input.focus()
  })
  stop.addEventListener('click', async () => {
    stop.disabled = true
    say('Stopping…')
    const done = await on.stop()
    stop.disabled = false
    say(done.said, !done.ok)
  })
  // Nothing to draw, and nothing is kept yet: what an earlier page kept is still there.
  chips.hidden = true
  settle()

  return {
    node,
    focus: () => input.focus(),
    /** Files dropped anywhere on the conversation. */
    take: (list) => void take(list),
    /** Put words in the box for Send to send: what a suggestion offers, or a message taken back. */
    put(words, given = [], gone = 0) {
      // What is half typed is kept, above.
      put(input.value.trim() === '' ? words : `${input.value}\n\n${words}`)
      lost += gone
      if (lost > 0) say(lostSaid(lost))
      for (const one of given) {
        pasted += 1
        files = [...files, { ...one, key: `f${pasted}`, reading: false }]
      }
      chipsIn()
      input.focus()
    },
    /** The draft an earlier page kept, back in the box. Nothing typed here is written over. */
    restore(words, gone) {
      if (input.value !== '' || (words === '' && gone === 0)) return
      lost = gone
      input.value = words
      draft.set(words)
      if (gone > 0) say(lostSaid(gone))
      fit()
      settle()
    },
    /** Whether leaving the page would lose something: a file, or words this browser would not keep. */
    losing: () => files.length > 0 || (input.value.trim() !== '' && !kept),
    /** `talk` as the store says it: undefined before anything was read. */
    update(talk, name = 'Tade') {
      mine = talk?.mine === true
      const reason = mine ? '' : reasonFor(talk)
      field.hidden = !mine
      stop.hidden = talk?.busy !== true
      stopName()
      // Beside Stop a phone has no room for all of it.
      input.setAttribute('placeholder', stop.hidden ? `Ask or tell ${name}` : `Ask ${name}`)
      input.setAttribute('aria-label', `Ask or tell ${name}`)
      // `Opus 5.5 ▾`, or where nothing was chosen, a way to choose.
      const runs = talk?.model ? modelShort(talk.model) : 'Model'
      model.hidden = !mine
      textIn(model.querySelector('.btn-words'), `${runs} ▾`)
      model.title = `${name} runs on ${talk?.model ? runs : 'its default model'}`
      why.hidden = reason === ''
      textIn(why, reason)
      dockRoom()
    },
  }
}
