import { randomBytes } from 'node:crypto'
import {
  type Config,
  goneSaid,
  headersIn,
  type LaneId,
  modelsAsked,
  orchestratorAccount,
  ownSignInName,
  ownSignInOn,
  ownUsedSaid,
} from '@tade/core'
import type { AccountView } from '@tade/workbench'
import type { Frame } from '../frame.ts'
import { type PayRead, payerOf, payFactsOf } from '../panels/models/state.ts'
import { accountActions } from '../panels/settings/accounts.ts'
import { ACCOUNTS, settingsPanel } from '../panels/settings/state.ts'
import { promptPanel } from '../panels/small/state.ts'
import type { Ui } from '../screen.ts'
import { talkingTo } from '../talk-tab.ts'
import { endedIn, failureLines, typedFor } from '../updates.ts'
import { type Actions, notify, type Prompts, type Subject, type Wiring, why } from './context.ts'

// Who Tade runs as — each harness's own accounts, and how each provider is paid
// for — and the terminal a command is run in where somebody can watch it.
//
// What the programs Tade runs are and whether they are current is the Updates
// subject's (`updates.ts`), which runs an update in a terminal opened here.
// Nothing here installs anything: a command is typed into a terminal you are
// looking at, put in front before a key of it is typed.

/** What this subject needs from the rest of the window. */
export interface MachineDeps {
  /** Start Tade again, the way every reload goes. */
  reload(): void
  /** How big a terminal opened to watch a command should be. */
  terminalSize(): { cols: number; rows: number }
  /** Put a terminal in front, before a key of it is typed. */
  showTerminal(id: string): Promise<void>
  /** Run something on a screen of its own, with the window stopped behind it. */
  onScreenWith(flow: (ui: Ui) => Promise<void>): Promise<void>
  /** Read the models an agent can start on again: signing in changes them. */
  refreshModels(): Promise<void>
  /**
   * Write one setting the way its row on the Settings page does, and say how
   * it went; a value the config refuses is put back and thrown.
   */
  writeSetting(path: string, value: string): Promise<string>
  /** The window's config made the one the workbench wrote. */
  useConfig(config: Config): void
  /** Start this machine's orchestrator again, on what it is signed in as now. */
  restartOrchestrator(): void
}

type FolderPrompt = 'account-folder' | 'account-in-folder' | 'account-move-own'

/** `work ~/.claude-work` as its two halves; a folder alone, spaces and all, has no name before it. */
function nameAndFolder(text: string): { name?: string; folder: string } {
  const [, name, folder] = /^([a-z0-9][a-z0-9-]*)\s+([~/].*)$/i.exec(text.trim()) ?? []
  return name && folder ? { name: name.toLowerCase(), folder } : { folder: text.trim() }
}

/** How a provider is paid for, the way a page that asked says it. */
function credentialLabel(kind: 'signed-in' | 'api-key' | 'env-key' | undefined): string | null {
  if (kind === 'signed-in') return 'signed in'
  if (kind === 'api-key') return 'API key'
  if (kind === 'env-key') return 'env API key'
  return null
}

/** How long a watched install may run before Tade stops waiting and says it is still going. */
const WATCHED_MS = 30 * 60_000

export class Machine implements Subject {
  private readonly wire: Wiring
  private readonly deps: MachineDeps
  /**
   * Every account agents can run as, as each harness last said: asked in the
   * background, and again after anything is done to one.
   */
  private views: AccountView[] = []
  /**
   * How each provider is paid for, once read. Null until it has been, which is
   * not the same as none: a warning drawn before anybody looked is a warning
   * about nothing.
   */
  private paid: Record<string, 'signed-in' | 'api-key' | 'env-key'> | null = null

  constructor(wire: Wiring, deps: MachineDeps) {
    this.wire = wire
    this.deps = deps
  }

  /** What the Accounts page says, when Settings is open. */
  panel(): Frame['panel'] {
    if (this.wire.state.panel?.kind !== 'settings') return {}
    return {
      accounts: this.views,
      ownOff: this.ownOff(),
      ownUsed: ownUsedSaid(this.wire.opts.config),
    }
  }

