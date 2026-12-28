import {
  isChatTask,
  joined,
  type Leftover,
  leftoverListsIn,
  readLeftovers,
  sameLeftover,
} from '@tade/core'
import type { Workbench } from './workbench.ts'

// What an agent found and did not fix, put on its one list for the
// orchestrator to decide (`core/src/leftovers.ts` has the why). The tool's
// name, and the door both ways of reporting go through: `tade_leftovers`
// before finishing, and `tade_done`'s `leftovers`, which every harness sends
// here first, so a report that is refused is refused before the task says it
// has finished.
//
// Nothing is made here: one line, `leftovers_reported`, writes the new items
// down on the reporting task, and that task's reports are its list. The
// window hears that line and tells the orchestrator at once
// (`wire/leftovers.ts`), which decides the whole list in one call.

/** The tool's name, as every harness's own side registers it. */
export const LEFTOVERS = 'tade_leftovers'

/** One agent's report, as the supervisor hands it on. */
export interface LeftoversCall {
  run: string
  task: string
  input: Record<string, unknown>
}

/** The lines a list is folded from: the reports, and what was decided about them. */
const LIST_LINES = ['leftovers_reported', 'leftovers_decided'] as const

/**
 * Write the new items down on the reporting task's list, and say back what
 * became of each. Thrown — so the agent reads why, and on `tade_done` nothing
 * is finished yet — where an item is missing what makes it findable again.
 * Sending the same report again writes none of it twice.
 */
export async function reportLeftovers(
  tade: Pick<Workbench, 'log'>,
  call: LeftoversCall,
): Promise<string> {
  const read = readLeftovers(call.input.items)
  if ('problem' in read) throw new Error(read.problem)
  const from = call.task
  const project = from.slice(0, Math.max(0, from.indexOf('/')))
  if (!project || isChatTask(from)) {
    throw new Error('only an agent working on a task can report what it left: say it in your reply')
  }
  // What it said already, by title: the tool before finishing and then
  // `tade_done` with the same items is one report, not two.
  const earlier = (await tade.log.read({ task: from, types: ['leftovers_reported'] })).flatMap(
    (event) => (Array.isArray(event.detail.items) ? event.detail.items : []),
  )
  const said = (title: string) =>
    earlier.some(
      (one) =>
        typeof one === 'object' &&
        one !== null &&
        typeof (one as Leftover).title === 'string' &&
        sameLeftover((one as Leftover).title, title),
    )
  const fresh: Leftover[] = []
  const again: string[] = []
  for (const item of read.items) {
    if (said(item.title) || fresh.some((one) => sameLeftover(one.title, item.title))) {
      again.push(`"${item.title}"`)
    } else fresh.push(item)
  }
  if (fresh.length === 0) {
    return again.length > 0 ? `Already reported: ${joined(again)}.` : 'Nothing new to report.'
  }
  await tade.log.append({
    type: 'leftovers_reported',
    task: from,
    run: call.run,
    detail: {
      items: fresh.map((one) => ({
        title: one.title,
        where: one.where,
        why: one.why,
        sure: one.sure,
      })),
      ...(call.input.finishing === true ? { finishing: true } : {}),
    },
  })
  // What the list now says of them, by the one fold every reader uses.
  const list = leftoverListsIn(await tade.log.read({ types: [...LIST_LINES] })).find(
    (one) => one.from === from,
  )
  const mine = (list?.items ?? []).slice(-fresh.length)
  const open = mine.filter((one) => one.standing.is === 'open').map((one) => `#${one.n}`)
  const rule = mine.filter((one) => one.standing.is === 'rule').map((one) => `#${one.n}`)
  const same = mine.flatMap((one) =>
    one.standing.is === 'same' ? [`#${one.n} (the same place as ${one.standing.as})`] : [],
  )
  const told = [
    open.length > 0
      ? `What you left is put to the orchestrator on your list as ${joined(open)}, and nothing starts on ${open.length === 1 ? 'it' : 'them'} until it decides, so do not fix ${open.length === 1 ? 'it' : 'them'} yourself now.`
      : '',
    rule.length > 0
      ? `Left by rule, being unsure with no file and line: ${joined(rule)}. Report it again with a file and line if you can find one.`
      : '',
    same.length > 0 ? `Already open elsewhere: ${joined(same)}.` : '',
    again.length > 0 ? `Already reported: ${joined(again)}.` : '',
  ]
  return told.filter(Boolean).join(' ')
}
