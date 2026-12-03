import { PICTURE_TYPES, type SaidPicture } from './handed.ts'

// A picture the person sent to one agent, handed back to be drawn where it is
// in that agent's work (`GET …/work/picture/:id?record=R`).
//
// **A page names where it was said and never a file**: the number of the event
// and which of its pictures, in the record the number is good for. The window
// looks that up in the agent's own record, and sends a picture only where the
// record names one Tade itself wrote for that agent
// (`packages/app/src/wire/web-sent-pictures.ts`). For the person's own devices,
// and never for a machine that links here (`server.ts`).

/** Which picture: of which event of the record a page was drawn from, and which of its pictures. */
export interface SentPictureWanted {
  record: string
  n: number
  at: number
}

/** The window's half of it. Null for one that may not be drawn, and one that is gone. */
export type WebSentPicture = (
  task: string,
  wanted: SentPictureWanted,
  signal: AbortSignal,
) => Promise<SaidPicture | null>

/** What is asked for, or null where it is not the shape of one. A path never is. */
export function sentPictureWanted(id: string, query: URLSearchParams): SentPictureWanted | null {
  const asked = /^(\d{1,15})-(\d{1,3})$/.exec(id)
  const record = query.get('record') ?? ''
  if (asked === null || !/^[\w-]{1,64}$/.test(record)) return null
  return { record, n: Number(asked[1]), at: Number(asked[2]) }
}

/** The picture, or null where there is none to draw. */
export async function sentPictureHere(
  task: string,
  wanted: SentPictureWanted | null,
  sent: WebSentPicture | undefined,
  signal: AbortSignal,
): Promise<SaidPicture | null> {
  if (wanted === null || sent === undefined) return null
  const found = await sent(task, wanted, signal)
  if (found === null || !(PICTURE_TYPES as readonly string[]).includes(found.type)) return null
  return found
}