  inputs() {
    return { accountActions: accountActions(this.views, this.ownOff()) }
  }

  /** Whether the own sign-in is turned off as an account. */
  private ownOff(): boolean {
    return !ownSignInOn(this.wire.opts.config)
  }

  actions(): Actions {
    return { reload: () => this.deps.reload(), '/login': () => this.logIn() }
  }

  /**
   * `/login` on the orchestrator's line: that orchestrator's harness signed in
   * with its own sign-in, as the account it runs as (`orchestrator.account`),
   * on the machine whose line it was typed on — this one's here, in a terminal
   * over the window, and another machine's on its tab, through its link.
   *
   * The orchestrator's harness runs headless, so its own TUI commands never
   * reach it, and a `/login` handed to it as a sentence is a model asked to
   * sign itself in. Signed in, it starts again so what it runs on is the new
   * sign-in, its conversation carried as on any restart. A harness with
   * nothing to sign in to says why where the line is.
   */
  async logIn(): Promise<void> {
    const there = talkingTo(this.wire.state)
    if (there !== null) {
      // A Tade Server's orchestrator signs in on the server, never over `tade/1`.
      notify(this.wire, `${there}'s orchestrator is signed in on ${there}, not from here`)
      return
    }
    const config = this.wire.opts.config
    const harness = config.orchestrator.harness
    const account = orchestratorAccount(config)
    const who = account ?? ownSignInName(config, harness) ?? 'its own sign-in'
    let code = null as number | null
    try {
      const signing = this.wire.opts.client.signInFor(harness, account)
      await this.deps.onScreenWith(async (ui) => {
        ui.say(`  The orchestrator runs as ${who}. ${signing.how}`)
        code = await ui.run(
          account ?? harness,
          signing.launch.command,
          signing.launch.args,
          signing.launch.env,
        )
      })
    } catch (err) {
      notify(this.wire, `the orchestrator cannot be signed in here: ${why(err)}`)
      this.wire.draw()
      return
    }
    await this.readKeys()
    if (code !== 0) {
      notify(this.wire, `${who}'s sign-in ended before it finished: the orchestrator is as it was`)
      this.wire.draw()
      return
    }
    this.deps.restartOrchestrator()
  }

