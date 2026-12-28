import { z } from 'zod'

// The orchestrators a page may choose between (`@tade/core`'s `orchestrators.ts`), where there
// are several: Tade's own, and one for each company. A page lists them out of `you.talks`,
// follows the one it chose on a stream of its own (`?o=`, `Reach.talk`), and says whom a
// message is to (`to`). With one there is no list, and nothing anywhere names it.

/** What an orchestrator's id looks like in an address or a body: a group's name. Only ever compared. */
export const TALK_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

export const TalkListedSchema = z.strictObject({
  /** Null for Tade's own, which is what naming none asks for. */
  id: z.string().max(64).nullable(),
  name: z.string().max(120),
  /** It is on a turn. */
  busy: z.boolean(),
  /** When it last said something, so a page knows of something said since it looked. Null for never. */
  last: z.number().nullable(),
  /** Something was said in it that nobody has looked at. */
  fresh: z.boolean(),
  /** The projects that are its: opening one puts it in front. */
  projects: z.array(z.string()),
})
export type TalkListed = z.infer<typeof TalkListedSchema>

/** The orchestrator an address names (`?o=`): null for Tade's, undefined for one there is not. */
export function talkAsked(url: string, there: readonly TalkListed[]): string | null | undefined {
  const at = url.indexOf('?')
  const named = at === -1 ? null : new URLSearchParams(url.slice(at + 1)).get('o')
  if (named === null || named === '') return null
  return TALK_ID.test(named) && there.some((one) => one.id === named) ? named : undefined
}
