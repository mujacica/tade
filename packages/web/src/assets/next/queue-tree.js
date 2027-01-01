// The SMART QUEUE as the window's side draws it (`view/queue.ts`, `model.ts`'s `queueTree`):
// what comes next first, and under each piece whatever waits on it, shifted right of it and
// joined to it by a line. Pure, and the page's own copy of the window's rules, held to them by
// `test/desk-queue-tree.test.ts`.

/** Which comes first among siblings: held, ready, waiting, at a time, paused (`QUEUE_RANK`). */
const RANK = { held: 0, ready: 1, waiting: 2, scheduled: 3, paused: 4, there: 5 }

/** The two places in the tree the filter looks (`QUEUE_SCOPES`): all of it, or its front. */
export const QUEUE_SCOPES = ['all', 'next']

/** What a piece still waits on: what its state names (`stillAfter`). */
const afterOf = (row) => (row.queued.state.kind === 'waiting' ? row.queued.state.on : [])

/**
 * The queue's rows in the resolved tree's order, each with how deep it is and what it hangs
 * from (`queueTree`): the deepest queued piece it waits on, or nothing at the front.
 */
export function queueTreeOf(rows) {
  const by = new Map(rows.map((row) => [row.id, row]))
  const order = new Map(rows.map((row, at) => [row.id, at]))
  const depths = new Map()
  const depthOf = (id, seen) => {
    if (depths.has(id)) return depths.get(id)
    // A plan that waits on itself is a plan nobody can order: it stops here.
    if (seen.has(id)) return 0
    seen.add(id)
    const waits = afterOf(by.get(id))
    const at =
      waits.length === 0
        ? 0
        : 1 + Math.max(...waits.map((on) => (by.has(on) ? depthOf(on, seen) : 0)))
    depths.set(id, at)
    return at
  }
  for (const row of rows) depthOf(row.id, new Set())
  const at = (row) => Date.parse(row.queued.state.at ?? '') || 0
  const first = (a, b) =>
    (RANK[by.get(a).queued.state.kind] ?? 6) - (RANK[by.get(b).queued.state.kind] ?? 6) ||
    at(by.get(a)) - at(by.get(b)) ||
    order.get(a) - order.get(b)
  const under = new Map()
  for (const row of rows) {
    const parent =
      afterOf(row)
        .filter((on) => by.has(on) && on !== row.id)
        .sort((a, b) => depths.get(b) - depths.get(a) || order.get(a) - order.get(b))[0] ?? null
    under.set(parent, [...(under.get(parent) ?? []), row.id])
  }
  for (const ids of under.values()) ids.sort(first)
  const out = []
  const listed = new Set()
  const walk = (id, parent) => {
    if (listed.has(id)) return
    listed.add(id)
    out.push({ row: by.get(id), depth: depths.get(id) ?? 0, parent })
    for (const child of under.get(id) ?? []) walk(child, id)
  }
  for (const id of under.get(null) ?? []) walk(id, null)
  // Work a ring of waits kept out of the walk is still work: it is listed too.
  for (const id of [...by.keys()].sort(first)) walk(id, null)
  return out
}

/**
 * Whether the filter shows a piece (`shownBy`): `all` everything, `next` the front of the tree
 * that starts by itself — never held or paused work, each of which needs somebody.
 */
export function shownBy(scope, one) {
  if (scope === 'all') return true
  if (one.parent !== null) return false
  return ['ready', 'waiting', 'scheduled'].includes(one.row.queued.state.kind)
}

/**
 * The lines to the left of each piece (`treeStems`): `stem` before its mark, hanging it from
 * what it waits on by a turn, and `bars` under it, carrying the lines of what is still to come.
 */