  /**
   * An account is added in two steps because the second depends on the first:
   * an API key account goes straight on to its key, and a subscription goes
   * straight into the harness's own sign-in, in a terminal you can see.
   */
  prompts(): Prompts {
    return {
      'account-name': async (panel, text) => {
        if (!panel.target) return
        const [harness = '', kind = 'subscription'] = panel.target.split('\u0000')
        const name = text.trim().toLowerCase()
        await this.wire.opts.client.addAccount({
          name,
          harness,
          kind: kind === 'api-key' ? 'api-key' : 'subscription',
        })
        if (kind === 'api-key') {
          this.wire.put({
            ...this.wire.state,
            panel: { ...promptPanel('account-key', `${name}'s API key`, 'KEY'), target: name },
          })
          return
        }
        this.wire.put({ ...this.wire.state, panel: settingsPanel(ACCOUNTS) })
        await this.signInto(harness, name)
        await this.loadAccountViews()
      },
      // A label, written through the same door as its row on the Models
      // page (`workers.default_names.<harness>`): empty takes the name away.
      'account-own-name': async (panel, text) => {
        if (!panel.target) return
        const harness = panel.target
        // Nothing to take away is nothing to write: without a name or an
        // added account there is no row, and an empty name is no name.
        const named = this.views.some((one) => one.harness === harness && one.ownName)
        if (text === '' && !named) {
          this.wire.put({ ...this.wire.state, panel: settingsPanel(ACCOUNTS) })
          return
        }
        const told = await this.deps.writeSetting(
          `workers.default_names.${harness}`,
          text.toLowerCase(),
        )
        this.wire.put({
          ...this.wire.state,
          panel: { ...settingsPanel(ACCOUNTS), saved: told },
        })
        await this.loadAccountViews()
      },
      // Everywhere the config names it, in one write (`renameAccount`).
      'account-rename': async (panel, text) => {
        if (!panel.target || text.trim() === '') return
        try {
          const told = await this.wire.opts.client.renameAccount(panel.target, text.trim())
          const config = this.wire.opts.client.config
          if (config) this.deps.useConfig(config)
          // The orchestrator runs in an account's folder by its name: started again under the new one.
          if (orchestratorAccount(config ?? this.wire.opts.config) === text.trim().toLowerCase())
            this.deps.restartOrchestrator()
          this.wire.put({ ...this.wire.state, panel: { ...settingsPanel(ACCOUNTS), saved: told } })
        } catch (err) {
          this.wire.put({
            ...this.wire.state,
            panel: { ...settingsPanel(ACCOUNTS), error: why(err) },
          })
        }
        await this.loadAccountViews()
      },
      // Through the row's own door, which does it as an act (`Settings.acted`).
      'account-folder': async (panel, text) => {
        if (!panel.target) return
        await this.told(
          await this.deps.writeSetting(`accounts.${panel.target}.folder`, text.trim()),
        )
      },
      'account-in-folder': async (panel, text) => {
        if (!panel.target) return
        const { name, folder } = nameAndFolder(text)
        if (!name) throw new Error('say its name and then its folder: work ~/.claude-work')
        await this.wire.opts.client.addAccount({ name, harness: panel.target, folder })
        await this.told(`${name} is added, in ${folder}.`)
      },
      // Its name and address; its key and headers are their own presses after.
      'account-endpoint': async (panel, text) => {
        if (!panel.target) return
        const [name = '', endpoint = '', ...rest] = text.trim().split(/\s+/)
        if (endpoint === '' || rest.length > 0)
          throw new Error('say its name and then its address: local http://localhost:11434/v1')
        await this.wire.opts.client.addAccount({
          name,
          harness: panel.target,
          kind: 'endpoint',
          endpoint,
        })
        await this.told(
          `${name.toLowerCase()} is added. Set its key or headers beside it if it wants them; nothing runs on it until you link it to a project or choose it.`,
        )
      },
      // Both at once, as Away's Change is: a model left out is taken away.
      'account-endpoint-at': async (panel, text) => {
        if (!panel.target) return
        const [endpoint = '', model = '', ...rest] = text.trim().split(/\s+/)
        if (endpoint === '' || rest.length > 0)
          throw new Error('say its address and then its model: http://localhost:11434/v1 qwen3')
        await this.told(
          await this.wire.opts.client.setEndpoint(panel.target, {
            endpoint,
            model: model === '' ? null : model,
          }),
        )
      },
      // One at a time, the others left as they are: a field has one line, and values are never drawn.
      'account-header': async (panel, text) => {
        if (!panel.target) return
        const name = panel.target
        const client = this.wire.opts.client
        const gone = /^\s*([^:]+?)\s*:\s*$/.exec(text)?.[1]
        const said = gone === undefined ? headersIn([text]) : {}
        const title = (gone ?? Object.keys(said)[0] ?? '').toLowerCase()
        const now = Object.entries(client.config?.accounts[name]?.headers ?? {})
        const others = now.filter(([one]) => one.toLowerCase() !== title)
        if (gone !== undefined && others.length === now.length)
          throw new Error(`${name} is sent no header called ${gone}`)
        await client.setEndpoint(name, { headers: { ...Object.fromEntries(others), ...said } })
        await this.told(
          gone === undefined
            ? `${name} is sent ${Object.keys(said)[0]} with every request.`
            : `${name} is sent ${gone} no more.`,
        )
      },
      'account-move-own': async (_panel, text) => {
        const client = this.wire.opts.client
        const thinks = client.orchestratorSignIn() === null
        const said = await client.moveOwnSignIn(nameAndFolder(text))
        await this.told(said)
        if (thinks) this.deps.restartOrchestrator()
      },
      'account-key': async (panel, text) => {
        if (!panel.target) return
        const where = await this.wire.opts.client.saveAccountKey(panel.target, text)
        this.wire.put({
          ...this.wire.state,
          panel: {
            ...settingsPanel(ACCOUNTS),
            saved: `${panel.target}'s key is written in ${where}, beside the account.`,
          },
        })
        await this.loadAccountViews()
      },
    }
  }

