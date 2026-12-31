// The open terminals on the machine in view: the drawer's quiet count on a phone or Duo, and the tabs
// beside the orchestrator on a desk or tablet (`shell-beside.js`). A failed look keeps the last list that could
// be read; an answer from the machine just left never paints this one.

/** Opened in the window or by the orchestrator, one is a tab here about this long after. */
export const TERMINAL_LIST_MS = 2_000

const NONE = Object.freeze({ shells: Object.freeze([]), acts: false, opens: false, read: false })

export function terminalsHeld({ ask, place, paint, every = TERMINAL_LIST_MS }) {
  let held = NONE
  let at = 0
  let last = 0
  let machine = null
  let era = 0
  /** How many lists were read: one opened since the last is not closed for not being in it. */
  let reads = 0

  /** What a look answered, this one's or the terminal screen's own: false where it could not say. */
  function take(answer) {
    if (answer.status !== 200 || !Array.isArray(answer.body?.shells)) return
    reads += 1
    // Only terminals a person opened: an agent's screen is on the agent's own page.
    const shells = answer.body.shells.filter((one) => one.agent !== true)
    const { acts, opens } = answer.body
    const next = { shells, acts: acts === true, opens: opens === true, read: true }
    if (JSON.stringify(next) === JSON.stringify(held)) return
    held = next
    paint()
  }

  async function look(forMachine, forEra) {
    const answer = await ask('GET', '/api/shells')
    if (forEra === era && place() === forMachine) take(answer)
  }

  return {
    /** The list as it was last read, asked for again where that is a while ago. */
    now(now) {
      last = now
      const here = place()
      if (here !== machine) {
        machine = here
        held = NONE
        at = 0
        era += 1
      }
      if (now - at > every) {
        at = now
        const current = ++era
        void look(here, current)
      }
      return held
    },
    /** How many lists were read so far. */
    reads: () => reads,
    /** Look at once, for one just opened elsewhere on the page; answers the reads it will be known by. */
    again() {
      at = last
      const current = ++era
      void look(machine, current)
      return reads + 1
    },
    /** Read elsewhere on the page just now (`forMachine` as it was asked): newer than any look on its way. */
    took(answer, forMachine) {
      if (forMachine !== machine) return
      era += 1
      at = last
      take(answer)
    },
  }
}
