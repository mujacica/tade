// The open terminals on the machine in view, for the Agents side's quiet count. A failed look keeps
// the last count that could be read; an answer from the machine just left never paints this one.

export const TERMINAL_LIST_MS = 5_000

export function terminalCounter({ ask, place, paint, every = TERMINAL_LIST_MS }) {
  let count = 0
  let at = 0
  let machine = null
  let era = 0

  async function look(forMachine, forEra) {
    const answer = await ask('GET', '/api/shells')
    if (forEra !== era || place() !== forMachine || answer.status !== 200) return
    const next = Array.isArray(answer.body?.shells)
      ? answer.body.shells.filter((one) => one.agent !== true).length
      : null
    if (next === null || next === count) return
    count = next
    paint()
  }

  return (now) => {
    const here = place()
    if (here !== machine) {
      machine = here
      count = 0
      at = 0
      era += 1
    }
    if (now - at > every) {
      at = now
      const current = ++era
      void look(here, current)
    }
    return count
  }
}