  /** The Accounts page again, saying what an act did, with the config the workbench wrote. */
  private async told(saved: string): Promise<void> {
    this.deps.useConfig(this.wire.opts.client.config)
    this.wire.put({ ...this.wire.state, panel: { ...settingsPanel(ACCOUNTS), saved } })
    await this.loadAccountViews()
  }

  /** One of the three prompts about a folder, put up. */
  private askFolder(purpose: FolderPrompt, title: string, target: string, text = ''): void {
    const label = purpose === 'account-in-folder' ? 'NAME AND FOLDER' : 'FOLDER'
    this.wire.put({
      ...this.wire.state,
      panel: { ...promptPanel(purpose, title, label, text), target },
    })
    this.wire.draw()
  }

  /** Every account agents can run as, as each harness last said. */
  get accounts(): AccountView[] {
    return this.views
  }

  /**
   * How a provider is paid for, or undefined where there is no credential
   * for it — out of **both** places a credential can be.
   *
   * One of them is a key: an environment variable, or what pi's own sign-in
   * stored, which is what `opts.credentials` reads. The other is **a harness
   * being signed in**, which is a credential for the provider that harness
   * declares it talks to (`AccountView.provider`) and is how a Claude
   * subscription pays for `anthropic` without a key existing anywhere.
   *
   * Only the first was read, so every provider no key covered was drawn as
   * "not signed in" — an orchestrator on a live Claude subscription said it
   * had no account, while agents on the same subscription worked. A key wins
   * where there is one, because that is the order the harness itself asks in.
   */
  paidBy(provider: string): 'signed-in' | 'api-key' | 'env-key' | undefined {
    const key = this.paid?.[provider]
    if (key) return key
    if (this.paid === null) return undefined
    return this.views.some((one) => one.provider === provider && one.status.signedIn)
      ? 'signed-in'
      : undefined
  }

  /** Everything read about how providers are paid for, for the model list to say. */
  payRead(): PayRead {
    return {
      paid: this.paid,
      variables: this.wire.opts.keyVariables ?? {},
      signIns: this.views,
    }
  }

  /** How a provider is paid for, in the words a page that asked says it in. */
  credential(provider: string | null): string | null {
    return provider ? credentialLabel(this.paidBy(provider)) : null
  }

  /**
   * What is wrong with how a provider is paid for, for a surface that has room
   * only for what needs somebody.
   *
   * Nothing at all where a credential was found — that a thing is working is
   * not news — and nothing while none have been read yet, because "not signed
   * in" and "nobody has looked" are two answers and only one of them is worth
   * a person's attention.
   *
   * Said by `payerOf`, as the model picker says it, for the sign-in the thing
   * runs as (`runsAs`: its harness's sign-in and account). A provider a plan
   * pays for — `claude-code` — is paid by *that* sign-in, which no key and no
   * harness's declared provider stands for: Pi Durable declares none, so
   * asking `paidBy` labelled an orchestrator answering on a live Claude
   * subscription "not signed in". Only a sign-in that said it is signed out is
   * a problem; one not read yet is nobody having looked.
   */
  credentialProblem(
    provider: string | null,
    runsAs?: { harness: string; account: string | null },
  ): string | null {
    if (!provider || this.paid === null) return null
    if (this.paidBy(provider)) return null
    if (!runsAs) return 'not signed in'
    const facts = payFactsOf(this.payRead(), provider, runsAs.harness, runsAs.account)
    return payerOf({ provider }, facts)?.usable === false ? 'not signed in' : null
  }

