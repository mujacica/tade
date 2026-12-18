import type { Item } from '@tade/protocol/frames'
import type { Glance } from '@tade/protocol/glance'
import type { PlaceView } from '@tade/protocol/place'

// A made-up Tade Server, as its desk (`src/desk/desk.js`) is answered over it:
// what `desk-still-visit.ts` hands the page in place of the server, so the
// README and tade.sh can draw the desk the way they draw the away view — the
// page's own code, over a world, with nothing photographed.
//
// **Each answer is one the server's own code made**: the world module builds
// its glance with the server's `glanceOf`, its rail with `placeOfReport` and
// `deskPlaces`, its Intake with `intakeRead` — so a field the server stops
// sending is one the picture stops showing, and `tsc` holds the rest to the
// protocol's types. The world is fixed data: no clock, no git, no file.

/**
 * What a world answers a route it has nothing for: a refusal in these words,
 * which a screen draws as its reason — and a still that shows them is refused
 * (`desk-still-visit.ts`), so no picture is of a screen the world never filled.
 */
export const notInPicture = (route: string): DeskAnswer => ({
  status: 404,
  body: { why: `${route} is not in this picture` },
})
export const NOT_IN_PICTURE = /\/v1\/\S* is not in this picture/

/** A signed-in GET's answer, as a route of the desk's answers it: its status and body. */
export interface DeskAnswer {
  status: number
  body: unknown
}

export interface DeskWorld {
  /** The moment every age on the page is counted from. */
  now: number
  /** The server's name, as the browser has it in its address: what the sidebar heads itself with. */
  host: string
  /** The person signed in (`u_…`). */
  user: string
  /** Their browsers enrolled here, by device id: a visit is one of them. */
  devices: readonly string[]
  /** A signed-in GET of one of the desk's routes, path and query, as the server answers it. */
  read(path: string): Promise<DeskAnswer>
  /** What the server's own Tade says waits on the person (`glance`). */
  glance: Glance
  /** Every line of each stream the page subscribes to, by the stream's name, oldest first. */
  streams: Readonly<Record<string, readonly Item[]>>
  /** A look at one agent of a laptop on the rail (`view`): that laptop's answer, or null for none. */
  view?(place: string, task: string): PlaceView | null
}
