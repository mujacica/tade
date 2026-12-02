// The box that says something to Tade: its words, its pictures and files, Send,
// and Stop while Tade is answering.
//
// **What was typed stays until it is sent.** The draft is this page's and not a
// screen's, so going to an agent and back keeps it, and nothing the machine
// sends touches it. Nothing is written into the browser's own storage.

import { classOn, el, into, keyed, textIn } from '../dom.js'
import { isLogin, signInSheet } from '../sign-in.js'
import { draftStore, reasonFor } from '../talk.js'
import { isPicture, readFile, refusedFor } from './attach.js'
import { button } from './make.js'

/** How long a message may be (`ASK_BOUND`). Longer is said, and never cut. */
export const WORDS_MOST = 4_000

/** The longest the box grows before it scrolls, in pixels. */
const TALLEST = 200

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
 * `on`: `send(words, files)`, `stop()` which answers what came of it. The box is
 * made once: the wide column and the screen are the same one.
 */
export function composerOf(ctx, on) {
  const draft = draftStore()
  let files = []
  let pasted = 0
  let signing = null
  let mine = false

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
  const stop = button('Stop', { kind: 'talk-stop', icon: 'stop', label: 'Stop what Tade is doing' })
  const send = button('', { kind: 'send', icon: 'send', label: 'Send' })
  send.setAttribute('type', 'submit')
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  const why = el('p', { class: 'quiet' })
  into(row, attach, input, stop, send)
  into(field, chips, row)
  into(node, field, came, why, picker)

  const say = (words, bad = false) => {
    came.hidden = words === ''
    classOn(came, 'is-bad', bad)
    textIn(came, words)
  }
  const fit = () => {
    const tall = input.value !== ''
    input.style.height = ''
    if (tall) input.style.height = `${Math.min(input.scrollHeight, TALLEST)}px`
  }
  const settle = () => {
    const now = sendSaid(input.value, files.length)
    classOn(send, 'is-quiet', !now.goes)
    if (input.value.length > WORDS_MOST) say(now.said, true)
    else if (came.classList.contains('is-bad') && now.goes) say('')
  }
  const put = (words) => {
    input.value = words
    draft.set(words)
    fit()
    settle()
  }

  function go() {
    const words = input.value
    const now = sendSaid(words, files.length)
    if (!mine) return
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
  }

  node.addEventListener('submit', (event) => {
    event.preventDefault()
    go()
  })
  input.addEventListener('input', () => {
    draft.set(input.value)
    fit()
    settle()
  })
  input.addEventListener('keydown', (event) => {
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
  chipsIn()

  return {
    node,
    focus: () => input.focus(),
    /** Files dropped anywhere on the conversation. */
    take: (list) => void take(list),
    /** Put words in the box for Send to send: what a suggestion offers, or a message taken back. */
    put(words, given = []) {
      // What is half typed is kept, above.
      put(input.value.trim() === '' ? words : `${input.value}\n\n${words}`)
      for (const one of given) {
        pasted += 1
        files = [...files, { ...one, key: `f${pasted}`, reading: false }]
      }
      chipsIn()
      input.focus()
    },
    /** Whether leaving the page would lose something typed. */
    typed: () => input.value.trim() !== '' || files.length > 0,
    /** `talk` as the store says it: undefined before anything was read. */
    update(talk) {
      mine = talk?.mine === true
      const reason = mine ? '' : reasonFor(talk)
      field.hidden = !mine
      stop.hidden = talk?.busy !== true
      why.hidden = reason === ''
      textIn(why, reason)
    },
  }
}