  /**
   * Run a command in a terminal somebody is looking at, rather than behind
   * their back: the same terminal each time, opened if it is not there, and
   * put in front before a key of it is typed.
   */
  async watchCommand(name: string, command: string): Promise<void> {
    try {
      const id = await this.watched(name)
      if (id) await this.wire.opts.client.runInTerminal(id, command)
      else notify(this.wire, `Run it yourself: ${command}`)
    } catch (err) {
      this.wire.note(err)
    }
    this.wire.draw()
  }

  /**
   * Run a command where somebody can watch it, as `watchCommand` does, and
   * read how it ended off what the terminal printed — the tagged ending an
   * update is read by (`typedFor`, `endedIn`). `none` where there was no
   * terminal to run it in, and it was said; `closed` where the terminal went
   * first; `waited` past the deadline, still running in front of them.
   */
  async runWatched(
    name: string,
    command: string,
    limitMs = WATCHED_MS,
  ): Promise<{ ended: 'ok' | 'failed' | 'closed' | 'waited' | 'none'; lines: string[] }> {
    const id = await this.watched(name)
    if (!id) {
      notify(this.wire, `Run it yourself: ${command}`)
      this.wire.draw()
      return { ended: 'none', lines: [] }
    }
    const client = this.wire.opts.client
    const nonce = randomBytes(4).toString('hex')
    let printed = ''
    let settle: (ended: 'ok' | 'failed' | 'closed') => void = () => {}
    const ending = new Promise<'ok' | 'failed' | 'closed'>((resolve) => {
      settle = resolve
    })
    // Watched before a key is typed, so an ending printed at once is not missed.
    const watching = await client.watch(
      id as LaneId,
      (chunk) => {
        printed = (printed + Buffer.from(chunk).toString('utf8')).slice(-4_096)
        const ended = endedIn(printed, nonce)
        if (ended) settle(ended)
      },
      { lines: 1, onExit: () => settle('closed') },
    )
    let timer: NodeJS.Timeout | undefined
    try {
      await client.runInTerminal(id, typedFor(command, nonce, process.platform))
      const ended = await Promise.race([
        ending,
        new Promise<'waited'>((resolve) => {
          timer = setTimeout(() => resolve('waited'), limitMs)
          timer.unref?.()
        }),
      ])
      if (ended !== 'failed') return { ended, lines: [] }
      // What it printed, for the reason: a terminal that cannot be read says so.
      const lines = await client.readTerminal(id, 200).then(
        (screen) => failureLines(screen, nonce, 4, process.platform),
        (err: unknown) => [`its terminal could not be read back: ${why(err)}`],
      )
      return { ended, lines }
    } finally {
      if (timer) clearTimeout(timer)
      watching.stop()
    }
  }

  /**
   * The terminal of that name in the project you are in, opened the size of the
   * pane it will be drawn in if it is not there, and put in front. Null where
   * there is no project, and so no folder to open a shell in: what was going
   * to run there is then the caller's to say.
   */
  async watched(name: string): Promise<string | null> {
    const project =
      this.wire.state.project ?? Object.keys(this.wire.opts.config.projects)[0] ?? null
    if (!project) return null
    let id: string | null = null
    try {
      id = this.wire.opts.client.terminal(name, project).id
    } catch {
      // None open under that name yet.
    }
    if (!id) {
      const size = this.deps.terminalSize()
      const opened = await this.wire.opts.client.openTerminal({
        project,
        name,
        cols: size.cols,
        rows: size.rows,
      })
      id = opened.id
    }
    this.wire.put({ ...this.wire.state, panel: null })
    await this.deps.showTerminal(id)
    return id
  }

  /**
   * Ask every harness who its accounts are signed in as, and draw what they
   * say.
   */
  async loadAccountViews(): Promise<void> {
    this.views = await this.wire.opts.client.accounts().catch(() => this.views)
    this.wire.draw()
  }

