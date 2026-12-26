// The primary press for a row's state, beside the pane that draws it.

/**
 * The one press an agent's head offers for the state it is in, or none: Stop
 * while it works, Start when it can open, or Done when its turn is over. A
 * question is answered where it asks; the rest is in the menu.
 */
export function primaryOf(row, list) {
  if (row === null) return null
  const want = PRIMARY[row.group] ?? []
  for (const verb of want) {
    const one = list.find((each) =>
      verb === 'queue-start'
        ? each.verb === 'queue' && each.typed.change === 'start'
        : each.verb === verb,
    )
    if (one !== undefined) return one
  }
  return null
}

const PRIMARY = {
  work: ['stop'],
  idle: ['done'],
  review: ['done'],
  fail: ['start', 'done'],
  done: ['start'],
  queue: ['queue-start', 'start'],
  off: ['start'],
}
