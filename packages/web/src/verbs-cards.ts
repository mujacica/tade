import { z } from 'zod'
import { AccountsCall } from './accounts.ts'
import { type From, NotOffered, type Outcome, type WebActing } from './acting.ts'
import { ProjectsCall } from './projects.ts'
import type { Asked, Reading, Verb } from './verbs.ts'

// The presses on Settings' card pages from a device (`tade/1`'s `cards`): the
// accounts, and the projects with their groups, as the away view's own
// `/api/accounts` and `/api/projects` take them. Pure, like `verbs.ts`.
//
// **The very presses those routes take, carried as one field** (`press`), so
// nothing a phone presses is anything the page could not, and each goes
// through the same half — the workbench's own acts, linking in two steps
// (`says` is a read, `link` carries what it said as `seen`). `was` is the
// cards' revision as drawn (`cardsRev`), so a press made on a stale screen is
// refused with what holds now.
//
// A look changes nothing and is a read (`accounts`, `projects`), never a verb.

const Common = {
  machine: z.literal('here'),
  was: z.string().min(1).max(64),
  key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  rev: z.int().nonnegative(),
}

/** An account's press: any the page has but a look. */
const AccountsPress = AccountsCall.refine((call) => call.do !== 'look')
/** A project's or a group's press: one that changes something, never a look or what one would do. */
const ProjectsPress = ProjectsCall.refine(
  (call) =>
    call.do === 'link' || call.do === 'unlink' || call.do === 'relink' || call.do === 'group',
)

const AccountsBody = z.strictObject({ ...Common, press: AccountsPress })
const ProjectsBody = z.strictObject({ ...Common, press: ProjectsPress })

export type AccountsPressCall = { was: string; press: AccountsCall }
export type ProjectsPressCall = { was: string; press: ProjectsCall }

/**
 * What a machine that shows its card pages to a device adds to its acting half:
 * each optional, so one that shows none refuses them as `not_offered`.
 */
export interface CardsActing {
  accounts?(call: AccountsPressCall, from: From): Promise<Outcome>
  projects?(call: ProjectsPressCall, from: From): Promise<Outcome>
}

/** Why a machine took no card press: it shows its accounts and projects only on its page. */
export const NO_CARD_ACTS = 'this machine changes its accounts and projects only on its Away page'

const reach = <K extends keyof CardsActing>(
  acting: WebActing,
  name: K,
): NonNullable<CardsActing[K]> => {
  const one = (acting as WebActing & CardsActing)[name]
  if (typeof one !== 'function') throw new NotOffered(NO_CARD_ACTS)
  return one.bind(acting) as NonNullable<CardsActing[K]>
}

/**
 * The press, as its key is bound: only ever digested (`boundTo`), never written
 * down, so a key typed for an account (`AccountsCall`'s `key`) is in no line.
 */
const payloadOf = (press: { do: string }): string => JSON.stringify(press)

function cardVerb<P extends { do: string }>(spec: {
  name: 'accounts' | 'projects'
  about: string
  body: z.ZodType<{ was: string; key: string; rev: number; press: P }>
  said: (press: P) => string
  run: (call: { was: string; press: P }) => Asked['run']
}): Verb {
  return {
    name: spec.name,
    // A setting's: what the accounts run as and which projects they carry are the config's.
    needs: 'projects',
    about: spec.about,
    on: 'machine',
    read(sent): Reading {
      const got = spec.body.safeParse(sent)
      if (!got.success) return { ok: false }
      const call = got.data
      return {
        ok: true,
        asked: {
          verb: spec.name,
          task: '',
          project: '',
          machine: true,
          was: call.was,
          key: call.key,
          rev: call.rev,
          payload: payloadOf(call.press),
          said: spec.said(call.press),
          run: spec.run({ was: call.was, press: call.press }),
        },
      }
    },
  }
}

const ACCOUNT_SAID: Record<AccountsCall['do'], string> = {
  look: 'looked at the accounts',
  models: 'asked every account for its models',
  use: 'chose who new agents run as',
  'sign-out': 'signed an account out',
  add: 'added an account',
  folder: 'moved an account’s folder',
  'move-own': 'moved the own sign-in to a folder',
  own: 'turned the own sign-in on or off',
  tade: 'chose who Tade runs as',
  'tade-next': 'chose where Tade goes on when its plan is full',
  endpoint: 'changed where a custom endpoint is',
  headers: 'set a custom endpoint’s headers',
  remove: 'removed an account',
  rename: 'renamed an account',
  name: 'named the own sign-in',
  key: 'set an account’s key',
}

const PROJECT_SAID: Record<ProjectsCall['do'], string> = {
  look: 'looked at the projects',
  says: 'asked what a link would do',
  link: 'linked an account to a project',
  unlink: 'unlinked an account from a project',
  'says-relink': 'asked what changing a link would do',
  relink: 'changed what a link says',
  'says-group': 'asked what a group’s change would do',
  group: 'changed a group',
}

/** A press on Settings › Accounts, as the away view's `/api/accounts` takes it. */
export const ACCOUNTS: Verb = cardVerb({
  name: 'accounts',
  about: 'add, sign out, rename or remove an account, or choose who agents and Tade run as',
  body: AccountsBody,
  said: (press) => ACCOUNT_SAID[press.do],
  run:
    (call): Asked['run'] =>
    (acting, from) =>
      reach(acting, 'accounts')(call, from),
})

/** A press on Settings › Projects or Groups: a link made or taken away, or a group changed. */
export const PROJECTS: Verb = cardVerb({
  name: 'projects',
  about:
    'link an account to a project, change a link’s model, thinking or when it takes work, unlink it, or change a group, once what it does was read',
  body: ProjectsBody,
  said: (press) => PROJECT_SAID[press.do],
  run:
    (call): Asked['run'] =>
    (acting, from) =>
      reach(acting, 'projects')(call, from),
})

export const CARD_VERBS: readonly Verb[] = [ACCOUNTS, PROJECTS]
