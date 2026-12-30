import { createHash } from 'node:crypto'
import type { Config } from '@tade/core'
import {
  type AccountsAnswer,
  AccountsCall,
  cleanText,
  type From,
  Moved,
  type Outcome,
  type ProjectsAnswer,
  ProjectsCall,
  type WebAccounts,
  type WebProjects,
} from '@tade/web'
import type { WebCardReads } from '@tade/web/reads'
import type { CardsActing } from '@tade/web/verbs-cards'

// Settings' card pages for a paired device (`tade/1`'s `cards`): the
// accounts, and the projects with their groups, read as **the very answers the
// away view's `/api/accounts` and `/api/projects` give a look**, and every
// press carried by the same halves (`AccountsHere`, `ProjectsHere`) — so a
// phone's Accounts, Projects and Groups can say nothing the page would not,
// and do nothing it could not.
//
// **A revision of what they are drawn from** (`cardsRev`): the config's
// accounts, projects, groups, orchestrator and workers, hashed, said on every
// answer as `rev`. A press names it as `was`, and one made on a screen drawn
// before somebody else changed them is refused with what holds now. A plan's
// usage moving is not a change of what may be pressed, so it is not in it.
//
// **Linking is two steps, as on the page**: `projects` with `says=<press>` in
// its query reads what a link or a group's change would do and changes
// nothing; the `projects` verb then carries its `seen`.

/** The config a card page is drawn from, and nothing else: what a press may meet changed. */
export function cardsRev(config: Config): string {
  const drawn = JSON.stringify([
    config.accounts,
    Object.fromEntries(
      Object.entries(config.projects).map(([name, one]) => [
        name,
        { links: one.links ?? null, group: one.group ?? null },
      ]),
    ),
    config.groups,
    config.orchestrator,
    config.workers.default_names,
    config.workers.own_sign_in,
  ])
  return `c${createHash('sha256').update(drawn).digest('hex').slice(0, 12)}`
}

export interface CardReadsDeps {
  accounts: WebAccounts
  projects: WebProjects
  config(): Config
  /** Every credential value known here, so none is ever said. */
  known(): readonly string[]
}

/** A look's answer as a device reads it: the route's own, with the revision a press takes. */
type Carded<T> = T & { rev: string }

const malformedSays = Symbol('malformed')

/** What `says=` asks: what a link, a link's change or a group's change would do. Anything else is none. */
function saysOf(query: string): ProjectsCall | null | typeof malformedSays {
  const params = new URLSearchParams(query)
  const keys = [...params.keys()]
  if (keys.length === 0) return null
  if (keys.length !== 1 || keys[0] !== 'says') return malformedSays
  try {
    const got = ProjectsCall.safeParse(JSON.parse(params.get('says') ?? ''))
    const asks = ['says', 'says-relink', 'says-group']
    if (!got.success || !asks.includes(got.data.do)) return malformedSays
    return got.data
  } catch (err) {
    // A query that is no JSON is a malformed read, said so to the device; anything else is not this.
    if (err instanceof SyntaxError) return malformedSays
    throw err
  }
}

/** The card pages' reads and presses over the window's own halves. */
export function cardReads(deps: CardReadsDeps): WebCardReads & Required<CardsActing> {
  // Each string by itself: cleaned as one JSON text, a path's hiding ran on past its quote and ate the fields after it.
  const clean = <T>(answer: T): T => {
    const known = deps.known()
    const walk = (one: unknown): unknown => {
      if (typeof one === 'string') return cleanText(one, known).text
      if (Array.isArray(one)) return one.map(walk)
      if (typeof one !== 'object' || one === null) return one
      return Object.fromEntries(Object.entries(one).map(([key, inner]) => [key, walk(inner)]))
    }
    return walk(answer) as T
  }
  const carded = <T extends object>(answer: T): Carded<T> =>
    clean({ ...answer, rev: cardsRev(deps.config()) })
  const said = (words: string | null): string =>
    words === null ? '' : cleanText(words, deps.known()).text

  /** Refused where the screen was drawn before they changed: `Moved`, with what holds now. */
  const fresh = (was: string): void => {
    const now = cardsRev(deps.config())
    if (now !== was)
      throw new Moved('the accounts and projects have changed since that screen was drawn', now)
  }

  const outcomeOf = (answer: AccountsAnswer | ProjectsAnswer): Outcome => ({
    did: !answer.trouble,
    rev: cardsRev(deps.config()),
    said: said(answer.said),
  })

  return {
    async read(name, query, device) {
      if (name === 'accounts') {
        if (query !== '') return null
        return JSON.stringify(carded(await deps.accounts.carry({ do: 'look' }, device)))
      }
      const asked = saysOf(query)
      if (asked === malformedSays) return null
      return JSON.stringify(carded(await deps.projects.carry(asked ?? { do: 'look' }, device)))
    },
    async accounts(call: { was: string; press: AccountsCall }, from: From) {
      fresh(call.was)
      const press = AccountsCall.parse(call.press)
      return outcomeOf(await deps.accounts.carry(press, deviceOf(from)))
    },
    async projects(call: { was: string; press: ProjectsCall }, from: From) {
      fresh(call.was)
      const press = ProjectsCall.parse(call.press)
      return outcomeOf(await deps.projects.carry(press, deviceOf(from)))
    },
  }
}

/** Who pressed, as the halves write it down: a device by its id, the keyboard as `you`. */
const deviceOf = (from: From): string => (from.how === 'remote' ? from.device : 'you')