  /**
   * Do something to an account from the Accounts page: sign it in with its
   * harness's own sign-in, sign it out, have new agents use it, add one, set
   * a key, name a harness's own sign-in, or take one away. Whatever happens is
   * said on the page.
   */
  async accountAction(id: string): Promise<void> {
    const [, verb = '', harness = '', named = ''] = id.split(':')
    const name = named || null
    // Never the harness's name: there is one, and it is not the person's to read.
    const title = 'your own sign-in'
    // The own sign-in by the name somebody gave it, where they did.
    const own = this.views.find((one) => one.harness === harness && one.name === null)?.ownName
    const folder = this.views.find((one) => one.harness === harness && one.name === name)?.folder
    const at = name === null ? undefined : this.wire.opts.client.config?.accounts[name]
    const custom = at?.kind === 'endpoint'
    try {
      switch (verb) {
        case 'sign-in':
          await this.signInto(harness, name)
          this.onPage(
            `${name ?? own ?? title}: signed in, as far as its sign-in says below.`,
            null,
            false,
          )
          break
        case 'sign-out':
          await this.wire.opts.client.signOut(harness, name)
          this.onPage(`${name ?? own ?? title} is signed out.`, null, false)
          break
        case 'use':
          await this.wire.opts.client.useAccount(harness, name)
          this.onPage(`New agents run as ${name ?? own ?? 'its own sign-in'}.`, null, false)
          break
        case 'models': {
          this.onPage('Asking each account for its models…')
          this.onPage(modelsAsked(await this.wire.opts.client.refreshModels()), null, false)
          await this.deps.refreshModels()
          break
        }
        case 'folder': {
          if (!name) return
          const now = this.views.find((one) => one.harness === harness && one.name === name)
          this.askFolder('account-folder', `${name}'s folder`, name, now?.folder ?? '')
          return
        }
        case 'add-folder':
          this.askFolder('account-in-folder', 'Add an account in a folder you have', harness)
          return
        case 'move-own':
          this.askFolder(
            'account-move-own',
            own ? `Move ${own} to a folder of its own` : 'Move your own sign-in to a folder',
            harness,
          )
          return
        case 'own-off':
        case 'own-on':
          this.onPage(
            await this.deps.writeSetting('workers.own_sign_in', String(verb === 'own-on')),
            null,
            false,
          )
          break
        case 'remove':
          try {
            if (name) await this.wire.opts.client.removeAccount(name)
          } finally {
            this.removed(id)
          }
          this.onPage(`${goneSaid(name ?? '', folder)}.`, null, false)
          break
        case 'add':
        case 'add-key':
          this.wire.put({
            ...this.wire.state,
            panel: {
              ...promptPanel(
                'account-name',
                verb === 'add' ? 'Add an account' : 'Add an account paid with an API key',
                'NAME',
              ),
              target: `${harness}\u0000${verb === 'add' ? 'subscription' : 'api-key'}`,
            },
          })
          this.wire.draw()
          return
        case 'add-endpoint':
          this.wire.put({
            ...this.wire.state,
            panel: {
              ...promptPanel('account-endpoint', 'Add a custom endpoint', 'NAME AND ADDRESS'),
              target: harness,
            },
          })
          this.wire.draw()
          return
        case 'endpoint': {
          if (!name) return
          const now = [at?.endpoint, at?.model].filter(Boolean).join(' ')
          this.wire.put({
            ...this.wire.state,
            panel: {
              ...promptPanel('account-endpoint-at', `Change ${name}`, 'ADDRESS AND MODEL', now),
              target: name,
            },
          })
          this.wire.draw()
          return
        }
        case 'header':
          if (!name) return
          this.wire.put({
            ...this.wire.state,
            panel: {
              ...promptPanel('account-header', `${name}'s headers`, 'HEADER'),
              target: name,
              headers: Object.keys(at?.headers ?? {}),
            },
          })
          this.wire.draw()
          return
        case 'name':
          this.wire.put({
            ...this.wire.state,
            panel: {
              ...promptPanel('account-own-name', 'Name your own sign-in', 'NAME', own ?? ''),
              target: harness,
              empty: true,
            },
          })
          this.wire.draw()
          return
        case 'rename':
          if (!name) return
          this.wire.put({
            ...this.wire.state,
            panel: {
              ...promptPanel('account-rename', `Rename ${name}`, 'NAME', name),
              target: name,
            },
          })
          this.wire.draw()
          return
        case 'key':
          if (!name) return
          this.wire.put({
            ...this.wire.state,
            panel: {
              ...promptPanel('account-key', `${name}'s API key`, 'KEY'),
              target: name,
              // A server of their own may want none; an API-key account is nothing without.
              ...(custom ? { empty: true } : {}),
            },
          })
          this.wire.draw()
          return
      }
    } catch (err) {
      const said = this.onPage(null, why(err), false)
      // Closed while it ran: said where the window says what went wrong,
      // rather than on a page nobody has open.
      if (!said) notify(this.wire, `${name ?? own ?? title}: ${why(err)}`)
    }
    await this.loadAccountViews()
  }

