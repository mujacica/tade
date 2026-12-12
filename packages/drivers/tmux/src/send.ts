// How a write is cut for `send-keys -H`, which takes one argument per byte:
// tmux takes at most 1,000 arguments to a command, so tmux 3.8 refused any
// write past 996 bytes with `command too long`, and a long steer never arrived.
//
// Each part is its own tmux call, a few milliseconds after the last, and a
// program reading keys may take a lone ESC that waited that long for the Escape
// key — which stops an agent. So a part never ends inside a short escape
// sequence (the `\x1b[201~` that closes a bracketed paste is one) or inside a
// character: it ends before either instead.

/** The most bytes one `send-keys -H` carries: under tmux's cap of 1,000 arguments. */
export const SEND_BYTES = 512

/** How far back from a part's end an escape sequence is kept whole. */
const ESCAPE_BYTES = 32

const ESC = 0x1b

/** `bytes` as the parts `send-keys -H` is handed, in order, each at most `size`. */
export function partsOf(bytes: Uint8Array, size = SEND_BYTES): Uint8Array[] {
  const parts: Uint8Array[] = []
  let at = 0
  while (at < bytes.length) {
    let end = Math.min(at + size, bytes.length)
    if (end < bytes.length) end = cutBefore(bytes, at, end)
    parts.push(bytes.subarray(at, end))
    at = end
  }
  return parts
}

/** Where a part from `at` ending at most at `end` ends: never before `at + 1`. */
function cutBefore(bytes: Uint8Array, at: number, end: number): number {
  const floor = Math.max(at + 1, end - ESCAPE_BYTES)
  for (let i = end - 1; i >= floor; i--) if (bytes[i] === ESC) return i
  // A UTF-8 continuation byte is `10xxxxxx`: the character began before it.
  let cut = end
  while (cut > floor && ((bytes[cut] as number) & 0xc0) === 0x80) cut--
  return cut
}
