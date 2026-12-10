// A wait on a task of another machine — `vps:api/migrate` — as written while
// machine links kept the other machines' journals here. **None is kept any
// more**, so nothing here can tell whether that task finished: one written
// before is read and said, and holds (evidence may only ever hold), until a
// person changes what the work waits on or starts it anyway; a new one is
// refused where it is written (`waitThereProblem`).

/** A wait as written: on which machine (null for this one), and the task there. */
export interface WaitParsed {
  machine: string | null
  task: string
}

/** `vps:api/migrate` → vps, api/migrate; `api/migrate` → this machine. */
export function parseWait(id: string): WaitParsed {
  const colon = id.indexOf(':')
  const slash = id.indexOf('/')
  if (colon > 0 && (slash < 0 || colon < slash)) {
    return { machine: id.slice(0, colon), task: id.slice(colon + 1) }
  }
  return { machine: null, task: id }
}

/** Whether a wait names another machine. */
export function waitsElsewhere(id: string): boolean {
  return parseWait(id).machine !== null
}

/** Why queued work holds on a wait on another machine: nothing here can see it finish. */
export function heldElsewhere(id: string): string {
  const { machine } = parseWait(id)
  return `${id} is a task on ${machine}, which nothing here can see finish: change what it waits on, or start it anyway`
}

/** Why a wait on another machine cannot be written, or null where the wait is this machine's. */
export function waitThereProblem(waiting: string, id: string): string | null {
  const { machine } = parseWait(id)
  if (machine === null) return null
  return `${waiting} cannot wait on ${id}: it names another machine, and nothing here can see another machine's work — wait only on one tade_queue or tade_status lists`
}
