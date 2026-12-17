import { placeRows } from '@tade/web/place-rows'
import type { PlaceApproval, PlaceAsked, PlaceSource } from '@tade/web/places'

// The desk's rail (`GET /v1/places`): one person's places from the `hub`
// source (`hub.ts`) — this server, then each of their own linked local Tades,
// drawn from what it last reported — bounded as the away view's rail is
// (`placeRows`), with each one's newest conversation lines beside it.
//
// **A laptop's words are that laptop's**: every string is cut to what the
// rail holds and drawn as text by the page, never as markup.
//
// **What an agent waits on crosses too** — the approval with its command as
// that laptop's `commandOut` let it out, and what it put up with its options —
// so the desk can answer it there; both were held to the protocol's caps when
// the report was read (`PlaceReport`). The away view's rail row has neither,
// so they are laid over each agent's row here, by its place in the list.
//
// **What a report did not carry is counted** (`projectsMore`, each project's
// `agentsMore`, `talkMore`), so a tile never reads as all of it.

/** The most of one line's words a tile's conversation crosses with. */
const LINE_MOST = 1_000

/** The most lines of one tile's conversation. */
const LINES_MOST = 20

/** One line of a place's conversation, as the desk is sent it. */
export interface DeskPlaceLine {
  who: 'person' | 'tade'
  text: string
  at: string | null
}

type Row = ReturnType<typeof placeRows>[number]

/** One agent's row as the desk is sent it: the rail's, and what it waits on there. */
type DeskAgent = Row['projects'][number]['agents'][number] & {
  approval?: PlaceApproval | null
  asked?: PlaceAsked | null
}

/** One place as the desk is sent it. */
export type DeskPlace = Omit<Row, 'projects'> & {
  projects: (Omit<Row['projects'][number], 'agents'> & {
    agents: DeskAgent[]
    agentsMore: number
  })[]
  projectsMore: number
  talk: DeskPlaceLine[] | null
  talkMore: number
}

/** What the desk's rail is sent: every place as the away view's rail crosses, and its lines. */
export function deskPlaces(source: PlaceSource | null): { places: DeskPlace[] } {
  if (source === null) return { places: [] }
  const places = source.places()
  const rows = placeRows(places)
  return {
    places: rows.map((row, i) => {
      const place = places[i]
      const talk = place?.talk
      const kept = talk === undefined ? [] : talk.slice(-LINES_MOST)
      return {
        ...row,
        projects: row.projects.map((project, p) => {
          const was = place?.projects[p]
          return {
            ...project,
            agents: project.agents.map((agent, a) => {
              const there = was?.agents[a]
              return {
                ...agent,
                ...(there?.approval === undefined ? {} : { approval: there.approval }),
                ...(there?.asked === undefined ? {} : { asked: there.asked }),
              }
            }),
            // The rail's own cut counts too: never more than it says.
            agentsMore: (was?.agentsMore ?? 0) + (was?.agents.length ?? 0) - project.agents.length,
          }
        }),
        projectsMore:
          (place?.projectsMore ?? 0) + (place?.projects.length ?? 0) - row.projects.length,
        talkMore: (place?.talkMore ?? 0) + (talk?.length ?? 0) - kept.length,
        talk:
          talk === undefined
            ? null
            : kept.map((line) => ({
                who: line.who,
                text: line.text.slice(0, LINE_MOST),
                at: line.at === null ? null : new Date(line.at).toISOString(),
              })),
      }
    }),
  }
}
