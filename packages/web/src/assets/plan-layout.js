// GENERATED from @tade/core's plan-layout.ts by packages/web/scripts/plan-layout.ts:
// change that file and run the script, never this one, and read that one: its
// types and comments are taken off so a browser can import it, and it is laid
// out by the formatter.

export function inPlan(tasks, waits) {
  const touched = new Set(waits.flatMap((wait) => [wait.from, wait.to]))
  return tasks.filter((task) => touched.has(task))
}

export function onPath(task, waits) {
  const kept = new Set([task])
  for (const back of [true, false]) {
    const edge = [task]
    while (edge.length > 0) {
      const one = edge.pop()
      for (const wait of waits) {
        if ((back ? wait.to : wait.from) !== one) continue
        const next = back ? wait.from : wait.to
        if (kept.has(next)) continue
        kept.add(next)
        edge.push(next)
      }
    }
  }
  return kept
}

export function planCounts(tasks, working, queued) {
  return [
    tasks > 0 ? `${tasks} ${tasks === 1 ? 'task' : 'tasks'}` : '',
    working > 0 ? `${working} working` : '',
    queued > 0 ? `${queued} waiting to start` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

export function layoutPlan(tasks, waits) {
  const known = new Set(tasks)
  const inside = waits.filter((wait) => known.has(wait.from) && known.has(wait.to))
  const before = new Map()
  for (const wait of inside) before.set(wait.to, [...(before.get(wait.to) ?? []), wait.from])
  const depth = new Map()
  const place = (task, seen) => {
    const found = depth.get(task)
    if (found !== undefined) return found
    if (seen.has(task)) return 0
    seen.add(task)
    const on = before.get(task) ?? []
    const at = on.length === 0 ? 0 : 1 + Math.max(...on.map((from) => place(from, seen)))
    depth.set(task, at)
    return at
  }
  for (const task of tasks) place(task, new Set())

  const columns = []
  const put = (column, id) => {
    while (columns.length <= column) columns.push([])
    columns[column]?.push(id)
  }
  for (const task of tasks) put(depth.get(task) ?? 0, task)

  const through = new Map()
  const into = new Map()
  const link = (from, to) => into.set(to, [...(into.get(to) ?? []), from])
  for (const wait of inside) {
    const from = depth.get(wait.from) ?? 0
    const to = depth.get(wait.to) ?? 0
    let previous = wait.from
    for (let column = from + 1; column < to; column++) {
      const id = `⋯${wait.from}→${wait.to}@${column}`
      through.set(id, wait)
      put(column, id)
      link(previous, id)
      previous = id
    }
    link(previous, wait.to)
  }

  const rowOf = new Map()
  const note = () => {
    for (const column of columns) {
      for (const [i, id] of column.entries()) rowOf.set(id, i)
    }
  }
  note()
  for (let pass = 0; pass < 2; pass++) {
    for (const column of columns.slice(1)) {
      const weights = new Map(
        column.map((id) => {
          const from = (into.get(id) ?? []).map((one) => rowOf.get(one) ?? 0)
          const mean =
            from.length === 0 ? (rowOf.get(id) ?? 0) : from.reduce((a, b) => a + b, 0) / from.length
          return [id, mean]
        }),
      )
      const weight = (id) => weights.get(id) ?? 0
      column.sort((a, b) => weight(a) - weight(b) || (rowOf.get(a) ?? 0) - (rowOf.get(b) ?? 0))
      for (const [i, id] of column.entries()) rowOf.set(id, i)
    }
  }
  return { columns, through }
}

export function reasonsOf(tasks, waits, here = null) {
  const known = new Set(tasks)
  const inside = waits.filter(
    (wait) => known.has(wait.from) && known.has(wait.to) && wait.from !== wait.to,
  )
  if (inside.length === 0) return []
  const step = new Map()
  const rank = new Map()
  for (const [c, column] of layoutPlan(tasks, inside).columns.entries()) {
    for (const id of column) {
      if (!known.has(id) || rank.has(id)) continue
      step.set(id, c)
      rank.set(id, rank.size)
    }
  }
  const into = new Map()
  for (const wait of inside) into.set(wait.to, [...(into.get(wait.to) ?? []), wait])
  for (const on of into.values())
    on.sort(
      (a, b) =>
        (step.get(b.from) ?? 0) - (step.get(a.from) ?? 0) ||
        (rank.get(a.from) ?? 0) - (rank.get(b.from) ?? 0),
    )
  const touched = new Set(inside.flatMap((wait) => [wait.from, wait.to]))
  const under = new Map()
  for (const task of rank.keys()) {
    if (!touched.has(task)) continue
    const parent = into.get(task)?.[0]?.from ?? null
    under.set(parent, [...(under.get(parent) ?? []), task])
  }

  const walked = []
  const listed = new Set()
  const hung = new Set()
  const walk = (task, parent) => {
    if (listed.has(task)) return
    listed.add(task)
    const at = walked.length
    walked.push({ task, parent })
    if (parent >= 0) hung.add(parent)
    for (const child of under.get(task) ?? []) walk(child, at)
  }
  for (const task of under.get(null) ?? []) walk(task, -1)
  for (const task of rank.keys()) if (touched.has(task)) walk(task, -1)

  const out = []
  const at = new Map()
  for (const [i, one] of walked.entries()) {
    if (one.parent < 0 && !hung.has(i) && one.task !== here) continue
    at.set(i, out.length)
    const [wait = null, ...also] = into.get(one.task) ?? []
    out.push({ task: one.task, parent: at.get(one.parent) ?? -1, wait, also })
  }
  return out
}