export function stemsOf(shown) {
  const index = new Map(shown.map((one, i) => [one.row.id, i]))
  const parents = shown.map((one) => (one.parent === null ? -1 : (index.get(one.parent) ?? -1)))
  const front = shown.length === 0 ? 0 : Math.min(...shown.map((one) => one.depth))
  const last = new Map()
  for (const [j, up] of parents.entries()) last.set(up, j)
  const more = (of, after) => (last.get(of) ?? -1) > after
  const chainOf = (i) => {
    const chain = []
    for (let up = parents[i]; up >= 0; up = parents[up]) chain.unshift(up)
    return chain
  }
  const column = (i) => Math.max(0, shown[i].depth - front)
  return parents.map((parent, i) => {
    const at = column(i)
    const cells = Array.from({ length: at }, () => '  ')
    for (const up of chainOf(i)) {
      const c = Math.min(column(up), at - 1)
      if (c >= 0 && more(up, i)) cells[c] = '│ '
    }
    const stem =
      at === 0
        ? ''
        : `${cells.slice(0, -1).join('')}${parent < 0 ? '  ' : more(parent, i) ? '├─' : '╰─'}`
    return { stem, bars: `${cells.join('')}${more(i, i) ? '│' : ' '}`.trimEnd() }
  })
}

/** Who asked, as short as the row under a name needs (`askedMark`): ❯ you, ◆ the orchestrator. */
export function askedMark(origin) {
  if (!origin || origin.kind === 'you') return '❯'
  return origin.kind === 'orchestrator' ? '◆' : origin.name
}

/**
 * What a queued piece waits for, after who asked (`queueSays`): `◆ after refill-limiter — why`,
 * `❯ waiting for room`. The project's own name comes off what it waits on (`inProject`).
 */
export function queueSays(row, project) {
  const mark = askedMark(row.task?.origin)
  const from = [...mark].length === 1 ? `${mark} ` : `${mark} · `
  const own = (id) => (id.startsWith(`${project}/`) ? id.slice(project.length + 1) : id)
  const state = row.queued.state
  switch (state.kind) {
    case 'held':
      return `${from}${state.because}`
    case 'waiting': {
      const [on, ...rest] = state.on
      if (on === undefined) return `${from}waits its turn`
      const why = row.queued.waitsOn?.find((one) => one.task === on)?.why?.words?.trim() ?? ''
      return `${from}after ${own(on)}${rest.length > 0 ? ` +${rest.length}` : ''}${why ? ` — ${why}` : ''}`
    }
    case 'ready':
      return `${from}waiting for room`
    case 'scheduled':
      return `${from}waits for its time`
    case 'paused':
      return `${from}paused`
    default:
      return `${from}${state.why ?? 'waits on another machine'}`
  }
}

/**
 * Its glyph and what its right says (`queueLook`): `next` for the one only waiting for room,
 * `2 ahead` at the front of the tree behind two agents, a time, `held`, `paused`.
 */
export function queueLook(row, front, clock) {
  const state = row.queued.state
  switch (state.kind) {
    case 'held':
      return { glyph: '!', tone: 'need', when: 'held' }
    case 'ready':
      return { glyph: '◌', tone: 'work', when: 'next' }
    case 'waiting':
      return {
        glyph: '◌',
        tone: 'queue',
        when: front && state.on.length > 0 ? `${state.on.length} ahead` : '',
      }
    case 'scheduled':
      return { glyph: '◷', tone: 'queue', when: clock(state.at) }
    case 'paused':
      return { glyph: '‖', tone: 'parked', when: 'paused' }
    default:
      return { glyph: '◌', tone: 'queue', when: '' }
  }
}

/** The first line of what its agent will be told, as a dimmed quote; '' where nobody said. */
export function toldOf(row) {
  const line = (row.task?.intent?.words ?? '').trim().split('\n')[0]?.trim() ?? ''
  return line === '' ? '' : `“${line}”`
}

/** Every wait of a queued piece, those its state names and nobody wrote down included. */
export function waitsOf(queued) {
  const written = queued.waitsOn ?? []
  const more = afterOf({ queued }).filter((task) => !written.some((one) => one.task === task))
  return [...written, ...more.map((task) => ({ task, why: null }))]
}

/** Whether a row is a project's own work, queued or started: what a plan may be of. */
export const worksIn = (row, project) =>
  row.project === project && (row.kind === 'task' || row.kind === 'queue')

/**
 * Every wait planned in a project, started or not (`model.ts`'s `planned`): queued work's are its
 * queue row's, and a started task's are kept on the task (`GlanceTask.waitsOn`).
 */
export const waitsIn = (rows, project) =>
  rows
    .filter((row) => worksIn(row, project))
    .flatMap((row) =>
      (row.queued ? waitsOf(row.queued) : (row.task?.waitsOn ?? [])).map((one) => ({
        from: one.task,
        to: row.id,
        why: one.why?.words ?? '',
      })),
    )
