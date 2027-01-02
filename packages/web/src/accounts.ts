import type { IncomingMessage } from 'node:http'
import { z } from 'zod'
import type { Device } from './devices.ts'
import { type Refusal, refuse } from './errors.ts'
import { readBody } from './request.ts'

// Settings › Accounts on the person's own phone (`/api/accounts`): this
// machine's, as the window's own page has it.
//
// **Who each harness's agents run as, and what can be done about it**, as the
// window's own Accounts page has it: each sign-in, how much of its plan is
// used, and the presses — have new agents use it, sign it out, add one, take
// one away, name a harness's own sign-in, set an API-key account's key. Each
// is the workbench's own act, carried out by whoever holds this home: the
// window, or `tade serve` on a machine nobody sits at, so a server is managed
// without stopping it.
//
// **The person's.** A paired device's: adding or signing in an account is
// what the person may do at the machine, and every paired device is the
// person's own. No orchestrator tool reaches these doors; the orchestrator
// adds or removes one through `tade_setting_change` on `accounts.<name>
// .harness`, on the person's own words naming it (`settingReach`), and never
// signs one in or types a key.

/** The most a name or a harness may be on the wire. */
const NAME_MAX = 64
/** The most an API key typed on the phone may be. */
const KEY_MAX = 4096

/** One account as a page draws it. */
export interface AccountAway {
  harness: string
  /** Its harness, as people call it: `Claude Code`. */
  title: string
  /** Null for the harness's own sign-in. */
  name: string | null
  /** What its own sign-in is called, on that row (`workers.default_names`). */
  ownName: string | null
  kind: 'subscription' | 'api-key' | 'endpoint'
  /** Where a custom endpoint is; null for every other account. */
  endpoint: string | null
  /** What it runs where nothing names one; null where it has one alone, and for every other account. */
  model: string | null
  /** Whose account it is, as people call the provider: `Claude`, `DeepSeek`. */
  provider: string
  /** Marked as allowed to see every project. */
  everyProject: boolean
  /** The company it is, by its title, or null. */
  company: string | null
  /** Which projects it may carry, worked out from the rules (`carriesSaid`). */
  carries: string
  /** Whether Tade's own conversation runs as it. */
  forTade: boolean
  /** A key account's spend by Tade's own count, `$0.40 today · $2.10 this week`; null for a plan. */
  spent?: string | null
  /** The person's own folder it is, where it is one. */
  folder: string | null
  /** Whether its harness keeps accounts apart, so one can be added beside it. */
  canAdd: boolean
  /** Why not, in its harness's words. */
  why: string | null
  signedIn: boolean
  who: string | null
  plan: string | null
  problem: string | null
  /** How its list of models stands: `9 models, read 2h ago`. */
  models?: string
  /** How much of each of its plan's windows is used, shortest first: `5h 42%`. */
  windows: { label: string; minutes: number; used: number }[]
  agents: number
  forNewAgents: boolean
  /** The projects whose own answer it is. */
  projects: string[]
  canSignIn: boolean
  /** What would put its harness on that machine, where it is not there. */
  install: string | null
}

/** What the page draws, after a look or a press. */
export interface AccountsAnswer {
  /** What each harness said, or null where they could not be asked. */
  accounts: AccountAway[] | null
  /** Whether the harness's own sign-in is an account at all: off, it is no row above. */
  own: boolean
  /** What the own sign-in is called, where somebody named it: shown on its card while it is off. */
  ownName: string | null
  /** That what nobody named an account for runs as the own sign-in (`ownUsedSaid`); absent from an older Tade. */
  ownUsed?: string | null
  /**
   * Who Tade's own conversation may run as (`tadeOffers`): each account, and why
   * not where it may not. `tade` is the one it runs as now; null for the own sign-in.
   */
  tade: {
    account: string | null
    offers: { account: string | null; words: string; off: string }[]
    /** The ones it goes on as while that one's plan is full, in order (`orchestrator.when_full`). */
    next: string[]
  }
  /** Keys this machine pays with that are no account (environment, pi's `auth.json`): provider and where, never the key. */
  machine: { provider: string; where: string }[]
  /** The providers Add offers, each with how it may be paid for. */
  providers: { id: string; title: string; pays: ('subscription' | 'api-key' | 'endpoint')[] }[]
  /** What a press did or why it did not, or why there is nothing to show. */
  said: string | null
  /** Whether `said` is trouble rather than news. */
  trouble: boolean
  /**
   * That an agent runs as you and can read every key Tade keeps, whichever
   * sign-in it is on (`KEYS_AND_AGENTS`): said where somebody decides which.
   */
  keys: string
}

