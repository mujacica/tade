import { AccountName, type Config, OWN_SIGN_IN } from './config.ts'
import type { TadeEvent } from './events.ts'
import { ownAnswers } from './groups.ts'

// Giving an added account another name (`claude-pickleball` to `pickleball`),
// and reading the journal after it. Pure (`pure.ts`): the workbench writes.
//
// **One validated config write** renames the account and every reference to
// it — `accounts`, `workers.accounts`, the orchestrator's, each size's, every
// project's link and own account, each group's orchestrator — or none of
// them: `renamedConfig` hands back the writes, refused before any is made.
//
// **The journal is never rewritten.** An `account_renamed` line says `from`
// and `to`, and every fold that groups by account reads an older line's name
// through `renamesFrom`, so a plan, a spend row or a swap written under the
// old name is the renamed account's, never a second one beside it.

/** One rename the journal holds: `from` became `to`. */
export interface AccountRenamed {
  from: string
  to: string
}

/** The renames the journal holds, oldest first. */
export function renamesIn(events: readonly TadeEvent[]): AccountRenamed[] {
  const out: AccountRenamed[] = []
  for (const event of events) {
    if (event.type !== 'account_renamed') continue
    const { from, to } = event.detail
    if (typeof from === 'string' && typeof to === 'string' && from !== '' && to !== '')
      out.push({ from, to })
  }
  return out
}

/**
 * What each name a line was written under is called now: every rename
 * followed to its end, so `a`→`b` then `b`→`c` reads `a` as `c`. A name
 * taken again after it was renamed away is that newer account's from then on,
 * which only the order of the lines can say, so it is followed in order.
 */
export function renamesFrom(events: readonly TadeEvent[]): (name: string | null) => string | null {
  const now = new Map<string, string>()
  for (const { from, to } of renamesIn(events)) {
    for (const [old, called] of now) if (called === from) now.set(old, to)
    now.set(from, to)
    // `to` is the account's name now; one written as `to` before this was another.
    if (now.get(to) === to) now.delete(to)
  }
  return (name) => (name === null ? null : (now.get(name) ?? name))
}

/** One key of the config to write, `undefined` taking it away. */
export interface RenameWrite {
  key: string
  value: unknown
}

/**
 * The writes that give `from` the name `to`, everywhere the config names it.
 * Throws, before anything is written, where it cannot be done: the name is
 * invalid, taken, `default`, or what the own sign-in is called.
 */
export function renamedConfig(config: Config, from: string, to: string): RenameWrite[] {
  const name = to.trim().toLowerCase()
  const account = config.accounts[from]
  if (!account) throw new Error(`there is no account called ${from}`)
  if (name === from) throw new Error(`${from} is called that already`)
  if (name === OWN_SIGN_IN) throw new Error(`'${OWN_SIGN_IN}' is each harness's own sign-in`)
  const parsed = AccountName.safeParse(name)
  if (!parsed.success)
    throw new Error(`"${to}" cannot name an account: ${parsed.error.issues[0]?.message}`)
  if (config.accounts[name]) throw new Error(`there is already an account called ${name}`)
  if (Object.values(config.workers.default_names).includes(name))
    throw new Error(`${name} is what your own sign-in is called: give this one another name`)

  const swap = (value: unknown) => (value === from ? name : value)
  const writes: RenameWrite[] = [
    { key: `accounts.${from}`, value: undefined },
    { key: `accounts.${name}`, value: account },
  ]
  for (const [harness, chosen] of Object.entries(config.workers.accounts))
    if (chosen === from) writes.push({ key: `workers.accounts.${harness}`, value: name })
  if (config.orchestrator.account === from)
    writes.push({ key: 'orchestrator.account', value: name })
  const { when_full: after } = config.orchestrator
  if (after?.includes(from)) writes.push({ key: 'orchestrator.when_full', value: after.map(swap) })
  const { to: moves } = config.workers.swap
  if (moves.includes(from)) writes.push({ key: 'workers.swap.to', value: moves.map(swap) })
  for (const [size, one] of Object.entries(config.workers.sizes ?? {}))
    if (typeof one === 'object' && one !== null && 'account' in one && one.account === from)
      writes.push({ key: `workers.sizes.${size}.account`, value: name })
  for (const [project, one] of Object.entries(config.projects)) {
    // What the project itself wrote, never what its group answers for it.
    for (const [harness, chosen] of Object.entries(ownAnswers(config, project).accounts ?? {}))
      if (chosen === from)
        writes.push({ key: `projects.${project}.accounts.${harness}`, value: name })
    const links = one.links ?? []
    if (links.some((link) => link.account === from))
      writes.push({
        key: `projects.${project}.links`,
        value: links.map((link) => ({ ...link, account: swap(link.account) })),
      })
  }
  for (const [group, one] of Object.entries(config.groups ?? {})) {
    for (const [harness, chosen] of Object.entries(one.accounts ?? {}))
      if (chosen === from) writes.push({ key: `groups.${group}.accounts.${harness}`, value: name })
    if (one.orchestrator?.account === from)
      writes.push({ key: `groups.${group}.orchestrator.account`, value: name })
    const then = one.orchestrator?.when_full
    if (then?.includes(from))
      writes.push({ key: `groups.${group}.orchestrator.when_full`, value: then.map(swap) })
  }
  return writes
}
