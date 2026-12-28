import { z } from 'zod'
import { ago } from './history.ts'
import { THINKING_LEVELS } from './thinking.ts'

// The models one account has, as that account said them: the one shape every
// list, every name said in words and every start reads, kept a file each in
// `<TADE_HOME>/models/` (`accountModelsFile`).
//
// **An account, and the models under it.** `(account, models[].id)` names one
// model of one account, which is what anything that ties a project to them
// needs, and nothing here knows about projects.
//
// **What was never read is said, never filled in**: `readAt` is null then, and
// `models` is empty. A refresh that failed keeps the list it had, with
// `problem` saying why and `readAt` how old that list is.
//
// Pure (`pure.ts`): the window draws these sentences.

/** One model an account has. */
export const AccountModel = z.object({
  /** `provider/id`, as a config names it: `claude-code/claude-opus-5-6`. */
  id: z.string().min(1),
  provider: z.string().min(1),
  name: z.string().min(1),
  /** How hard it can be told to think, least to most; absent where the account did not say. */
  thinkingLevels: z.array(z.enum(THINKING_LEVELS)).optional(),
  /** How many tokens it holds; absent where nobody knows. */
  contextWindow: z.number().positive().optional(),
  /** What this account runs where nobody chooses. */
  default: z.literal(true).optional(),
  /** What the harness asks the account for it by, where that is not its id. */
  route: z.string().min(1).optional(),
})
export type AccountModel = z.infer<typeof AccountModel>

export const AccountModels = z.object({
  /** The account by name; null for the harness's own sign-in. */
  account: z.string().nullable(),
  /** Whose list it is, as a mark (`identityOf`): another person signed in is another list. */
  who: z.string().nullable(),
  /** When `models` was read, in ms; null where it never was. */
  readAt: z.number().nullable(),
  /** When it was last asked, whether or not it answered. */
  triedAt: z.number().nullable(),
  /** Why the last ask failed; null where it worked. */
  problem: z.string().nullable(),
  models: z.array(AccountModel),
})
export type AccountModels = z.infer<typeof AccountModels>

/** An account nobody has asked yet. */
export function neverRead(account: string | null): AccountModels {
  return { account, who: null, readAt: null, triedAt: null, problem: null, models: [] }
}

/** How often each account is asked again while Tade runs. */
export const MODELS_EVERY_MS = 24 * 60 * 60_000
/** How soon one that did not answer is asked again. */
export const MODELS_RETRY_MS = 60 * 60_000

/** Whether an account is due to be asked: a day after it answered, an hour after it did not. */
export function modelsDue(list: AccountModels, now: number): boolean {
  if (list.triedAt === null) return true
  const wait = list.problem === null ? MODELS_EVERY_MS : MODELS_RETRY_MS
  // A clock set back leaves a moment still to come, which is no reason to wait for it.
  return list.triedAt > now || now - list.triedAt >= wait
}

/** How an account's list stands, for the line under it: `9 models, read 2h ago`. */
export function modelListSaid(list: AccountModels, now: number): string {
  if (list.readAt === null)
    return `models never read${list.problem === null ? '' : `: ${list.problem}`}`
  const count = `${list.models.length} model${list.models.length === 1 ? '' : 's'}`
  const read = `${count}, read ${ago(Math.max(0, now - list.readAt))}`
  return list.problem === null ? read : `${read}; the last refresh failed: ${list.problem}`
}

/** What is wrong with a list, to be said beside what it offers; null where nothing is. */
export function modelListTrouble(
  list: AccountModels | null | undefined,
  now: number,
): string | null {
  if (!list || (list.readAt !== null && list.problem === null)) return null
  return `${accountSaid(list.account)}: ${modelListSaid(list, now)}`
}

/** An account in a sentence: its name, or `your own sign-in`. */
export function accountSaid(account: string | null): string {
  return account ?? 'your own sign-in'
}

/** The account's model of this id, a dated id and its undated one being the same model. */
export function modelOf(list: AccountModels, id: string): AccountModel | null {
  const bare = (one: string) => one.replace(/-\d{8}$/, '')
  return (
    list.models.find((one) => one.id === id) ??
    list.models.find((one) => bare(one.id) === bare(id)) ??
    null
  )
}

/** Why a model cannot run on an account that was read and has none like it, and what it has. */
export function modelGoneSaid(list: AccountModels, id: string, now: number): string {
  const has = list.models.map((one) => `${one.name}${one.default ? ' (its default)' : ''}`)
  return `${accountSaid(list.account)} does not have ${id}. It has ${has.join(', ')} (${modelListSaid(list, now)})`
}

/** Why a name cannot be placed on an account whose list was never read. */
export function modelUnreadSaid(list: AccountModels, said: string): string {
  return `cannot tell which model "${said}" is on ${accountSaid(list.account)}, whose models were never read${list.problem === null ? '' : `: ${list.problem}`}. Refresh them in Settings › Accounts or with \`tade accounts models --refresh\``
}

/** What a press that asked every account came to. */
export function modelsAsked(lists: readonly AccountModels[]): string {
  const failed = lists.filter((one) => one.problem !== null)
  if (failed.length === 0) return 'Every account said which models it has.'
  return `Not every account answered. ${failed.map((one) => `${accountSaid(one.account)}: ${one.problem}`).join('; ')}`
}
