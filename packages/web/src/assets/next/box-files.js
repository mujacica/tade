// Pictures and files beside the words of a box that is not Tade's: an agent's (`pane.js`) and a
// thread's (`threads-screen.js`), read by the clip there (`box-clip.js`) the first time it is pressed. Picked with the clip, pasted or dropped, made small enough to
// send (`attach.js`), shown as a thumbnail in a strip over the box, and handed over before the
// words, each by the id `/api/ask/file` gave — so the words name ids, never a path.
//
// What goes with one message is `FILES_MOST` files of `BYTES_MOST` each at most, a large photo
// drawn smaller first; a file that cannot go is refused by name and why, never left out in silence.
// Never kept past the page, as Tade's box keeps none (`composer.js`).

import { el, into, keyed, textIn } from '../dom.js'
import { isPicture, readFile, refusedFor } from './attach.js'
import { button } from './make.js'
import { sheetRead } from './pane-later.js'

/**
 * `came` is where the box says what came of something. Answers the clip, the strip, `take` for
 * files given any other way, and `send(go)`: each handed over, then `go(ids)` — the strip
 * cleared where what it answers is `ok`, and kept with the words where it is not.
 */
export function boxFilesOf(ctx, came, changed = () => {}) {
  // Its few rules, read with the first box that has it; a sheet that did not come only looks plainer.
  sheetRead('box-files-sheet', 'box-files.css').catch(() => {})
  // Shown where it says something; hiding it again is the box's own (`textIn` alone in a thread's).
  const say = (words, bad = false) => {
    textIn(came, words)
    came.classList.toggle('is-bad', bad)
    if (words !== '') came.hidden = false
  }
  let files = []
  /** Where the box is, and what waits in it at each other place (`at`). */
  let here = ''
  const left = new Map()
  let n = 0
  const picker = el('input', { attrs: { type: 'file', multiple: '', tabindex: '-1' } })
  picker.hidden = true
  const clip = button('', {
    kind: 'bare talk-clip',
    icon: 'clip',
    label: 'Add a picture or a file',
    does: () => picker.click(),
  })
  const strip = el('ul', { class: 'chips box-files', attrs: { 'aria-label': 'Goes with it' } })
  strip.hidden = true

  async function take(list) {
    for (const file of list) {
      const no = refusedFor(file, files.length)
      if (no !== '') {
        say(no, true)
        continue
      }
      n += 1
      const key = `b${n}`
      const name = file.name || 'picture'
      const one = { key, reading: true, name, picture: isPicture(file.type), id: null }
      files = [...files, one]
      draw()
      try {
        // Written on the one it is, wherever the box has gone since.
        Object.assign(one, { id: null }, await readFile(file, n), { key, reading: false })
      } catch (err) {
        without([one])
        say(`It was not added: ${err.message}.`, true)
      }
      draw()
    }
  }

  /** Out of the box, here or at any other place. */
  function without(gone) {
    files = files.filter((one) => !gone.includes(one))
    for (const [place, held] of left)
      left.set(
        place,
        held.filter((one) => !gone.includes(one)),
      )
  }

  function draw() {
    strip.hidden = files.length === 0
    keyed(
      strip,
      files,
      (one) => one.key,
      () => {
        const item = el('li', { class: 'chip' })
        const picture = el('img', { attrs: { alt: '' } })
        picture.hidden = true
        const off = button('', { kind: 'bare', icon: 'close', label: 'Take it off' })
        off.addEventListener('click', () => {
          files = files.filter((one) => one.key !== item.getAttribute('data-key'))
          draw()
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
    changed()
  }

  picker.addEventListener('change', () => {
    const given = [...picker.files]
    picker.value = ''
    void take(given)
  })

  return {
    clip,
    strip,
    picker,
    /**
     * Into a box's field that has `input` already (`box-clip.js`, which read this on the clip's
     * first press): the strip above its writing row and the picker, its pastes taken from now on.
     * An agent gives the seat above its writing row; a thread's strip starts its own field.
     */
    into(field, input, seat = field) {
      if (seat === field) field.prepend(strip)
      else seat.append(strip)
      field.append(picker)
      input.addEventListener('paste', (event) => this.pasted(event))
      return this
    },
    take: (list) => void take(list),
    /** Files in a paste, taken rather than typed; true where there were some. */
    pasted(event) {
      const given = [...(event.clipboardData?.files ?? [])]
      if (given.length === 0) return false
      event.preventDefault()
      void take(given)
      return true
    },
    count: () => files.length,
    /**
     * Each one handed over (`/api/ask/file`), once: the ids to send with the words, null where
     * one is still being read or was not taken — said under the box, and nothing is sent.
     */
    async ids(going = files) {
      if (going.length === 0) return []
      if (going.some((one) => one.reading)) {
        say('A picture is still being read. Press Send again in a moment.', true)
        return null
      }
      const ids = []
      for (const one of going) {
        if (one.id === null) {
          const answer = await ctx.ask('POST', '/api/ask/file', { name: one.name, data: one.data })
          const id = answer.status === 200 ? (answer.body?.id ?? null) : null
          if (id === null) {
            say(`${one.name} was not taken: ${ctx.sentence(answer)}`, true)
            return null
          }
          one.id = id
        }
        ids.push(one.id)
      }
      return ids
    },
    clear() {
      files = []
      draw()
    },
    /** The box is at another place: what was left in it there is shown, and what is here waits. */
    at(place) {
      if (place === here) return
      left.set(here, files)
      files = left.get(place) ?? []
      left.delete(place)
      here = place
      draw()
    },
    /** What is in it, out of it: `{ files, back() }`, where `back` puts it where it was. */
    lift() {
      const from = here
      const going = files
      files = []
      draw()
      return {
        files: going,
        back() {
          if (from === here) files = [...going, ...files]
          else left.set(from, [...going, ...(left.get(from) ?? [])])
          draw()
        },
      }
    },
    /** `lifted` is what `lift` took out, for words that go later than they left the box. */
    async send(go, lifted = null) {
      const ids = await this.ids(lifted?.files)
      const got = ids === null ? { ok: false } : await go(ids)
      if (!got.ok) lifted?.back()
      else if (lifted === null) this.clear()
      return got
    },
  }
}
