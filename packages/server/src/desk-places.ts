import { placeRows } from '@tade/web/place-rows'
import type { PlaceSource } from '@tade/web/places'

// The desk's rail (`GET /v1/places`): one person's places from the `hub`
// source (`hub.ts`) — this server, then each of their own linked local Tades,
// drawn from what it last reported — bounded as the away view's rail is
// (`placeRows`), with each one's newest conversation lines beside it.
//
// **A laptop's words are that laptop's**: every string is cut to what the
// rail holds and drawn as text by the page, never as markup.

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

/** What the desk's rail is sent: every place as the away view's rail crosses, and its lines. */
export function deskPlaces(source: PlaceSource | null): {
  places: (ReturnType<typeof placeRows>[number] & { talk: DeskPlaceLine[] | null })[]
} {
  if (source === null) return { places: [] }
  const places = source.places()
  const rows = placeRows(places)
  return {
    places: rows.map((row, i) => {
      const talk = places[i]?.talk
      return {
        ...row,
        talk:
          talk === undefined
            ? null
            : talk.slice(-LINES_MOST).map((line) => ({
                who: line.who,
                text: line.text.slice(0, LINE_MOST),
                at: line.at === null ? null : new Date(line.at).toISOString(),
              })),
      }
    }),
  }
}
