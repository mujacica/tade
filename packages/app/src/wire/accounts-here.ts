import {
  goneSaid,
  KEYS_AND_AGENTS,
  modelListSaid,
  modelsAsked,
  orchestratorAccount,
  ownSignInName,
  ownSignInOn,
  windowLabel,
} from '@tade/core'
import type { AccountAway, AccountsAnswer, AccountsCall, WebAccounts } from '@tade/web'
import type { AccountView } from '@tade/workbench'
import { takeAccountRequests } from '@tade/workbench/account-requests'
import { withTranscript } from '../model.ts'
import { problem } from '../transcript.ts'
import { type Wiring, why } from './context.ts'

// Settings › Accounts for this machine, as this window answers it
// (`@tade/web`'s `accounts.ts`) — for the person's own phone — and what a
// terminal beside this window asked of the accounts (`tade accounts add`
// beside `tade serve`, `account-requests.ts`), done on the beat.
//
// Through the workbench's own acts — the ones the window's Accounts page
// calls — each followed by the config the window holds being the one written,
// and the page read again.
//
// **Written down as the device's**: a `web_did` line for every press, its verb
// and how it went, never a name typed or a key.

/** What the window gives it. */
export interface AccountsHereDeps {
  /** The config the window holds made the one the workbench wrote, as an account action here does. */
  use: () => void
  /** The window's own Accounts page read again; nothing where there is no page. */
  reread: () => void
  /** The orchestrator started again where its account now is, once any turn it is in is over. */
  moveThinker: () => void
}

export class AccountsHere implements WebAccounts {
  private readonly wire: Wiring
  private readonly deps: AccountsHereDeps
  /** One take of the spool at a time: an act can take longer than a beat. */
  private taking = false
  /** What stopped the last take, so a beat that finds it again says nothing. */
  private trouble: string | null = null

  constructor(wire: Wiring, deps: AccountsHereDeps) {
    this.wire = wire
    this.deps = deps
  }

  async carry(call: AccountsCall, device: string): Promise<AccountsAnswer> {
    let said: string | null = null
    let trouble = false
    if (call.do !== 'look') {
      try {
        said = await this.press(call)
        this.record(device, `account ${call.do}`, 'done')
      } catch (err) {
        said = why(err)
        trouble = true
        this.record(device, `account ${call.do}`, 'failed')
      }
    }
    const views = await this.wire.opts.client.accounts().catch((err: unknown) => {
      said = `Its harnesses could not be asked who they are signed in as: ${why(err)}`
      trouble = true
      return null
    })
    return {
      accounts: views?.map(awayOf) ?? null,
      own: ownSignInOn(this.wire.opts.client.config ?? this.wire.opts.config),
      said,
      trouble,
      keys: KEYS_AND_AGENTS,
    }
  }

  /** One beat: what a terminal asked of the accounts. */
  beat(): void {
    void this.takeRequests()
  }

  /** Do what a terminal spooled since the last beat, and answer it (`account-requests.ts`). */
  async takeRequests(): Promise<void> {
    if (this.taking) return
    this.taking = true
    try {
      const ran = this.thinksIn()
      const { taken, trouble } = await takeAccountRequests(
        this.wire.opts.home,
        this.wire.opts.client,
        this.wire.now(),
      )
      if (trouble !== null && trouble !== this.trouble) {
        const line = `What a terminal asked of the accounts could not be done here: ${trouble}`
        this.wire.put(
          withTranscript(
            this.wire.state,
            problem(this.wire.state.transcript, line, this.wire.now()),
          ),
        )
        this.wire.draw()
      }
      this.trouble = trouble
      if (taken > 0) {
        this.changed()
        if (this.thinksIn() !== ran) this.deps.moveThinker()
      }
    } finally {
      this.taking = false
    }
  }

