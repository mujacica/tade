// ⌘K's acts on an agent at another machine on the rail (`rail.js`), and the press
// that carries one there: read with Find (`findable.js`, `find.js`), never with
// the first visit, which only draws the rail.

import { keyOf } from '../controls.js'
import { deliver } from './acts.js'
import { bodyThere, HERE, placesIn } from './rail.js'

/** The presses an agent at another place offers, in order, as that place said it may be asked. */
const PRESSES = ['start', 'park', 'stop']

/** The presses one agent there offers: each a verb its place said may be asked now. */
export function pressesThere(agent) {
  const can = new Set(agent.can)
  return PRESSES.filter((verb) => can.has(verb)).map((verb) => ({
    verb,
    word:
      verb === 'start'
        ? 'Start'
        : verb === 'stop'
          ? 'Stop'
          : agent.parked
            ? 'Pick up again'
            : 'Set aside',
    sure: false,
  }))
}

/** Where a result in ⌘K is, with the machine it is on in front: Tab's results say which machine. */
export function whereOn(machine, where) {
  const at = where ?? ''
  if (machine === '') return at
  return at === '' ? machine : `${machine} · ${at}`
}

/**
 * ⌘K's acts on other places: each agent's presses there, as its place said it
 * may be asked, and where each is with the machine first. The chosen place's
 * alone, or with `every` (Tab in ⌘K) every place's but this machine's.
 */
export function actsThere(places, chosen, every) {
  return placesIn(places)
    .filter((place) => place.id !== HERE && (every || place.id === chosen))
    .flatMap((place) =>
      place.projects.flatMap((project) =>
        project.agents.flatMap((agent) =>
          pressesThere(agent).map((one) => ({
            key: `there:${place.id}:${agent.task}:${one.verb}`,
            name: `${one.word}: ${agent.title ?? agent.task.slice(agent.task.indexOf('/') + 1)}`,
            said: agent.reason,
            where: whereOn(place.name, project.title ?? project.name),
            group: 'Do',
            place: place.id,
            task: agent.task,
            verb: one.verb,
            word: one.word,
            sure: one.sure,
          })),
        ),
      ),
    )
}

/**
 * Press a verb on one agent at another place, from its screen or from ⌘K:
 * the sentence that says what came of it, never nothing.
 */
export async function pressThere(ctx, place, task, verb) {
  const agent = place?.projects.flatMap((one) => one.agents).find((one) => one.task === task)
  if (place === undefined || agent === undefined)
    return `${place?.name ?? 'That machine'} no longer lists ${task}.`
  const body = bodyThere(verb, place, agent, keyOf())
  if (body === null) return `${place.name} has not said enough about ${task} to act on it yet.`
  if (verb === 'start' && place.kind === 'server') {
    if (agent.startSizes) {
      const { sizeForThere } = await import('./start-size.js')
      const picked = await sizeForThere(agent.startSizes)
      if (picked.cancelled) return ''
      if (picked.size) body.size = picked.size
    }
    if (agent.queued && agent.can.includes('queue'))
      return (await deliver(ctx, 'queue', { ...body, change: 'start' })).said
  }
  return (await deliver(ctx, verb, body)).said
}
