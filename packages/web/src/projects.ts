import type { IncomingMessage } from 'node:http'
import { type GroupCard, LINK_WHEN, THINKING_LEVELS } from '@tade/core'
import { z } from 'zod'
import type { Device } from './devices.ts'
import { type Refusal, refuse } from './errors.ts'
import { readBody } from './request.ts'

// Settings › Projects on the person's own phone (`/api/projects`): a card per
// project, and on one project's page its links by kind of work and the way to
// link an account. Every sentence about what runs where is the machine's,
// worked out from the separation rules (`project-cards.ts`), never this page's.
//
// **Linking is two steps, as `tade links` is.** `says` hands back what it
// would change, in words, and `link` does it only while those words are still
// true (`linkNow`'s `seen`): what the person read is what is done, or nothing.

const NAME_MAX = 64
const Name = z.string().min(1).max(NAME_MAX)
const Model = z.string().max(200)
const Size = z.enum(['small', 'medium', 'large'])
const Thinking = z.enum(THINKING_LEVELS)
/** When a link takes work; left out of a change, as it was. */
const When = z.enum(LINK_WHEN)

/** One model an account last said it has: `id` as a link writes it, `levels` empty where it did not say. */
export interface LinkModel {
  id: string
  name: string
  levels: string[]
}

/** One project as its card draws it. */
export interface ProjectCard {
  name: string
  /** Which accounts it may run on, in words (`canRunOnSaid`). */
  runsOn: string
  /** The same accounts by name, for a mark each (`mayRunOnNames`). */
  accounts: string[]
  /** Whether somebody chose them: false is every account no project links. */
  linked: boolean
  /** The company it is, by its title, or null. */
  company: string | null
  /** The group it is in, by name and title, or null. */
  group: { id: string; title: string } | null
  /** Its links by kind of work, heaviest first. */
  work: {
    size: 'small' | 'medium' | 'large'
    work: string
    rows: {
      at: number
      row: number
      account: string | null
      model: string
      thinking: string
      /** When it takes that work: `always`, `full`, `asked`, or `unsaid`, and in words. */
      when: string
      takes: string
      off: string
    }[]
  }[]
  /** Accounts that may be linked to it, and why not of the rest. */
  /** Each with the models it last said it has, empty where never read. */
  offers: { account: string; off: string; models: LinkModel[] }[]
  /** The accounts it links, null for the own sign-in, each with its models as `offers` has them. */
  uses: { account: string | null; models: LinkModel[] }[]
}

/** What the page draws, after a look or a press. */
export interface ProjectsAnswer {
  projects: ProjectCard[]
  /** Every group, as the Groups page draws it. */
  groups: GroupCard[]
  /** Tade's own orchestrator, beside the groups': what it hears of, its account, and why it cannot answer there. */
  tade: { name: string; projects: string[]; account: string; held: string }
  /** Whether each company has an orchestrator of its own. */
  several: boolean
  /** Every account by name, so each wears one mark on every page, and what the own sign-in is called. */
  accounts: string[]
  own: string
  /** Every level an agent can be told to think at, least to most. */
  levels: readonly string[]
  /** What a press did, what a link would do, or why not. */
  said: string | null
  /** Whether `said` is trouble rather than news. */
  trouble: boolean
  /** After `says`: the words to send back as `seen` with the link, exactly as the machine said them. */
  seen?: string
}

/**
 * What may be changed of a group past its settings, each what `tade companies` does: kept
 * apart or not, an account given to it or taken back, and an orchestrator a company.
 */
export const GroupChange = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('company'), group: Name, on: z.boolean() }),
  z.strictObject({ do: z.literal('give'), account: Name, company: Name.nullable() }),
  z.strictObject({ do: z.literal('orchestrators'), each: z.boolean() }),
])
export type GroupChange = z.infer<typeof GroupChange>

/** One link as the page drew it, and what it is to say: a model or thinking left out is none named. */
const Relink = {
  project: Name,
  row: z.int().min(1).max(1000),
  account: Name,
  was: Model.optional(),
  model: Model.optional(),
  thinking: Thinking.optional(),
  when: When.optional(),
}

/** What a call asks: a look, what a link would do, or one press. Nothing else is read. */
export const ProjectsCall = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('look') }),
  z.strictObject({
    do: z.literal('says'),
    project: Name,
    account: Name,
    model: Model.optional(),
    for: z.array(Size).max(3).optional(),
    thinking: Thinking.optional(),
    when: When.optional(),
  }),
  z.strictObject({
    do: z.literal('link'),
    project: Name,
    account: Name,
    model: Model.optional(),
    for: z.array(Size).max(3).optional(),
    thinking: Thinking.optional(),
    when: When.optional(),
    /** What `says` answered, which must still be true. */
    seen: z.string().max(8000),
  }),
  // One link's model and thinking: what the change would do, then done while that is still true.
  z.strictObject({ do: z.literal('says-relink'), ...Relink }),
  z.strictObject({ do: z.literal('relink'), ...Relink, seen: z.string().max(8000) }),
  z.strictObject({
    do: z.literal('unlink'),
    project: Name,
    account: Name,
    model: Model.optional(),
  }),
  // A group's: what it would do and what stops, then done while that is still true.
  z.strictObject({ do: z.literal('says-group'), change: GroupChange }),
  z.strictObject({ do: z.literal('group'), change: GroupChange, seen: z.string().max(8000) }),
])
export type ProjectsCall = z.infer<typeof ProjectsCall>

/** The window's half. It answers what is true after it, and never throws. */
export interface WebProjects {
  carry(call: ProjectsCall, device: string): Promise<ProjectsAnswer>
}

/** `POST /api/projects`: this machine's projects as Settings has them, and a press on their links. */
export async function projectsHere(
  req: IncomingMessage,
  device: Device,
  projects: WebProjects | undefined,
): Promise<{ body: ProjectsAnswer } | { refusal: Refusal }> {
  if (projects === undefined) return { refusal: refuse('no_such') }
  const got = await readBody(req)
  if (!got.read) return { refusal: got.refusal }
  const parsed = ProjectsCall.safeParse(got.body)
  if (!parsed.success) return { refusal: refuse('malformed') }
  return { body: await projects.carry(parsed.data, device.id) }
}
