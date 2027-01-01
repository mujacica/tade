// The clip beside an agent's box and a thread's, and nothing more until it is wanted: what
// picks, shows and hands over pictures and files (`box-files.js`, and its sheet) is read the
// first time the clip is pressed or files are pasted, never with the box.

import { el } from '../dom.js'
import { button } from './make.js'

/** `came` says what came of it under the box. The same answers as `box-files.js`'s, read lazily. */
export function boxClipOf(ctx, came) {
  let real = null
  let reading = null
  let field = null
  let input = null
  let chips = null
  let place = ''
  const read = () => {
    reading ??= import('./box-files.js').then(({ boxFilesOf }) => {
      real = boxFilesOf(ctx, came)
      real.into(field, input, chips)
      real.at(place)
      clip.replaceWith(real.clip)
      return real
    })
    return reading
  }
  const clip = button('', {
    kind: 'bare talk-clip',
    icon: 'clip',
    label: 'Add a picture or a file',
    does: () => void read().then((one) => one.picker.click()),
  })
  const seat = (into, given, row, strip, rest) => {
    field = into
    input = given
    chips = strip
    // No microphone where the browser has no dictation: an append would write the word null.
    row.append(clip, input, ...rest.filter((one) => one != null))
    input.addEventListener('paste', (event) => {
      const files = [...(event.clipboardData?.files ?? [])]
      if (files.length === 0 || real !== null) return
      event.preventDefault()
      void read().then((one) => one.take(files))
    })
  }
  return {
    /** A box's field, its writing row and the seat above that for attachment chips (a thread's: its field). */
    intoRow(into, row, strip, given, ...rest) {
      seat(into, given, row, strip, rest)
      return this
    },
    count: () => real?.count() ?? 0,
    clear: () => real?.clear(),
    /** Files given any other way: dropped on what the box is under. */
    take: (list) => void read().then((one) => one.take(list)),
    /** One box for many places: what is in it is each one's own. */
    at(next) {
      place = next
      real?.at(next)
    },
    /** What is in it, taken out to go with words; `send` puts it back where they were not taken. */
    lift: () => real?.lift() ?? { files: [], back() {} },
    /** Words alone until anything was taken. */
    send: (go, lifted) => (real === null ? go([]) : real.send(go, lifted)),
  }
}
