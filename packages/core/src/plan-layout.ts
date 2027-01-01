// A project's plan, worked out and not drawn: what is in it, which step each
// task is in, what each hangs from, and the counts over it. The window draws it
// in characters (`packages/app/src/plan-graph.ts`) and the away view's page in
// boxes, from a generated copy of this file (`packages/web/scripts/plan-layout.ts`),
// so the two are one plan and not two that agree most days.
//
// Pure, and importing nothing, which is what lets a browser have it.

/** One task waiting on another, by their ids. */
export interface PlanWait {
  from: string
  to: string
}

/**
 * What a plan is of: every task something waits on, and everything that waits,
 * started or not. Work outside every wait is not part of a plan. In the order
 * the tasks came.
 */
export function inPlan(tasks: readonly string[], waits: readonly PlanWait[]): string[] {
  const touched = new Set(waits.flatMap((wait) => [wait.from, wait.to]))
  return tasks.filter((task) => touched.has(task))
}

/**
 * The whole path one task is on: everything it waits on, however far back, and
 * everything that waits on it, however far forward. Its neighbours' neighbours
 * are somebody else's path and are left out.
 */
export function onPath(task: string, waits: readonly PlanWait[]): Set<string> {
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

/** What is said of a plan over it. A count of none is left out. */
export function planCounts(tasks: number, working: number, queued: number): string {
  return [
    tasks > 0 ? `${tasks} ${tasks === 1 ? 'task' : 'tasks'}` : '',
    working > 0 ? `${working} working` : '',
    queued > 0 ? `${queued} waiting to start` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Which column each task goes in, and in what order down it: a task in the
 * column after the last thing it waits on. A wait across more than one column
 * gets a stand-in in each column between, which is drawn as a line.
 */
export function layoutPlan(
  tasks: readonly string[],
  waits: readonly PlanWait[],
): { columns: string[][]; through: Map<string, PlanWait> } {
  const known = new Set(tasks)
  const inside = waits.filter((wait) => known.has(wait.from) && known.has(wait.to))
  const before = new Map<string, string[]>()
  for (const wait of inside) before.set(wait.to, [...(before.get(wait.to) ?? []), wait.from])
  const depth = new Map<string, number>()
  const place = (task: string, seen: Set<string>): number => {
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

  const columns: string[][] = []
  const put = (column: number, id: string) => {
    while (columns.length <= column) columns.push([])
    columns[column]?.push(id)
  }
  for (const task of tasks) put(depth.get(task) ?? 0, task)

  // A wait across columns is carried through each one between by a stand-in.
  const through = new Map<string, PlanWait>()
  const into = new Map<string, string[]>()
  const link = (from: string, to: string) => into.set(to, [...(into.get(to) ?? []), from])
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

  // Twice down and back: each column sorted by where what it waits on sits.
  const rowOf = new Map<string, number>()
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
      const weight = (id: string) => weights.get(id) ?? 0
      column.sort((a, b) => weight(a) - weight(b) || (rowOf.get(a) ?? 0) - (rowOf.get(b) ?? 0))
      for (const [i, id] of column.entries()) rowOf.set(id, i)
    }
  }
  return { columns, through }
}

/** One line of why a plan is in the order it is: a task, and the waits it is behind. */
export interface PlanReason<Wait extends PlanWait> {
  task: string
  /** The line it hangs from, by its place in the list; -1 at the front of a path. */
  parent: number
  /** The wait it hangs from: the last thing it is behind. Null at the front. */
  wait: Wait | null
  /** Every other wait it is on, so no reason is lost. */
  also: Wait[]
}

/**
 * Why each task waits, as the chain it is: the front first, and under it
 * whatever waits on it. The order is `layoutPlan`'s own, so the reasons read in
 * the order the work runs and can never disagree with the drawing over them.
 * `here` is the one being looked at, which is never left out.
 */
export function reasonsOf<Wait extends PlanWait>(
  tasks: readonly string[],
  waits: readonly Wait[],
  here: string | null = null,
): PlanReason<Wait>[] {
  const known = new Set(tasks)
  const inside = waits.filter(
    (wait) => known.has(wait.from) && known.has(wait.to) && wait.from !== wait.to,
  )
  if (inside.length === 0) return []
  // Where the layout put each piece: which step it is in, and the order down it.
  const step = new Map<string, number>()
  const rank = new Map<string, number>()
  for (const [c, column] of layoutPlan(tasks, inside).columns.entries()) {
    for (const id of column) {
      if (!known.has(id) || rank.has(id)) continue
      step.set(id, c)
      rank.set(id, rank.size)
    }
  }
  // What it hangs from is the last of its waits — the deepest step it is
  // behind; the rest are said under it, so no reason is lost.
  const into = new Map<string, Wait[]>()
  for (const wait of inside) into.set(wait.to, [...(into.get(wait.to) ?? []), wait])
  for (const on of into.values())
    on.sort(
      (a, b) =>
        (step.get(b.from) ?? 0) - (step.get(a.from) ?? 0) ||
        (rank.get(a.from) ?? 0) - (rank.get(b.from) ?? 0),
    )
  const touched = new Set(inside.flatMap((wait) => [wait.from, wait.to]))
  const under = new Map<string | null, string[]>()
  for (const task of rank.keys()) {
    if (!touched.has(task)) continue
    const parent = into.get(task)?.[0]?.from ?? null
    under.set(parent, [...(under.get(parent) ?? []), task])
  }

  const walked: { task: string; parent: number }[] = []
  const listed = new Set<string>()
  const hung = new Set<number>()
  const walk = (task: string, parent: number) => {
    if (listed.has(task)) return
    listed.add(task)
    const at = walked.length
    walked.push({ task, parent })
    if (parent >= 0) hung.add(parent)
    for (const child of under.get(task) ?? []) walk(child, at)
  }
  for (const task of under.get(null) ?? []) walk(task, -1)
  // Work a ring of waits kept out of the walk is still work: it is said too.
  for (const task of rank.keys()) if (touched.has(task)) walk(task, -1)

  // A piece at the front of a path that nothing hangs from has no reason of
  // its own and nothing under it: whatever waits on it says so itself, under
  // the wait it hangs from. Leaving it in is a line that says nothing — unless
  // it is the one you are looking at, which is never left out.
  const out: PlanReason<Wait>[] = []
  const at = new Map<number, number>()
  for (const [i, one] of walked.entries()) {
    if (one.parent < 0 && !hung.has(i) && one.task !== here) continue
    at.set(i, out.length)
    const [wait = null, ...also] = into.get(one.task) ?? []
    out.push({ task: one.task, parent: at.get(one.parent) ?? -1, wait, also })
  }
  return out
}
