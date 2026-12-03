// Another machine's agents, pressed from this door: the overview draws every
// machine's agents waiting on you (`pages/overview-figures.js`), and a press
// on one of another machine's goes there through this door's outbox
// (`pressed-there.ts`) — only the verbs that outbox takes, each refused here
// with the machine's name where it does not (ONE-AWAY-VIEW §2.4).

// A verb carried to another machine, as the press its outbox takes
// (`pressed-there.ts`): setting work aside, stopping its agent, and closing a
// finished one (the page's `remove`, that machine's `close`: never forced, so
// what is not merged stays). Allowing a command and marking work finished are
// that machine's own to do, at its screen or by asking Tade.
const CARRIED = {
  park: { verb: 'park', fields: (b) => ({ parked: b.parked }) },
  stop: { verb: 'stop', fields: () => ({ confirm: true }) },
  remove: { verb: 'close', fields: () => ({}) },
}

export const THERE_VERBS = Object.keys(CARRIED)

/** `ctx` with its acts carried to `machine` through this door; any other refused here. */
export function thereCtx(ctx, machine) {
  const ask = async (method, path, body) => {
    const verb = path.startsWith('/api/act/') ? path.slice(9) : ''
    const carried = method === 'POST' ? CARRIED[verb] : undefined
    if (carried === undefined) {
      return refusedThere(`${machine} takes that only at its own screen: ask Tade`)
    }
    const answer = await ctx.ask('POST', '/api/there/press', {
      machine,
      key: body.key,
      verb: carried.verb,
      task: body.task,
      ...carried.fields(body),
    })
    if (answer.status !== 200 || answer.body?.ok === true) return answer
    // Cut short, or not Tade's: it may have been carried there.
    if (answer.body?.ok !== false) return { status: 0, body: null }
    return refusedThere(answer.body?.said ?? `${machine} did not do it`)
  }
  return { ...ctx, ask, machine }
}

const refusedThere = (said) => ({ status: 409, body: { error: 'there', said } })