  /** The page's Removing… taken off the account, however the removal ended. */
  private removed(id: string): void {
    const panel = this.wire.state.panel
    if (panel?.kind === 'settings' && panel.removing === id) {
      this.wire.put({ ...this.wire.state, panel: { ...panel, removing: null } })
    }
  }

  /** An account's own sign-in, in a terminal inside this one, then the accounts read again. */
  async signInto(harness: string, name: string | null): Promise<void> {
    const signing = this.wire.opts.client.signInFor(harness, name)
    await this.deps.onScreenWith(async (ui) => {
      ui.say(`  ${signing.how}`)
      await ui.run(name ?? harness, signing.launch.command, signing.launch.args, signing.launch.env)
    })
    // Only the keys and what they change: whoever asked for this sign-in reads
    // the accounts back itself the moment the terminal closes, and asking
    // every harness who it is twice over is twice the wait for one answer.
    await this.readKeys()
  }

  /**
   * Who each provider is paid by, and what an agent could start on.
   *
   * Both halves of "paid by", because there are two and the answer needs both:
   * the keys (`credentials`), and which harnesses are signed in, which is a
   * credential for the provider each of them declares. Read apart, a sign-in
   * counted for nothing until something else happened to read the accounts —
   * so the strip said "not signed in" about a subscription that was working.
   */
  async loadAccounts(): Promise<void> {
    // Side by side: asking a harness is a program run, and the keys and the
    // accounts have nothing to say to each other. One after the other is that
    // wait twice over, on the one beat this is read — the window's own start.
    const [, views] = await Promise.all([
      this.readKeys(),
      // A look that could not be taken leaves what was read last, as below.
      this.wire.opts.client.accounts().catch(() => this.views),
    ])
    this.views = views
    this.wire.draw()
  }

  /** The keys, and the models a change to them changes. */
  private async readKeys(): Promise<void> {
    // A look that could not be taken is not a look that found nothing: what was
    // read last stands. It used to become an empty answer, which said nothing
    // while nothing was drawn for an absent credential — and now that an absent
    // one is drawn as "not signed in", an empty answer would tell somebody they
    // are signed out of a provider they are talking through.
    //
    // And it is said rather than swallowed. Nothing else in the window notices
    // this failing: the strip draws what the last good read said, so without a
    // line in the strip a machine whose keys have become unreadable looks
    // exactly like one whose keys are fine.
    const read = await this.wire.opts.credentials?.().catch((err: unknown) => {
      this.wire.note(err)
      return null
    })
    this.paid = read ?? this.paid
    await this.deps.refreshModels()
    this.wire.draw()
  }

  /**
   * Say on the Settings page what just happened, where it is still open.
   *
   * `drawn` is false where the caller draws once at the end: the account
   * actions each say their line and then read the accounts back, which draws.
   * False where the page is not open, so what went wrong can be said elsewhere.
   */
  private onPage(saved: string | null, error: string | null = null, drawn = true): boolean {
    const panel = this.wire.state.panel
    const open = panel?.kind === 'settings'
    if (open) {
      this.wire.put({ ...this.wire.state, panel: { ...panel, saved, error } })
    }
    if (drawn) this.wire.draw()
    return open
  }
}