/** The most a folder's path may be on the wire. */
const FOLDER_MAX = 1024
const Folder = z.string().max(FOLDER_MAX)
/** Headers as somebody writes them, `Name: value` a line (`headersIn`). */
const Headers = z.string().max(4 * KEY_MAX)
const Name = z.string().min(1).max(NAME_MAX)

/** What a call asks: a look, or one press. Nothing else is read. */
export const AccountsCall = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('look') }),
  // Every account asked for its models now.
  z.strictObject({ do: z.literal('models') }),
  z.strictObject({
    do: z.literal('use'),
    harness: Name,
    account: Name.nullable(),
  }),
  z.strictObject({
    do: z.literal('sign-out'),
    harness: Name,
    account: Name.nullable(),
  }),
  z.strictObject({
    do: z.literal('add'),
    harness: Name,
    name: Name,
    kind: z.enum(['subscription', 'api-key', 'endpoint']),
    folder: Folder.optional(),
    provider: z.string().max(NAME_MAX).optional(),
    endpoint: z.string().max(FOLDER_MAX).optional(),
    headers: Headers.optional(),
    key: z.string().max(KEY_MAX).optional(),
    model: z.string().max(FOLDER_MAX).optional(),
  }),
  // A custom endpoint's address and what it runs by itself; an empty model is its only one.
  z.strictObject({
    do: z.literal('endpoint'),
    account: Name,
    endpoint: z.string().min(1).max(FOLDER_MAX),
    model: z.string().max(FOLDER_MAX),
  }),
  // And what is sent with every request to it, in place of what was: none where empty.
  z.strictObject({ do: z.literal('headers'), account: Name, headers: Headers }),
  // An empty folder is the one Tade makes.
  z.strictObject({ do: z.literal('folder'), account: Name, folder: Folder }),
  // The own sign-in's label to an account in a folder; the name where it has none.
  z.strictObject({
    do: z.literal('move-own'),
    folder: Folder,
    name: z.string().max(NAME_MAX).optional(),
  }),
  z.strictObject({ do: z.literal('own'), on: z.boolean() }),
  // Tade's own conversation to another account (`orchestrator.account`): empty is the own sign-in.
  z.strictObject({ do: z.literal('tade'), account: z.string().max(NAME_MAX) }),
  // Where it goes on while that account's plan is full: empty is nowhere.
  z.strictObject({ do: z.literal('tade-next'), account: z.string().max(NAME_MAX) }),
  z.strictObject({ do: z.literal('remove'), account: Name }),
  // An added account given another name, everywhere the config names it.
  z.strictObject({ do: z.literal('rename'), account: Name, name: Name }),
  // An empty name takes the name away.
  z.strictObject({
    do: z.literal('name'),
    harness: Name,
    name: z.string().max(NAME_MAX),
  }),
  z.strictObject({
    do: z.literal('key'),
    account: Name,
    key: z.string().max(KEY_MAX),
  }),
])
export type AccountsCall = z.infer<typeof AccountsCall>

/** The window's half. It answers what is true after it, and never throws. */
export interface WebAccounts {
  /** A look or a press; `device` is who pressed. */
  carry(call: AccountsCall, device: string): Promise<AccountsAnswer>
}

/** `POST /api/accounts`: this machine's accounts, and a press on them. */
export async function accountsHere(
  req: IncomingMessage,
  device: Device,
  accounts: WebAccounts | undefined,
): Promise<{ body: AccountsAnswer } | { refusal: Refusal }> {
  if (accounts === undefined) return { refusal: refuse('no_such') }
  const got = await readBody(req)
  if (!got.read) return { refusal: got.refusal }
  const parsed = AccountsCall.safeParse(got.body)
  if (!parsed.success) return { refusal: refuse('malformed') }
  return { body: await accounts.carry(parsed.data, device.id) }
}
