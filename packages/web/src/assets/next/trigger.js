// A character that opens a list over a box as it is typed: `/` for what can be invoked. The list
// (`trigger-list.js`) is read the first time one is, so a page nobody types it on never pays for it.

/**
 * `on`: `opens`, what the words look like once one may have been typed; `sources(list)`, what each
 * character lists, made from the list's own file; `over`, the node it is drawn before; `put(words)`,
 * as the box puts words in itself; `failed(why)`. `key(event)` goes first in the box's own keydown,
 * and answers whether it took the key.
 */
export function triggerOn(input, on) {
  let list = null
  let reading = null
  return {
    typed(event) {
      if (list !== null) list.typed(event)
      else if (reading === null && on.opens.test(input.value))
        reading = import('./trigger-list.js').then(
          (made) => {
            list = made.triggerList(input, { ...on, sources: on.sources(made) })
            list.typed(event)
          },
          (err) => {
            reading = null
            on.failed(`The list could not be read: ${err.message}`)
          },
        )
    },
    key: (event) => list?.key(event) === true,
    close: () => list?.close(),
  }
}
