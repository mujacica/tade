// The clip beside an agent's box and a thread's, and nothing more until it is wanted: what
// picks, shows and hands over pictures and files (`box-files.js`, and its sheet) is read the
// first time the clip is pressed or files are pasted, never with the box.

import { button } from './make.js'

/** `came` says what came of it under the box. The same answers as `box-files.js`'s, read lazily. */
export function boxClipOf(ctx, came) {
  let real = null
  let reading = null
  let field = null
  let input = null
  let chips = null
  const read = () => {
    reading ??= import('./box-files.js').then(({ boxFilesOf }) => {
      real = boxFilesOf(ctx, came)
      real.into(field, input, chips)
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
  const place = (into, given, row, strip, rest) => {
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
    /** A thread's field with `input` and the rest, the clip first; pasted files read it then. */
    into(into, given, ...rest) {
      place(into, given, into, into, rest)
      return this
    },
    /** An agent's field, writing row and the seat above it for attachment chips. */
    intoRow(into, row, strip, given, ...rest) {
      place(into, given, row, strip, rest)
      return this
    },
    count: () => real?.count() ?? 0,
    clear: () => real?.clear(),
    /** Words alone until anything was taken. */
    send: (go) => (real === null ? go([]) : real.send(go)),
  }
}