  /** One press here, with the workbench's own act; what it did, said. Throws why not. */
  private async press(call: Exclude<AccountsCall, { do: 'look' }>): Promise<string> {
    const client = this.wire.opts.client
    try {
      switch (call.do) {
        case 'use': {
          await client.useAccount(call.harness, call.account)
          const who = this.whoOf(call.harness, call.account, 'its own sign-in')
          return `New agents run as ${who}.`
        }
        case 'models':
          return modelsAsked(await client.refreshModels())
        case 'sign-out':
          await client.signOut(call.harness, call.account)
          return `${this.whoOf(call.harness, call.account)} is signed out.`
        case 'add': {
          const folder = call.folder?.trim()
          await client.addAccount({
            name: call.name,
            harness: call.harness,
            kind: call.kind,
            ...(folder ? { folder } : {}),
          })
          const name = call.name.trim().toLowerCase()
          if (folder) return `${name} is added, in ${folder}.`
          return call.kind === 'api-key'
            ? `${name} is added: set its key.`
            : `${name} is added: sign it in.`
        }
        case 'folder': {
          const thinks = client.orchestratorSignIn() === call.account
          const told = await client.setAccountFolder(call.account, call.folder.trim() || null)
          this.deps.use()
          if (thinks) this.deps.moveThinker()
          return told
        }
        case 'move-own': {
          const thinks = client.orchestratorSignIn() === null
          const told = await client.moveOwnSignIn({
            folder: call.folder,
            name: call.name?.trim() || null,
          })
          this.deps.use()
          if (thinks) this.deps.moveThinker()
          return told
        }
        case 'own':
          return await client.useOwnSignIn(call.on)
        case 'remove': {
          const folder = client.config?.accounts[call.account]?.folder
          await client.removeAccount(call.account)
          return `${goneSaid(call.account, folder)}.`
        }
        case 'name': {
          const named = await client.nameOwnSignIn(
            call.harness,
            call.name === '' ? null : call.name,
          )
          return named === null
            ? 'Your own sign-in has no name.'
            : `Your own sign-in is called ${named}.`
        }
        case 'key': {
          const where = await client.saveAccountKey(call.account, call.key)
          return `${call.account}'s key is written in ${where}, beside the account.`
        }
      }
    } finally {
      this.changed()
    }
  }

  /** The sign-in and folder the orchestrator runs in by the config: another one, and it moves. */
  private thinksIn(): string {
    const { client, config } = this.wire.opts
    const now = client.config ?? config
    const name = orchestratorAccount(now)
    return JSON.stringify([name, name ? now.accounts[name]?.folder : null])
  }

  /** What an account action wrote, the workbench wrote: the window's config and page follow. */
  private changed(): void {
    this.deps.use()
    this.deps.reread()
  }

  /** What an account is called: its name, its own sign-in's name, or `the own sign-in`. */
  private whoOf(harness: string, account: string | null, own?: string): string {
    return account ?? ownSignInName(this.wire.opts.config, harness) ?? own ?? 'the own sign-in'
  }

  /** Written down as the device's: that it pressed, and how it went — never a name or a key. */
  private record(device: string, verb: string, state: string): void {
    void this.wire.opts.client.log
      .append({ type: 'web_did', detail: { device, verb, state } })
      .catch((err: unknown) => this.wire.note(new Error(`An account press from away: ${why(err)}`)))
  }
}

/**
 * A harness as the page heads its accounts: `Accounts`, never the harness's
 * name — there is one, and which it is is Tade's business, not the person's.
 */
function titleOf(_harness: string): string {
  return 'Accounts'
}

/** One account as the page draws it, out of what its harness said. */
export function awayOf(view: AccountView): AccountAway {
  return {
    harness: view.harness,
    title: titleOf(view.harness),
    name: view.name,
    ownName: view.ownName,
    kind: view.kind,
    folder: view.folder,
    canAdd: view.canAdd,
    why: view.why,
    signedIn: view.status.signedIn,
    who: view.status.who,
    plan: view.status.plan,
    problem: view.status.problem,
    ...(view.models ? { models: modelListSaid(view.models, Date.now()) } : {}),
    windows: (view.limits?.windows ?? []).map((one) => ({
      label: windowLabel(one.minutes),
      minutes: one.minutes,
      used: one.used,
    })),
    agents: view.agents,
    forNewAgents: view.forNewAgents,
    projects: [...view.projects],
    canSignIn: view.canSignIn,
    install: view.install
      ? 'command' in view.install
        ? view.install.command
        : view.install.cannot
      : null,
  }
}
