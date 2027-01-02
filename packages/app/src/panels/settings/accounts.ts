import type { AccountKind, AccountModels } from '@tade/core/pure'
import type { PanelOutcome } from '../outcome.ts'
import { stay } from '../outcome.ts'
import type { SettingsPanel } from './state.ts'

// The Accounts page's own: who each harness's agents run as, and what can be
// done about it.
//
// Beside `updates.ts` for the same reason — neither page is a list of values in
// a config file, and `state.ts` is the file every setting's keys and clicks go
// through. What the page *looks* like is `view.ts`, as every other page's is.

/**
 * One thing that can be done on the Accounts page: `account:<verb>:<harness>:<name>`,
 * the name empty for a harness's own sign-in.
 */
export interface AccountAction {
  id: string
  label: string
  danger?: boolean
  /** The harness it is about. */
  harness: string
  /** The person's own folder that account is. */
  folder?: string | null
  /** The account it is about, `null` being its harness's own sign-in; absent for adding one. */
  account?: string | null
}

/** What an account needs from the page: enough to say how it stands and what can be done. */
export interface AccountShown {
  harness: string
  name: string | null
  /** What its own sign-in is called, on that row, where somebody named it (`workers.default_names`). */
  ownName?: string | null
  kind: AccountKind
  /** Where a custom endpoint is. */
  endpoint?: string | null
  /** Whose it is, as the harness names the provider (`providerOf`). */
  whose?: string
  /** Which projects it may carry, in words worked out from the rules (`carriesSaid`). */
  carries?: string
  /** The person's own folder it is, where it is one. */
  folder?: string | null
  canAdd: boolean
  why: string | null
  status: { signedIn: boolean; who: string | null; plan: string | null; problem: string | null }
  /** The models it last said it has (`modelListSaid`); absent where it keeps no list. */
  models?: AccountModels
  /** Its plan's windows, shortest first, each by its length. */
  limits: { windows: readonly { minutes: number; used: number }[] } | null
  agents: number
  forNewAgents: boolean
  /** The projects whose own answer it is, whatever the machine's is. */
  projects?: readonly string[]
  /** Whether the orchestrator runs as it; null or absent where it talks through another harness. */
  forOrchestrator?: boolean | null
  canSignIn: boolean
  /**
   * What would put its harness on this machine, where it is not here: the
   * line setup offers, or why nothing here can. Absent or null where it is.
   */
  install?: { command: string } | { cannot: string } | null
}

/**
 * Everything that can be done to accounts, account by account and harness by
 * harness, in the order the page draws them — which is the order the
 * keyboard walks them, since both come from here.
 */
