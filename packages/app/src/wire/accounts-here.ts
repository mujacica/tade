import type { Config, KeyReading, KeySpend } from '@tade/core'
import {
  CUSTOM,
  ENDPOINT,
  goneSaid,
  headersIn,
  KEYS_AND_AGENTS,
  modelListSaid,
  modelsAsked,
  orchestratorAccount,
  orchestratorNext,
  ownSignInName as ownNameOf,
  ownSignInName,
  ownSignInOn,
  ownUsedSaid,
  PROVIDERS,
  providerTitle,
  tadeOffers,
  windowLabel,
} from '@tade/core'
import type { AccountAway, AccountsAnswer, AccountsCall, WebAccounts } from '@tade/web'
import type { AccountView } from '@tade/workbench'
import { takeAccountRequests } from '@tade/workbench/account-requests'
import { withTranscript } from '../model.ts'
import { apiKeyRows } from '../spend.ts'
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
  /**
   * Tade's own account written through the one settings path, as the window's
   * Settings page writes it, which moves the orchestrator: its words said back.
   */
  setTade: (account: string, device: string) => Promise<string>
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
        said =
          call.do === 'tade' ? await this.moveTade(call.account, device) : await this.press(call)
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
    const config = this.wire.opts.client.config ?? this.wire.opts.config
    const ownName = ownNameOf(config, config.orchestrator.harness)
    return {
      accounts:
        views?.map((view) => withSpend(awayOf(view), this.wire.live?.apiKeySpend() ?? [])) ?? null,
      own: ownSignInOn(config),
      ownName,
      ownUsed: ownUsedSaid(config),
      tade: {
        account: orchestratorAccount(config),
        offers: tadeOffers(config, ownName),
        next: orchestratorNext(config).map((one) => one ?? ownName ?? 'your own sign-in'),
      },
      machine: machineKeys(this.wire.live?.keyReadingsHeld() ?? [], config),
      providers: [
        ...PROVIDERS.map((one) => ({ ...one, pays: [...one.pays] })),
        { id: ENDPOINT, title: CUSTOM, pays: [ENDPOINT] },
      ],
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

  /**
   * Tade's own conversation to another account: only one `tadeOffers` lets it
   * have, refused in its words otherwise, and written through the settings path.
   */
  private async moveTade(account: string, device: string): Promise<string> {
    const config = this.wire.opts.client.config ?? this.wire.opts.config
    const offer = tadeOffers(config, ownNameOf(config, config.orchestrator.harness)).find(
      (one) => (one.account ?? '') === account,
    )
    if (offer === undefined)
      throw new Error(`${account || 'your own sign-in'} is not an account Tade can run as here`)
    if (offer.off !== '') throw new Error(`Tade cannot run as ${offer.words}: ${offer.off}`)
    try {
      return await this.deps.setTade(account, device)
    } finally {
      this.changed()
    }
  }

  /** One press here, with the workbench's own act; what it did, said. Throws why not. */
  private async press(call: Exclude<AccountsCall, { do: 'look' | 'tade' }>): Promise<string> {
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
          const custom = call.kind === ENDPOINT
          const headers = headersIn((call.headers ?? '').split('\n'))
          const wrote = await client.addAccount({
            name: call.name,
            harness: call.harness,
            kind: call.kind,
            ...(folder && !custom ? { folder } : {}),
            ...(call.provider && !custom ? { provider: call.provider } : {}),
            ...(custom
              ? {
                  endpoint: call.endpoint ?? '',
                  headers,
                  ...(call.key?.trim() ? { key: call.key } : {}),
                  ...(call.model?.trim() ? { model: call.model } : {}),
                }
              : {}),
          })
          const name = call.name.trim().toLowerCase()
          const did = custom
            ? `${name} is added, and is asked for its models. Nothing runs on it until you say so: link it to a project, or move Tade to it.`
            : folder
              ? `${name} is added, in ${folder}.`
              : call.kind === 'api-key'
                ? `${name} is added: set its key.`
                : `${name} is added: sign it in.`
          return wrote ? `${did} ${wrote}.` : did
        }
        case 'endpoint':
          return await client.setEndpoint(call.account, {
            endpoint: call.endpoint,
            model: call.model.trim() || null,
          })
        case 'headers': {
          const headers = headersIn(call.headers.split('\n'))
          const count = Object.keys(headers).length
          await client.setEndpoint(call.account, { headers })
          return count === 0
            ? `${call.account} is sent no headers of yours.`
            : `${call.account} is sent ${count === 1 ? '1 header' : `${count} headers`} of yours with every request.`
        }
        case 'tade-next':
          return await client.orchestratorRunsAs({
            whenFull: call.account === '' ? null : [call.account],
          })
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
        case 'rename': {
          const thinks = client.orchestratorSignIn() === call.account
          const said = await client.renameAccount(call.account, call.name)
          // The orchestrator runs in a folder by account: started again under its new name.
          if (thinks) this.deps.moveThinker()
          return said
        }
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
    endpoint: view.endpoint,
    model: view.model,
    provider: providerTitle(view.whose),
    everyProject: view.everyProject,
    company: view.company,
    carries: view.carries,
    forTade: view.forOrchestrator === true,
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

/**
 * The keys this machine pays with that are no account: in the environment or
 * pi's own `auth.json`. Named by provider and where they are, never the key;
 * one an account already is (a key account of that provider) is left out.
 */
export function machineKeys(
  readings: readonly KeyReading[],
  config: Pick<Config, 'accounts'>,
): { provider: string; where: string }[] {
  const accounted = new Set(
    Object.values(config.accounts)
      .filter((one) => one.kind === 'api-key')
      .map((one) => one.provider ?? 'anthropic'),
  )
  return readings
    .filter((one) => !accounted.has(one.provider))
    .map((one) => ({
      provider: providerTitle(one.provider),
      where:
        one.credential.kind === 'env-key'
          ? (one.credential.variable ?? 'the environment')
          : 'pi’s auth.json',
    }))
}

/**
 * A key account's spend on its card, by Tade's own count of its provider: what
 * the Usage page says of that provider's key. Never nought for one nobody
 * counted: nothing counted is left unsaid.
 */
export function withSpend(card: AccountAway, keys: readonly KeySpend[]): AccountAway {
  if (card.kind !== 'api-key') return card
  const id = PROVIDERS.find((one) => one.title === card.provider)?.id ?? card.provider
  const row = apiKeyRows(keys).find((one) => one.id === id)
  return { ...card, spent: row ? `${row.today} today · ${row.week} this week` : null }
}
