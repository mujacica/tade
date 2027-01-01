// What changed between two writings of one document: its lines compared, and in
// a line that was changed the words that were. Pure (`test/desk-doc-versions.test.ts`).

/** How many differences are looked for before all of it is said to have changed. */
const MOST = 2_000
/** How many lines are kept round a change; longer runs of the same are folded. */
export const ROUND = 2

/**
 * Two lists compared (Myers): `[sign, item]` in order, ' ' for what both have,
 * '-' for what only the first has and '+' for the second's.
 */
export function changesOf(was, now, most = MOST) {
  let start = 0
  while (start < was.length && start < now.length && was[start] === now[start]) start += 1
  let end = 0
  while (
    end < was.length - start &&
    end < now.length - start &&
    was[was.length - 1 - end] === now[now.length - 1 - end]
  )
    end += 1
  const a = was.slice(start, was.length - end)
  const b = now.slice(start, now.length - end)
  const same = (list) => list.map((one) => [' ', one])
  return [
    ...same(was.slice(0, start)),
    ...between(a, b, most),
    ...same(was.slice(was.length - end)),
  ]
}

function between(a, b, most) {
  const all = [...a.map((one) => ['-', one]), ...b.map((one) => ['+', one])]
  if (a.length === 0 || b.length === 0) return all
  const limit = Math.min(a.length + b.length, most)
  const far = new Int32Array(2 * limit + 3)
  const mid = limit + 1
  const steps = []
  const downAt = (v, c, k, d) => k === -d || (k !== d && v[c + k - 1] < v[c + k + 1])
  for (let d = 0; d <= limit; d += 1) {
    // What was reached before this step, from -d to d: all that going back asks of it.
    steps.push(far.slice(mid - d - 1, mid + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x = downAt(far, mid, k, d) ? far[mid + k + 1] : far[mid + k - 1] + 1
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x += 1
      far[mid + k] = x
      if (x >= a.length && x - k >= b.length) return back(a, b, steps, downAt)
    }
  }
  return all
}

function back(a, b, steps, downAt) {
  const out = []
  let x = a.length
  let y = b.length
  for (let d = steps.length - 1; d >= 0; d -= 1) {
    const v = steps[d]
    const c = d + 1
    const k = x - y
    const from = downAt(v, c, k, d) ? k + 1 : k - 1
    const wasX = d === 0 ? 0 : v[c + from]
    const wasY = d === 0 ? 0 : wasX - from
    while (x > wasX && y > wasY) {
      x -= 1
      y -= 1
      out.push([' ', a[x]])
    }
    if (d === 0) break
    if (x === wasX) out.push(['+', b[--y]])
    else out.push(['-', a[--x]])
  }
  return out.reverse()
}

const wordsOf = (line) => line.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? []

/** One line as `[text, isChanged]` parts, against the one it was or became; whole where little is the same. */
function partsOf(was, now) {
  const all = changesOf(wordsOf(was), wordsOf(now), 400)
  const same = all.reduce((sum, [sign, word]) => sum + (sign === ' ' ? word.trim().length : 0), 0)
  if (same * 3 < Math.max(was.length, now.length)) return [[[was, false]], [[now, false]]]
  const side = (mark) => {
    const parts = []
    for (const [sign, word] of all) {
      if (sign !== ' ' && sign !== mark) continue
      const last = parts.at(-1)
      if (last?.[1] === (sign === mark)) last[0] += word
      else parts.push([word, sign === mark])
    }
    return parts
  }
  return [side('-'), side('+')]
}

/**
 * The lines to draw: `{ sign, parts }`, and `{ same: lines }` for a run that is the same in both and
 * too long to be worth showing. Nothing at all where nothing changed.
 */
export function linesOf(was, now) {
  const all = changesOf(was.split('\n'), now.split('\n'))
  if (all.every(([sign]) => sign === ' ')) return []
  const out = []
  for (let at = 0; at < all.length; ) {
    const until = (sign, from) => {
      let to = from
      while (to < all.length && all[to][0] === sign) to += 1
      return to
    }
    const plain = (ones) => ones.map(([sign, text]) => ({ sign, parts: [[text, false]] }))
    if (all[at][0] === ' ') {
      const to = until(' ', at)
      const run = plain(all.slice(at, to))
      const head = at === 0 ? 0 : ROUND
      const tail = to === all.length ? 0 : ROUND
      if (run.length <= head + tail + 1) out.push(...run)
      else
        out.push(
          ...run.slice(0, head),
          { same: run.slice(head, run.length - tail) },
          ...run.slice(run.length - tail),
        )
      at = to
      continue
    }
    const gone = until('-', at)
    const came = until('+', gone)
    const old = plain(all.slice(at, gone))
    const made = plain(all.slice(gone, came))
    // Line for line, as far as both go: a changed line is most often the one in its place.
    for (let n = 0; n < Math.min(old.length, made.length); n += 1)
      [old[n].parts, made[n].parts] = partsOf(old[n].parts[0][0], made[n].parts[0][0])
    out.push(...old, ...made)
    at = Math.max(came, at + 1)
  }
  return out
}
