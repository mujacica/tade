import type { Place, PlaceAgent, PlaceProject } from './places.ts'
import type { PlaceAgentRow, PlaceRow } from './protocol.ts'

// The machine rail's places, as they cross (`PlaceRowSchema`).
//
// **Another place's words are that place's**: a reason, a title, why a verb
// may not be asked. The window already reduced each to printable text where it
// folded the place (`servers.ts`); here every one is bounded to what the
// schema holds, so a place that says too much is cut rather than refused —
// a rail that drew nothing because one tile's reason ran long would be the
// one tile that matters going missing.
//
// Pure, like the rest of the projection.

/** At most this many tiles: past it a rail is not a rail. */
export const PLACES_MOST = 64

/** At most this many projects of one place, and agents of one project, cross. */
const PROJECTS_MOST = 200
const AGENTS_MOST = 500

/** A verb's name as the table spells one: nothing else is drawn as a press. */
const VERB = /^[a-z][a-z-]{0,39}$/

const ISO = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString())

/** Text cut to `most` code points. */
function cut(text: string, most: number): string {
  if (text.length <= most) return text
  return Array.from(text).slice(0, most).join('')
}

const cutOr = (text: string | null, most: number): string | null =>
  text === null ? null : cut(text, most)

function verbs(names: readonly string[]): string[] {
  return names.filter((one) => VERB.test(one)).slice(0, 64)
}

function refusals(cannot: readonly { verb: string; why: string }[]) {
  return cannot
    .filter((one) => VERB.test(one.verb))
    .slice(0, 64)
    .map((one) => ({ verb: one.verb, why: cut(one.why, 300) }))
}

function agentRow(agent: PlaceAgent): PlaceAgentRow {
  return {
    task: cut(agent.task, 200),
    title: cutOr(agent.title, 300),
    mark: agent.mark,
    reason: cut(agent.reason, 300),
    movedAt: ISO(agent.movedAt),
    rev: cutOr(agent.rev, 64),
    queued: agent.queued,
    parked: agent.parked,
    ...(agent.startSizes === undefined
      ? {}
      : {
          startSizes: {
            current: agent.startSizes.current,
            choices: agent.startSizes.choices.map(({ size, model }) => ({
              size,
              model: model.slice(0, 200),
            })),
          },
        }),
    can: verbs(agent.can),
    cannot: refusals(agent.cannot),
  }
}

function projectRow(project: PlaceProject): PlaceRow['projects'][number] {
  return {
    name: cut(project.name, 200),
    title: cutOr(project.title, 300),
    rev: cutOr(project.rev, 64),
    can: verbs(project.can),
    cannot: refusals(project.cannot),
    agents: project.agents.slice(0, AGENTS_MOST).map(agentRow),
  }
}

/** The rail as it crosses: every place bounded, the first `PLACES_MOST` of them. */
export function placeRows(places: readonly Place[]): PlaceRow[] {
  return places.slice(0, PLACES_MOST).map((place) => ({
    id: cut(place.id, 64),
    name: cut(place.name, 80),
    kind: place.kind,
    state: place.state,
    asOf: ISO(place.asOf),
    said: cutOr(place.said, 300),
    inbox: place.inbox,
    rev: place.rev,
    verbs: verbs(place.verbs),
    projects: place.projects.slice(0, PROJECTS_MOST).map(projectRow),
    ...(place.asked === undefined
      ? {}
      : {
          asked: place.asked.slice(0, 64).map((one) => ({
            id: cut(one.id, 200),
            question: cut(one.question, 2_000),
            options: one.options.slice(0, 16).map((option) => cut(option, 300)),
            recommended:
              one.recommended !== null && one.recommended < Math.min(one.options.length, 16)
                ? one.recommended
                : null,
            project: cut(one.project, 200),
            task: cutOr(one.task, 300),
            since: ISO(one.since),
          })),
        }),
  }))
}

/**
 * One tile as `tade/1`'s glance says it (`@tade/protocol`'s `GlancePlace`,
 * which this package does not import): its link, what waits on the person
 * there — the tile's own Inbox count — and how many of its agents work.
 */
export interface PlaceGlanced {
  id: string
  name: string
  kind: PlaceRow['kind']
  link: PlaceRow['state']
  asOf: string | null
  said: string | null
  wantsYou: number | null
  working: number | null
}

/**
 * The rail as a phone's glance carries it (`Glance.places`). Another place's
 * agents working are counted from what it listed; the machine answering lists
 * none on its tile, so its own is given (`here`). A place that has not said
 * enough to count what waits there is null for both, never nought.
 */
export function placesGlanced(
  rows: readonly PlaceRow[],
  here: { working: number | null; wantsYou?: number | null },
): PlaceGlanced[] {
  return rows.slice(0, PLACES_MOST).map((place) => {
    const mine = place.kind === 'this'
    const counted = place.inbox !== null
    return {
      id: cut(place.id, 64) || 'here',
      name: cut(place.name, 80),
      kind: place.kind,
      link: place.state,
      asOf: place.asOf,
      said: cutOr(place.said, 300),
      wantsYou: mine && here.wantsYou !== undefined ? here.wantsYou : place.inbox,
      working: mine
        ? here.working
        : counted
          ? place.projects.reduce(
              (sum, project) => sum + project.agents.filter((one) => one.mark === 'working').length,
              0,
            )
          : null,
    }
  })
}
