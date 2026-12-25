// GENERATED from @tade/core's said-history.ts by packages/web/scripts/said-history.ts:
// change that file and run the script, never this one, and read that one: its
// types and comments are taken off so a browser can import it, and it is laid
// out by the formatter.

export const SAID_MOST = 1_000

export function remembered(history, said, most = SAID_MOST) {
  if (said.trim() === '') return [...history]
  const next = history.at(-1) === said ? [...history] : [...history, said]
  return next.length > most ? next.slice(next.length - most) : next
}

export function historyMatch(history, search) {
  const query = search.query.toLowerCase()
  let skipped = 0
  for (let i = history.length - 1; i >= 0; i--) {
    const line = history[i] ?? ''
    if (!line.toLowerCase().includes(query)) continue
    if (skipped === search.skip) return line
    skipped++
  }
  return null
}

export function startSearch(history, line) {
  const found = historyMatch(history, { query: '', skip: 0 })
  return {
    search: { query: '', skip: 0, draft: line, missing: found === null },
    line: found ?? line,
  }
}

export function searchStep(search, history, line, key, text) {
  const looking = (next) => {
    const found = historyMatch(history, next)
    return {
      search: { ...search, ...next, missing: found === null },
      line: found ?? line,
      send: false,
    }
  }
  if (key === 'ctrl+r') {
    const further = { query: search.query, skip: search.skip + 1 }
    return historyMatch(history, further) === null
      ? { search, line, send: false }
      : looking(further)
  }
  if (key === 'escape' || key === 'ctrl+g') return { search: null, line: search.draft, send: false }
  const keep = (send) => ({
    search: null,
    line: search.missing ? search.draft : line,
    send: send && !search.missing,
  })
  if (key === 'enter') return keep(true)
  if (key === 'left' || key === 'right' || key === 'up' || key === 'down' || key === 'tab')
    return keep(false)
  if (key === 'backspace') return looking({ query: search.query.slice(0, -1), skip: 0 })
  if (text.length > 0 && ![...text].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127))
    return looking({ query: search.query + text, skip: 0 })
  return { search, line, send: false }
}

export const NOT_WALKING = { at: -1, draft: '' }

export function walkStep(history, walk, way, line) {
  const at = walk.at - way
  if (history.length === 0 || at < -1 || at >= history.length) return null
  const draft = walk.at === -1 ? line : walk.draft
  if (at === -1) return { walk: NOT_WALKING, line: draft }
  return { walk: { at, draft }, line: history[history.length - 1 - at] ?? '' }
}