export function accountActions(
  accounts: readonly AccountShown[],
  /** The own sign-in is turned off, so it has no row and turning it on is offered (`workers.own_sign_in`). */
  ownOff = false,
): AccountAction[] {
  const actions: AccountAction[] = []
  const id = (verb: string, harness: string, name: string | null) =>
    `account:${verb}:${harness}:${name ?? ''}`
  const harnesses = harnessesShown(accounts, ownOff)
  for (const harness of harnesses) {
    const mine = accounts.filter((one) => one.harness === harness)
    for (const one of mine) {
      const at = one.name
      if (one.kind === 'api-key') {
        actions.push({
          id: id('key', harness, at),
          label: one.status.signedIn ? 'Change its key…' : 'Set its key…',
          harness,
          account: at,
        })
      } else if (one.kind === 'endpoint') {
        actions.push(
          { id: id('endpoint', harness, at), label: 'Change…', harness, account: at },
          { id: id('key', harness, at), label: 'Set its key…', harness, account: at },
          { id: id('header', harness, at), label: 'Its headers…', harness, account: at },
        )
      } else if (one.canSignIn) {
        actions.push({
          id: id('sign-in', harness, at),
          label: one.status.signedIn ? 'Sign in again…' : 'Sign in…',
          harness,
          account: at,
        })
        // Signing out is the harness's own, for one that keeps accounts apart.
        if (one.status.signedIn && one.canAdd) {
          actions.push({ id: id('sign-out', harness, at), label: 'Sign out', harness, account: at })
        }
      }
      // What its own sign-in is called (`workers.default_names`), for a harness
      // that keeps accounts apart or one already named: a label, which signs
      // nothing in and moves nobody.
      if (at === null && (one.canAdd || one.ownName)) {
        actions.push({ id: id('name', harness, at), label: 'Name it…', harness, account: at })
      }
      // Its label to an account in a folder the person has, then the own
      // sign-in off: refused, saying what still runs as it, until nothing does.
      if (at === null && one.canAdd) {
        actions.push({
          id: id('move-own', harness, at),
          label: 'Move to a folder…',
          harness,
          account: at,
        })
        actions.push({ id: id('own-off', harness, at), label: 'Turn off', harness, account: at })
      }
      if (at !== null) {
        actions.push({ id: id('rename', harness, at), label: 'Rename…', harness, account: at })
      }
      if (at !== null && one.kind === 'subscription') {
        actions.push({ id: id('folder', harness, at), label: 'Its folder…', harness, account: at })
      }
      if (!one.forNewAgents && (one.canAdd || mine.length > 1)) {
        actions.push({
          id: id('use', harness, at),
          label: 'Use for new agents',
          harness,
          account: at,
        })
      }
      // The way off a plan the orchestrator has used up: it cannot be asked to
      // move itself with no turns left. Written as `orchestrator.account`.
      if (one.forOrchestrator === false) {
        actions.push({
          id: id('orchestrator', harness, at),
          label: 'Use for the orchestrator',
          harness,
          account: at,
        })
      }
      if (at !== null) {
        actions.push({
          id: id('remove', harness, at),
          label: 'Remove',
          danger: true,
          harness,
          account: at,
          ...(one.folder ? { folder: one.folder } : {}),
        })
      }
    }
    if (ownOff || mine.some((one) => one.canAdd)) {
      actions.push({ id: id('add', harness, null), label: 'Add an account…', harness })
      actions.push({
        id: id('add-folder', harness, null),
        label: 'Add one in a folder you have…',
        harness,
      })
      // An API key's agents run on the own sign-in, so with that off there is none to add.
      if (ownOff)
        actions.push({ id: id('own-on', harness, null), label: 'Use your own sign-in', harness })
      else
        actions.push({
          id: id('add-key', harness, null),
          label: 'Add an API-key account…',
          harness,
        })
      actions.push({
        id: id('add-endpoint', harness, null),
        label: 'Add a custom endpoint…',
        harness,
      })
      if (mine.length > 0)
        actions.push({ id: id('models', harness, null), label: 'Refresh models', harness })
    }
  }
  return actions
}

/** The harnesses with sign-ins to draw: one with none left still has what adds one. */
export function harnessesShown(accounts: readonly AccountShown[], ownOff: boolean): string[] {
  const all = [...new Set(accounts.map((one) => one.harness))]
  return all.length === 0 && ownOff ? ['durable'] : all
}

/**
 * Carry out an account action, asking twice for the one that cannot be undone.
 *
 * Removing signs the account out and deletes its folder, which for one that
 * has run agents is gigabytes and takes seconds: the page says so while it
 * happens, and a press on the button meanwhile does nothing. Left to say
 * "Remove" again with the row still there, it read as a second press that
 * had been thrown away — so it was pressed twice more, and the account was
 * removed twice at once.
 */
export function accountChoice(
  panel: SettingsPanel,
  id: string,
  /** The person's own folder the account is, which removing it leaves as it is. */
  folder: string | null = null,
): PanelOutcome {
  if (panel.removing === id) return stay(panel)
  if (!id.startsWith('account:remove:')) {
    return { panel: { ...panel, confirm: null }, submit: true, choice: id }
  }
  if (panel.confirm !== id)
    return stay({
      ...panel,
      confirm: id,
      saved: folder ? `${folder} and its sign-in are left as they are.` : null,
      error: null,
    })
  const name = id.split(':')[3] ?? ''
  return {
    panel: {
      ...panel,
      confirm: null,
      removing: id,
      saved: folder
        ? `Removing ${name} from Tade: ${folder} is left as it is…`
        : `Removing ${name}: signing it out and deleting its folder…`,
      error: null,
    },
    submit: true,
    choice: id,
  }
}
