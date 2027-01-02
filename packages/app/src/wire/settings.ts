import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import {
  accountFor,
  allowedWith,
  type ChangedLine,
  type ChannelNamed,
  type Config,
  clearedByHarness,
  copiedHosts,
  copiesUnreadSays,
  effectsSaid,
  extensionsGroup,
  findSecret,
  GITHUB_APP,
  GITHUB_APP_IN,
  type GroupWrite,
  goneSaid,
  groupNameFrom,
  groupWrites,
  HARNESS_CHOICES,
  heldSays,
  historyOf,
  isChanged,
  leftOnOwn,
  loadConfig,
  marked,
  modelChosen,
  NEW_GROUP,
  nameThisMachine,
  openedGroup,
  orchestratorAccount,
  orchestratorsRefused,
  ownByName,
  ownSignInName,
  parseSetting,
  projectsMoved,
  projectsTold,
  providerBeside,
  refusedSays,
  resolveRoute,
  routingOf,
  type SettingChange,
  type SettingGroup,
  sameAsGroup,
  secretPath,
  settingsOf,
  type ThinkingLevel,
  tadeHeld,
  tookBackSays,
  withoutCopies,
} from '@tade/core'
import type { SuggestedSetting } from '@tade/core/model-suggestions'
import { intakeGroup } from '@tade/core/settings-intake'
import {
  planServerRemoval,
  removeServer as removeMcpServer,
  type ServerRemovalOptions,
} from '@tade/mcp-broker'
import { inTime, isCredential } from '@tade/web'
import { CREDENTIAL, changeOf, foldConfigChanges, heldIn } from '@tade/workbench/config-changes'
import { BUMP_GROUP } from '../bump-history.ts'
import type { Frame } from '../frame.ts'
import { checkKey } from '../keys.ts'
import { withTranscript } from '../model.ts'
import type { SharesShown } from '../panels/context.ts'
import type { HistoryShown } from '../panels/settings/detail.ts'
import { LOOK_AGAIN } from '../panels/settings/domain.ts'
import type { GroupShown, LinksShown } from '../panels/settings/links.ts'
import { onSection, pageOf } from '../panels/settings/page.ts'
import { scopeHere } from '../panels/settings/scopes.ts'
import {
  ASK_TADE,
  actsOf,
  DONE,
  SET_UP,
  type SettingsPanel,
  settingsPanel,
  UPDATES,
  visibleSettings,
} from '../panels/settings/state.ts'
import { keysPanel } from '../panels/small/state.ts'
import { ACTED, writeSetting } from '../settings.ts'
import { tadeDid } from '../transcript.ts'
import { shownBumps } from './bump-history.ts'
import { recordChange, recordWritten } from './config-written.ts'
import {
  type Actions,
  configPathOf,
  flash,
  notify,
  type Subject,
  type Submits,
  tilde,
  type Wiring,
  why,
} from './context.ts'
import { shownReports } from './folder-reports.ts'
import { ModelAdviceLook } from './model-advice.ts'
import {
  askedSetting,
  type SettingTools,
  type SettingWriting,
  settingTools,
} from './setting-tools.ts'
import { wireAbout } from './talk-wire.ts'
import { DomainLook } from './web-domain.ts'

// The Settings page, and the one path a setting is written by.
//
// A setting Tade accepts and ignores is worse than one it does not have, so
// every write here reads the config back and uses what loaded: a value the
// schema refuses is put back as it was, with the reason on the page, rather
// than left in a file Tade will not open next time. A credential goes the
// same way as everything else — it is a setting — and what is said back says
// whether a variable in your shell still wins over what you just typed.

export type { SettingTools } from './setting-tools.ts'

/** How a config read is taken: ordinarily, or in one of removal's two phases. */
export type ConfigReload = 'ordinary' | 'remove-sessions' | 'remove-written'

/** What this subject needs from the rest of the window. */
export interface SettingsDeps {
  /** Read and apply the config again, awaiting session shutdown only in removal's first phase. */
  takeConfig?(mode?: ConfigReload): Promise<void>
  /** Ask each harness for its accounts again: a sign-in made elsewhere counts. */
  loadAccounts(): void
  /**
   * A project's links on Settings › Projects (`project-links.ts`): what the block under its name
   * draws, and its Change, Remove and Add. Absent, the page draws no links.
   */
  links?(): {
    shown(project: string): LinksShown | null
    /** A group's Company block on Settings › Project groups (`groupLines`). */
    group(id: string): GroupShown | null
    press(control: string): Promise<boolean>
  }
  /**
   * Ask the harnesses in play what they run, again. Needed the moment a
   * harness *changes*: the models of one nobody has asked are no models at
   * all, so the picker for the new harness opened empty — and the page it
   * opened under was still offering the three harness names above it, which
   * is what "the model dropdown offers pi, claude, codex" was.
   */
  refreshModels(): Promise<void>
  /**
   * Supported thinking levels per model id (`provider/id`), from the catalogs
   * already asked of the harnesses, so Settings limits thinking pickers and
   * refuses unsupported levels.
   */
  modelLevels?(): Readonly<Record<string, readonly ThinkingLevel[]>>
  /**
   * The channels there are, as their ids and names now, for a block of Settings ›
   * Threads rows each; null while the threads are still being read, when
   * `#general` and the channels the config names are drawn.
   */
  channels?(): readonly ChannelNamed[] | null
  /** Read what is installed on this machine, for the Updates page. */
  lookAtWhatIsInstalled(): void
  /** Tell the orchestrator how hard to think; the reason back, if it could not be told. */
  tellThinking(level: ThinkingLevel): Promise<string | null>
  /**
   * Start the orchestrator again on the account the config now names, its
   * conversation carried there: at once, or once the turn it is on is over
   * where that turn is what asked for it.
   */
  moveThinker(afterTurn: boolean): void
  /** Which orchestrators there are, or what one runs on or hears of, may have moved (`Heart.configured`). */
  thinkers?(): void
  /** An extension has been handed the config again: its setup is read afresh. */
  setupChanged(): void
  /** Open an extension's own setup page; false where it has none to open, off or not loaded. */
  openSetup(extension: string): boolean
  /** Say this to the orchestrator, as the person: what a search could not find, asked of Tade. */
  ask(said: string): void
  /** Add, sign into or forget an account, from the Accounts page. */
  accountAction(choice: string): Promise<void>
  /** Install or reload, from the Updates page. */
  updateAction(choice: string): Promise<void>
  /** Open a file in your editor: the config, from the button that says where it is. */
  openFile(path: string): Promise<void>
  /** Put a setting's value on the clipboard. Never a credential — `copyHere` refuses those. */
  copy(text: string): Promise<boolean>
  /** The anti-sleep hold is taken or dropped to match what the config now says. */
  holdSleep(): void
  /**
   * The away view: its listener brought up or down to match what the config
   * now says, and its pairing controls, which the Away page draws under the
   * switch that turned it on (`Away.follow`, `Away.carry`).
   */
  away(): { follow(): void; carry(control: string): Promise<void> }
  /** The live links Settings › Shares lists, and a Revoke on one (`wire/web-shares.ts`). */
  shares?(): { shown(): readonly SharesShown[]; revoke(id: string): Promise<string | null> }
}

export class Settings implements Subject {
  private readonly wire: Wiring
  private readonly deps: SettingsDeps
  /** The records the public name needs, under its row (`web-domain.ts`). */
  private readonly domain: DomainLook
  private readonly advisor: ModelAdviceLook
  /** A fold under way, so a slow disk never stacks beats; and what last stopped one (`fold`). */
  private folding: Promise<void> | null = null
  private foldTrouble: string | null = null
  /** What was last said of Tade's own account (`sayHeld`). */
  private heldSaid: string | null = null
  /** What the journal says was done to the setting whose detail is open, by its path. */
  private historyShown: { path: string; shown: HistoryShown } | null = null
  /** Model thinking levels learned lazily on write when no live `Routes` catalog was supplied. */
  private learnedLevels: Record<string, readonly ThinkingLevel[]> = {}

  constructor(wire: Wiring, deps: SettingsDeps) {
    this.wire = wire
    this.deps = deps
    this.domain = new DomainLook({ look: () => wire.opts.domain ?? null, draw: () => wire.draw() })
    this.advisor = new ModelAdviceLook(wire)
  }

  /**
   * What the page says about itself. The accounts, the models and whether this
   * terminal reports key releases are three other subjects' answers, folded in
   * beside these: the Settings page is the one place in the window that is
   * genuinely drawn out of four of them.
   */
  panel(): Frame['panel'] {
    const panel = this.wire.state.panel
    if (panel?.kind === 'keys') return {}
    if (panel?.kind !== 'settings') return {}
    if (panel.category === pageOf('models')) void this.advisor.look()
    const settings = this.advisor.rows(this.rows(), true)
    return {
      settings,
      lanesSurvive: this.wire.opts.client.driver.capabilities.detach,
      configPath: tilde(this.path),
      budgetWarnings: 0,
      domain: this.domainShown(panel, settings),
      shares: this.deps.shares?.().shown() ?? null,
      ...(onSection(panel, BUMP_GROUP) && panel.advanced
        ? { bumpHistory: shownBumps(this.wire) }
        : {}),
      ...(panel.detail !== null ? { settingHistory: this.historyOf(panel.detail) } : {}),
      ...this.reportsShown(panel, settings),
      ...this.groupShown(panel, settings),
    }
  }

  /** The group chosen on Settings › Project groups, as away's Groups page draws it (`groupLines`). */
  private groupShown(panel: SettingsPanel, settings: readonly SettingGroup[]): Frame['panel'] {
    if (panel.category !== pageOf('project-groups') || panel.search !== '' || panel.detail !== null)
      return {}
    const group = scopeHere(panel.scope, panel.category, settings)
    const shown = group === null ? null : (this.deps.links?.().group(group) ?? null)
    return shown === null ? {} : { groupShown: shown }
  }

  /**
   * What the project chosen on Settings › Projects had its agents reach for outside it, where it
   * has links (`folder-reports.ts`), and its links themselves (`project-links.ts`), where nothing
   * else covers the page.
   */
  private reportsShown(panel: SettingsPanel, settings: readonly SettingGroup[]): Frame['panel'] {
    if (panel.category !== pageOf('projects') || panel.search !== '' || panel.detail !== null)
      return {}
    const project = scopeHere(panel.scope, panel.category, settings)
    const shown = shownReports(this.wire, project)
    const links = project === null ? null : (this.deps.links?.().shown(project) ?? null)
    return {
      ...(shown === null ? {} : { folderReports: shown }),
      ...(links === null ? {} : { projectLinks: links }),
    }
  }

  /**
   * What was done to the setting a detail is open on, asked of the journal
   * once for each one opened and drawn when it answers: a fold over its
   * `config_changed` lines, never a tally kept here.
   */
  private historyOf(path: string): HistoryShown {
    if (this.historyShown?.path === path) return this.historyShown.shown
    const asked = { path, shown: 'reading' as HistoryShown }
    this.historyShown = asked
    void inTime(this.history(path), HISTORY_MS, null)
      .then((changes) => {
        asked.shown = changes ?? 'unavailable'
      })
      .catch((err: unknown) => {
        // Said, and the detail says it could not read the journal.
        this.wire.note(err)
        asked.shown = 'unavailable'
      })
      .finally(() => this.wire.draw())
    return asked.shown
  }

  /**
   * The look under the Public name row, while the page shows that row with a
   * name in it: asked once for each opening of the page (`DomainLook.want`).
   */
  private domainShown(panel: SettingsPanel, groups: readonly SettingGroup[]) {
    const name = this.wire.opts.config.surfaces.web.public
    if (name === '') return null
    if (!visibleSettings(panel, groups).some((one) => one.path === PUBLIC)) return null
    this.domain.want(name.toLowerCase())
    return this.domain.view(name.toLowerCase())
  }

  inputs() {
    return { settings: this.advisor.rows(this.rows(), true) }
  }

  /** Setup › Models on the Desk asks once, without making ordinary settings reads dial. */
  async advisedRows(): Promise<SettingGroup[]> {
    await this.advisor.look()
    return this.advisor.rows(this.rows())
  }

  actions(): Actions {
    return {
      keys: () => {
        this.wire.put({ ...this.wire.state, panel: keysPanel() })
        this.wire.draw()
      },
      settings: async () => {
        await this.open()
      },
      budgets: async () => {
        await this.open('budgets')
      },
      // The strip's `remote off`: the switch that turns the away view on is here.
      'away-settings': async () => {
        await this.open('away')
      },
    }
  }

  submits(): Submits {
    return {
      // A key changed on the sheet, through the one write every setting goes
      // through: refused there as anywhere (`checkKey`), and said on the
      // sheet either way, which stays open on the key it changed.
      keys: async (_panel, choice) => {
        const [path, value] = (choice ?? '').split('\u0000')
        if (!path || value === undefined) return
        let said: { saved: string | null; error: string | null }
        try {
          said = { saved: await this.write(path, value), error: null }
        } catch (err) {
          said = { saved: null, error: why(err) }
        }
        const now = this.wire.state.panel
        // Closed by now, there is nobody to say it to on the sheet.
        if (now?.kind === 'keys') this.wire.put({ ...this.wire.state, panel: { ...now, ...said } })
        this.wire.draw()
      },
      // One press can be two acts — what leaving a field saves, and then what
      // the click that left it meant — and they are done in the order they
      // were written. A write that fails stops the ones behind it: the page
      // stays open with the reason on it rather than closing over the top of
      // a value that did not save.
      settings: async (panel, choice) => {
        for (const act of choice === undefined ? [] : actsOf(choice)) {
          await this.act(panel, act)
          if (this.wire.state.panel?.kind === 'settings' && this.wire.state.panel.error) return
        }
      },
    }
  }

  /** One of them: a write, the page closing, or whatever else was pressed. */
  private async act(panel: SettingsPanel, choice: string): Promise<void> {
    if (choice === DONE) {
      this.wire.put({ ...this.wire.state, panel: null })
      return
    }
    if (choice.startsWith('suggest:')) {
      const [path, value] = choice.slice('suggest:'.length).split('=')
      const model = this.inputs()
        .settings.flatMap((group) => group.settings)
        .find((row) => row.path === path) as SuggestedSetting | undefined
      if (
        model &&
        value !== undefined &&
        model.suggestions?.choices.some((one) => one.value === value)
      ) {
        await this.save(panel, model.path, value)
      } else {
        this.wire.put({
          ...this.wire.state,
          panel: {
            ...panel,
            saved: null,
            error: 'That model suggestion has changed. Choose again.',
          },
        })
        this.wire.draw()
      }
      return
    }
    if (choice.startsWith('write:')) {
      const [path, value] = choice.slice('write:'.length).split('\u0000')
      if (path !== undefined) await this.save(panel, path, value ?? '')
      return
    }
    if (choice === 'open-file') {
      this.wire.put({ ...this.wire.state, panel: null })
      await this.deps.openFile(this.path)
      return
    }
    if (choice.startsWith(`${ASK_TADE}:`)) {
      this.askTade(choice.slice(ASK_TADE.length + 1))
      return
    }
    if (choice.startsWith('copy:')) {
      await this.copied(panel, choice.slice('copy:'.length))
      return
    }
    if (choice.startsWith(SET_UP)) {
      this.setUp(panel, choice.slice(SET_UP.length))
      return
    }
    // Which account the orchestrator runs as is a setting, written by the
    // door every setting is, so the page's button and the row are one act.
    if (choice.startsWith('account:orchestrator:')) {
      const [, , , name = ''] = choice.split(':')
      await this.save(panel, OWN_ACCOUNT, name)
      this.deps.loadAccounts()
      return
    }
    if (choice.startsWith('account:')) {
      await this.deps.accountAction(choice)
      // What an account action wrote, the workbench wrote: the rows that say
      // which account new agents run as read the config the window holds.
      this.use(this.wire.opts.client.config)
    }
    if (choice.startsWith('updates:')) await this.deps.updateAction(choice)
    if (choice === LOOK_AGAIN) this.domain.again()
    if (choice.startsWith('away-')) await this.deps.away().carry(choice)
    // Allow and Block under what a project's agents reached for: its rows, through the one write.
    const reached = /^reached-(allow|block):([a-z0-9][a-z0-9-]*):(.*)$/s.exec(choice)
    if (reached) {
      const [, how, project = '', path = ''] = reached
      if (how === 'block') await this.save(panel, `projects.${project}.other_folders`, 'block')
      else {
        const had = this.wire.opts.config.projects[project]?.allow?.folders ?? []
        await this.save(panel, `projects.${project}.allow.folders`, allowedWith(had, path))
      }
      return
    }
    if (/^(link-(change|remove|add)|group-(apart|ordinary|each|give|take)):/.test(choice)) {
      await this.deps.links?.().press(choice)
      return
    }
    if (choice.startsWith('share-revoke:')) {
      const why = await this.deps.shares?.().revoke(choice.slice('share-revoke:'.length))
      if (typeof why === 'string') notify(this.wire, why)
      else flash(this.wire, 'revoked: that link opens nothing now')
      this.wire.draw()
    }
  }

  /**
   * What a search did not find, asked of the orchestrator in the person's own
   * words — what they typed, said as theirs because it is: the page closes so
   * its answer is what they see. Its `tade_settings` reads every row and
   * understands phrasing a search cannot.
   */
  private askTade(words: string): void {
    this.wire.put({ ...this.wire.state, panel: null })
    this.wire.draw()
    const said = words === '' ? 'Which setting do I want?' : `Which setting is ${words}?`
    this.deps.ask(said)
  }

  /**
   * A setting an extension's own page fills in, a row per name: that page,
   * so one key has one editor in the window. Where the extension has no page
   * to open — turned off — the line it is typed into instead, and why.
   */
  private setUp(panel: SettingsPanel, path: string): void {
    const setting = this.rows()
      .flatMap((group) => group.settings)
      .find((one) => one.path === path)
    if (setting?.type.kind !== 'text' || !setting.type.setUpIn) return
    if (this.deps.openSetup(setting.type.setUpIn)) return
    this.wire.put({
      ...this.wire.state,
      panel: {
        ...panel,
        editing: { path, text: setting.value },
        saved: `${setting.type.setUpIn} has no page to fill this in while it is off: typed here, like ${setting.type.placeholder}`,
      },
    })
    this.wire.draw()
  }

  /**
   * Every setting Settings shows: what the config holds, and a field for each
   * credential the loaded extensions ask for — so a key can be pasted here as
   * well as on the extension's own page, and is kept in the same one place.
   */
  rows(): SettingGroup[] {
    const secrets = (this.wire.opts.extensions?.secrets() ?? []).map((one) => ({
      path: one.path,
      title: `${one.title} ${one.label.toLowerCase()}`,
      means: one.means,
      value: one.value,
      from: one.from,
      placeholder: one.placeholder,
      variables: one.variables,
    }))
    // The GitHub App's private key is intake's setting, and a window that does
    // not load intake (a local Tade) would otherwise not list it, while
    // Connect GitHub still writes it and the review watches read it.
    const appPath = secretPath(GITHUB_APP_IN, GITHUB_APP.key.key)
    if (!secrets.some((one) => one.path === appPath)) {
      const settings = this.wire.opts.config.extensions[GITHUB_APP_IN]
      const held = findSecret({
        settings,
        key: GITHUB_APP.key.key,
        env: process.env,
        variables: [GITHUB_APP.key.env],
      })
      const text = settings?.[GITHUB_APP.key.key]
      secrets.push({
        path: appPath,
        title: 'GitHub App private key',
        means: GITHUB_APP.key.means,
        value: typeof text === 'string' ? text : '',
        from: held?.from ?? null,
        placeholder: '',
        variables: [GITHUB_APP.key.env],
      })
    }
    // What each harness can be told to think at, as it declares it: a level
    // one of them does not have is never offered for it.
    const levels: Record<string, readonly ThinkingLevel[]> = {}
    for (const harness of HARNESS_CHOICES) {
      const can = this.wire.opts.client.capabilitiesOf(harness.id)
      if (can) levels[harness.id] = can.thinkingLevels
    }
    // A server's held Tade boxes every agent, so no project's push mode is said to need a worktree.
    const groups = settingsOf(
      this.wire.opts.config,
      secrets,
      levels,
      this.wire.opts.keptBy ?? null,
      this.wire.opts.client.boxes,
      this.modelLevels(),
      this.deps.channels?.() ?? undefined,
    )
    // Intake's group only where something here reads a source: a loaded watch
    // that declares one (`WatchOffer.intake`). A Tade Server's held Tade
    // loads them; a window that loads none takes no work from outside, and a
    // page of grants for it would be settings it accepts and ignores.
    const intake = (this.wire.opts.extensions?.watches() ?? []).some((one) => one.intake !== null)
    if (!intake) return groups.filter((group) => group.id !== 'intake')
    // Built with no server here (`drawnHere`), intake's rows were dropped as a
    // server's; a window whose watch reads a source reads them too — a laptop
    // is where somebody connects GitHub — so they come back, and only they:
    // boxes and how long transcripts are kept stay a server's.
    if (groups.some((group) => group.id === 'intake')) return groups
    const away = groups.findIndex((group) => group.id === 'away')
    const at = away < 0 ? groups.length : away + 1
    return [
      ...groups.slice(0, at),
      ...marked([intakeGroup(this.wire.opts.config)]),
      ...groups.slice(at),
    ]
  }

  /**
   * Every row a setting can be written by: the page's, and every extension's
   * own settings beside them (`extensionsGroup`) — the orchestrator's to read
   * and, as far as each extension declared, to change, through the same write.
   */
  reachable(): SettingGroup[] {
    const rows = this.rows()
    const shown = new Set(rows.flatMap((group) => group.settings.map((one) => one.path)))
    const extensions = extensionsGroup(this.wire.opts.extensions?.declared() ?? [], shown)
    // What the person opened to their own words (`openedGroup`): rows the
    // page has doors of its own for — the Accounts page, the Extensions page.
    const names = (this.wire.opts.extensions?.list() ?? [])
      .filter((one) => one.source !== 'mcp')
      .map((one) => one.name)
    const opened = openedGroup(this.wire.opts.config, names)
    opened.settings = opened.settings.filter((one) => !shown.has(one.path))
    return [...rows, ...(extensions ? [extensions] : []), opened]
  }

  /**
   * Every row not at what Tade does on its own (`isChanged`): the Changed
   * filter and the ● mark, here and on every surface that reads this wire.
   */
  changed(): string[] {
    return this.reachable().flatMap((group) =>
      group.settings.filter((one) => isChanged(one)).map((one) => one.path),
    )
  }

  /**
   * What was done to the setting at `path`, newest first: who, when and on
   * whose words (`historyOf`), out of the journal's `config_changed` lines. A
   * credential's line is said as whether there was one, whatever an old line
   * carried, because a key is never read back (`KEYS_AND_AGENTS`).
   */
  async history(path: string): Promise<SettingChange[]> {
    const lines = await this.wire.opts.client.events({ types: ['config_changed'] })
    const changes = historyOf(path, lines)
    if (!this.secret(path)) return changes
    // A line written since says `set` or `not set` already, and stays so.
    const held = (text: string) => (text === 'not set' ? text : heldSays(text))
    return changes.map((one) => ({ ...one, was: held(one.was), now: held(one.now) }))
  }

  /** What the orchestrator may do with the config, and the boundary it is held to (`settingTools`). */
  tools(): SettingTools {
    return settingTools(this.wire, this.orchestrators())
  }

  /** Change one setting on somebody's behalf, or say why not (`askedSetting`). */
  async change(req: { path: string; value: string; said: string }): Promise<string> {
    return askedSetting(this.wire, this.orchestrators(), req)
  }

  /** The rows the orchestrator reads and the one write, for `settingTools`. */
  private orchestrators(): SettingWriting {
    return {
      rows: () => this.reachable(),
      write: (path, value, by, said) => this.write(path, value, by, said),
      account: (name, harness, by, said) => this.account(name, harness, by, said),
      addIn: (name, folder, by, said) => this.addIn(name, folder, by, said),
      removeServer: (name, by, said) => this.removeServer({ name, by, said }),
    }
  }

  /**
   * An account added to `harness`, or taken away where it is null, with the
   * workbench's own acts — the ones the Accounts page presses — written down
   * as `config_changed` by whoever asked, with their words, and the config the
   * window holds made the one they wrote.
   */
  private async account(
    name: string,
    harness: string | null,
    by: string,
    said: string,
  ): Promise<string> {
    const client = this.wire.opts.client
    const asked = { by, said }
    const folder = client.config.accounts[name]?.folder
    if (harness === null) await client.removeAccount(name, asked)
    else await client.addAccount({ name, harness, by: asked })
    this.use(client.config)
    this.deps.loadAccounts()
    if (harness === null) return `${goneSaid(name, folder)}.`
    return client.config.accounts[name]?.kind === 'api-key'
      ? `${name} is added: its key is theirs to type into Settings › Accounts.`
      : `${name} is added. Signing in is theirs — Settings › Accounts or \`tade accounts sign-in ${name}\` — and never through me.`
  }

  /** An account added in a folder the person has, on their words: there, and nothing put in it. */
  private async addIn(name: string, folder: string, by: string, said: string): Promise<string> {
    const client = this.wire.opts.client
    await client.addAccount({ name, harness: 'durable', folder, by: { by, said } })
    this.use(client.config)
    this.deps.loadAccounts()
    return `${name} is added, in ${folder}. If it is not signed in yet, that is theirs: Settings › Accounts or \`tade accounts sign-in ${name}\`.`
  }

  /**
   * An account's folder, or the own sign-in on or off: the workbench's own act
   * rather than a write, since agents may be running in what it names.
   */
  private async acted(path: string, value: string, by: string, said: string): Promise<string> {
    const client = this.wire.opts.client
    const asked = { by, said }
    const name = /^accounts\.([^.]+)\.folder$/.exec(path)?.[1]
    // By the orchestrator from inside its own turn: said before it is moved.
    const thinks = name !== undefined && client.orchestratorSignIn() === name
    try {
      const told = name
        ? await client.setAccountFolder(name, value.trim() || null, asked)
        : await client.useOwnSignIn(value !== 'false', { asked })
      this.use(client.config)
      if (thinks) this.deps.moveThinker(by === 'orchestrator')
      return told
    } finally {
      this.use(client.config)
      this.deps.loadAccounts()
    }
  }

  /** Where the config is, for the page that says so and the button that opens it. */
  get path(): string {
    return configPathOf(this.wire.opts)
  }

  private removalOptions(): ServerRemovalOptions {
    return { configPath: this.path, ...this.wire.opts.mcpRemoval }
  }

  /** A custom off server's removal preview; enabled and catalogue-only rows have no Remove. */
  async serverRemoval(name: string): Promise<{ rev: string; what: string } | null> {
    const plan = await planServerRemoval(this.removalOptions(), name)
    return plan?.custom && !plan.on ? { rev: plan.rev, what: plan.what } : null
  }

  /** Remove or reset a whole server entry, with its kept credentials, through the one write path. */
  async removeServer(asked: {
    name: string
    was?: string
    by: string
    said?: string
    customOnly?: boolean
  }): Promise<string> {
    const before = heldIn(this.path)
    const done = await removeMcpServer(
      this.removalOptions(),
      asked.name,
      async (config, phase) => {
        if (this.deps.takeConfig) {
          await this.deps.takeConfig(phase === 'sessions' ? 'remove-sessions' : 'remove-written')
        } else {
          this.use(config, false)
          this.wire.opts.extensions?.useServers(config.mcp.servers)
          await this.wire.opts.extensions?.reconfigure(config.extensions)
          if (phase === 'sessions') await this.wire.opts.endServers?.(config.mcp.servers)
        }
        this.deps.setupChanged()
      },
      { ...(asked.was !== undefined ? { was: asked.was } : {}), customOnly: asked.customOnly },
    )
    recordWritten(this.wire, before, done.writes, asked.by, asked.said ?? '')
    return done.said
  }

  /**
   * Open the Settings page: on a category, on one project of the Projects page
   * or one source of Intake's, or on everything matching `search`.
   */
  async open(category = 'agents', search = '', scope = ''): Promise<string> {
    this.wire.put({ ...this.wire.state, panel: settingsPanel(category, search, scope) })
    this.domain.forget()
    this.wire.draw()
    // Asked each time the page opens: a sign-in made in another terminal counts.
    this.deps.loadAccounts()
    if (category === UPDATES) this.deps.lookAtWhatIsInstalled()
    return 'Settings are open.'
  }

  /**
   * The config as it is now, everywhere that holds one. The workbench keeps its
   * own copy, and it is the one that decides where agents work, how many may
   * run and what they are told: a setting saved here that only the window saw
   * would say "applies now" and apply to nothing.
   */
  use(config: Config, endServers = true, exists = existsSync(this.path)): void {
    this.wire.opts.config = config
    this.wire.opts.configExists = exists
    this.wire.opts.client.config = config
    this.wire.opts.client.configExists = exists
    // What this machine is called, at once: the next carry, claim and push say it.
    nameThisMachine(config.machine.name)
    this.wire.live?.useConfig(config)
    // The tools that never ask, from the next tool call (`useAutoAllow`): what an Inbox's Always allow writes.
    this.wire.opts.client.workers?.useAutoAllow(config.approvals.auto_allow)
    // The extensions with them, because a project opened is a project every
    // extension may be asked about and every watch may look at — on the next
    // call and the next look, not after Tade is started again.
    this.wire.opts.extensions?.useProjects(projectsTold(config), config.agents)
    this.wire.opts.extensions?.useRouting(routingOf(config))
    // And an MCP server turned off, by whichever door: off is at once, and so
    // is the end of its session, and of its program where it runs one.
    if (endServers) {
      this.wire.opts.extensions?.useServers(config.mcp.servers)
      void this.wire.opts.endServers?.(config.mcp.servers)
    }
    // The machine is held awake or let go here rather than in the button, so
    // the page, the button and a tool changing it on somebody's word all reach
    // the machine the same way.
    this.deps.holdSleep()
    // And the away view is listening or not, for the same reason: the switch is
    // where somebody expects the code to appear, not the next time Tade starts.
    this.deps.away().follow()
    this.deps.thinkers?.()
    this.sayHeld(config)
  }

  /**
   * In Tade's own conversation, that Tade cannot answer on the account it runs on
   * (`tadeHeld`): as Tade opens and when a change makes it so, once until it moves, rather
   * than at the message that is refused.
   */
  sayHeld(config: Config): void {
    const held = tadeHeld(config)
    if (held === this.heldSaid) return
    this.heldSaid = held
    if (held === null) return
    const wire = wireAbout(this.wire, null)
    wire.put(withTranscript(wire.state, tadeDid(wire.state.transcript, held, wire.now())))
    wire.draw()
  }

  /**
   * Write one setting from the page, and say on it how it went. A value the
   * schema refuses is put back as it was, with the reason in the panel —
   * never left in a file Tade will not open next time.
   */
  async save(panel: SettingsPanel, path: string, value: string): Promise<void> {
    try {
      const told = await this.write(path, value)
      // A group just made is the one to go on with.
      const scope = path === NEW_GROUP ? groupNameFrom(value) : panel.scope
      this.wire.put({ ...this.wire.state, panel: { ...panel, scope, saved: told, error: null } })
    } catch (err) {
      this.wire.put({ ...this.wire.state, panel: { ...panel, saved: null, error: why(err) } })
    }
    this.wire.draw()
  }

  /**
   * Write a key that has no field on this page, and say nothing on screen
   * about it: which of a project's checks Tade runs here is decided on the page
   * that draws them, and is an ordinary config key underneath.
   *
   * The same door as every field — into the file, read back, handed to
   * everywhere a config is held, and written down as `config_changed`, because
   * a change nobody watched still has to be one somebody can find and undo. A
   * config that would not load is put back exactly as it was, and the reason
   * is thrown to whoever asked.
   *
   * `undefined` takes the key away, which is how a preference stops being one.
   *
   * A string as well as a flag, because one of the keys with no field is a
   * **generated** value rather than a preference: the notification signing key
   * (`surfaces.web.push_key`). It goes through this door rather than reaching
   * `writeSetting` itself, so the generated one is written, read back, handed
   * to everywhere a config is held and recorded as `config_changed` exactly as
   * a typed one is — and a key whose write left the file unloadable puts it
   * back.
   *
   * And a key a guided page wrote (`web-connect.ts`): any value the file can
   * hold, said on its line as `by` whoever wrote it.
   *
   * An extension's own key is handed to the extensions here too, as `write`
   * does from the page: a key Connect Slack kept, or a GitHub App it made, is
   * read with on the next look rather than after Tade is started again.
   */
  async writeKey(
    key: string,
    value: Parameters<typeof writeSetting>[2],
    was: string,
    how: { by?: string } = {},
  ): Promise<void> {
    let before: string | null = null
    try {
      before = readFileSync(this.path, 'utf8')
    } catch {
      // No file yet: this write starts one, and there is nothing to put back.
    }
    writeSetting(this.path, key, value)
    const loaded = await loadConfig(this.path)
    if (!loaded.ok) {
      if (before !== null) writeFileSync(this.path, before)
      throw new Error(loaded.issues[0]?.message ?? 'the config would not load with that')
    }
    this.use(loaded.config)
    if (key.startsWith('extensions.')) {
      await this.wire.opts.extensions?.reconfigure(loaded.config.extensions)
      this.deps.setupChanged()
    }
    void this.recorded({
      path: key,
      was,
      // **Never the value where it is a credential**, which is the one thing
      // this line may not carry: a key is never in the journal
      // (`KEYS_AND_AGENTS`), and is said as whether there is one.
      now: said(key, value as boolean | string | undefined),
      by: how.by ?? 'window',
    })
    // And what the change needs beyond the config being used, as from the page
    // or a terminal.
    const trouble = await this.followed(key, loaded.config, clearedByHarness(key).length > 0)
    if (trouble) this.said(`${key} applies when the orchestrator next starts: ${trouble}`)
  }

  /**
   * One `config_changed` line, said in the conversation where the journal
   * would not take it: without it a change is one nobody can find and undo.
   * Begun before anything is awaited, so lines written in a loop keep their
   * order.
   */
  private recorded(detail: Record<string, string>): Promise<void> {
    return recordChange(this.wire, detail)
  }

  /**
   * On the window's beat: the config changes a terminal made while this window
   * held the journal, written down by its own append (`foldConfigChanges`), so
   * every number in it is still this window's. Trouble is said once.
   *
   * And taken, as this window takes a change of its own, because `tade config`
   * says a setting *is now* what was typed, and a setting Tade accepts and
   * ignores until it is started again is worse than one it does not have —
   * most of all under `tade serve`, where a terminal over SSH is the only
   * page there is (`taken`).
   */
  async fold(switched?: () => Promise<void>, fresh = false): Promise<void> {
    // A beat skips a fold already under way. A carry (`fresh`) waits it out
    // and folds again, because what a terminal wrote after that fold read the
    // spool is what it is waiting for.
    while (this.folding !== null) {
      if (!fresh) return
      // A fold that threw throws here too: the carry waiting on it says so.
      await this.folding
    }
    const run = this.foldOnce(switched)
    this.folding = run
    try {
      await run
    } finally {
      this.folding = null
    }
  }

  private async foldOnce(switched?: () => Promise<void>): Promise<void> {
    const paths: string[] = []
    const { trouble } = await foldConfigChanges(this.wire.opts.home, (line) => {
      paths.push(String(line.detail?.path))
      return this.wire.opts.client.log.append(line)
    })
    if (trouble !== null && trouble !== this.foldTrouble) {
      this.said(`The changes a terminal made to the config are not in the journal yet: ${trouble}`)
    }
    this.foldTrouble = trouble
    if (paths.length > 0) {
      await this.taken(paths, switched).catch((err: unknown) =>
        this.said(`What a terminal changed in the config is not taken here: ${why(err)}`),
      )
    }
  }

  /**
   * What a terminal changed (`fold`), taken: the config read back and used
   * everywhere one is held, then what each change needs beyond that
   * (`followed`). One that moved an extension or a server — `tade extensions
   * disable`, `tade mcp disable` — is taken the way the Extensions page's own
   * switch takes one, which is `switched`: the config read back and handed to
   * the extensions with it, so off is at once and on still waits for a start.
   * Where there are no extensions there is nothing for it to hand over.
   */
  private async taken(paths: readonly string[], switched?: () => Promise<void>): Promise<void> {
    const host = this.wire.opts.extensions
    if (switched && host && paths.some((path) => SWITCH.test(path))) await switched()
    else {
      const loaded = await loadConfig(this.path)
      if (!loaded.ok) throw new Error(loaded.issues[0]?.message ?? 'the config would not load')
      this.use(loaded.config)
    }
    // A line means the value changed, so a harness path is one changing hands.
    for (const path of new Set(paths)) {
      const config = this.wire.opts.config
      const trouble = await this.followed(path, config, clearedByHarness(path).length > 0)
      if (trouble) {
        this.said(`What a terminal changed applies when the orchestrator next starts: ${trouble}`)
      }
    }
  }

  /**
   * What a change at `path` needs once the config that has it is used, beyond
   * what `use` reaches — whoever made it, this page (`write`) or a terminal
   * (`taken`). Why the orchestrator could not be told, where it could not.
   * `afterTurn` is the orchestrator having made it from inside its own turn.
   */
  private async followed(
    path: string,
    config: Config,
    changedHands: boolean,
    afterTurn = false,
  ): Promise<string | null> {
    // Which account new agents run as is drawn on the Accounts page too.
    if (ACCOUNT_ROW.test(path)) this.deps.loadAccounts()
    // The account it runs as is the folder its process was started with, so
    // it is started again there: telling the one running changes nothing.
    if (path === OWN_ACCOUNT) this.deps.moveThinker(afterTurn)
    const [, company] = COMPANYS_MODEL.exec(path) ?? []
    if (company !== undefined) void this.wire.opts.restartThinker?.(company)
    // Tade's own model, as its picker does (`chooseModel`): started again on it, its
    // conversation with it, once any turn it is on is over — a press from a phone
    // mid-answer would otherwise cut that answer off.
    if (path === OWN_MODEL) {
      if (this.wire.opts.restartThinker === undefined) return 'nothing here can start it again'
      this.deps.moveThinker(true)
      return null
    }
    // A harness that just changed hands has never been asked what it runs,
    // and its model setting is the next thing somebody opens. Drawn when it
    // answers, because a list opened before then says the harness has none,
    // and an idle window draws nothing new until something moves.
    if (changedHands) void this.deps.refreshModels().then(() => this.wire.draw())
    // How hard the orchestrator thinks is live only if the one running is
    // told: a setting that looks applied and is not is worse than one that
    // waits honestly, so where it could not be told, it says so.
    return path === 'orchestrator.thinking' && config.orchestrator.thinking
      ? await this.deps.tellThinking(config.orchestrator.thinking)
      : null
  }

  /** A line of Tade's own in the conversation. */
  private said(text: string): void {
    this.wire.put(
      withTranscript(this.wire.state, tadeDid(this.wire.state.transcript, text, this.wire.now())),
    )
    this.wire.draw()
  }

  /** Model thinking levels from `Routes` (or learned lazily on write), or undefined when none are known. */
  private modelLevels(): Readonly<Record<string, readonly ThinkingLevel[]>> | undefined {
    const live = this.deps.modelLevels?.() ?? {}
    const merged = { ...this.learnedLevels, ...live }
    return Object.keys(merged).length > 0 ? merged : undefined
  }

  /**
   * Ensure catalog thinking levels are loaded before validating a `.thinking`
   * write, even before the window's background model refresh finishes (or on a
   * server without `Routes`).
   */
  private async ensureModelLevels(path: string): Promise<void> {
    if (this.modelLevels() !== undefined) return
    const config = this.wire.opts.config
    const harness =
      path === 'orchestrator.thinking' ? config.orchestrator.harness : resolveRoute(config).harness
    const account =
      path === 'orchestrator.thinking'
        ? orchestratorAccount(config)
        : accountFor(config, null, harness)
    const ask =
      this.wire.opts.models ??
      ((id: string, on?: string | null) => this.wire.opts.client.harnessModels(id, on))
    let offered: Awaited<ReturnType<typeof ask>>
    try {
      offered = await ask(harness, account)
    } catch (err) {
      this.said(`Could not read ${harness}’s model catalog to check thinking levels: ${why(err)}`)
      return
    }
    for (const model of offered.models) {
      if (model.thinkingLevels) this.learnedLevels[model.id] = model.thinkingLevels
    }
  }

  /**
   * The one path a setting is written by: write it, read the config back, use
   * what loaded, and say what it means for it to have applied.
   *
   * Throws rather than reporting, so every caller says it in its own terms —
   * the page puts it on the field, and a tool hands it to whoever asked. A
   * config that would not load is put back exactly as it was first.
   *
   * `by` is who asked, as the record says it: `window`, `orchestrator`, or a
   * paired device as `byOf` words one (`device <id>`) — never `you` for a
   * change from away.
   */
  async write(path: string, value: string, by = 'window', said = ''): Promise<string> {
    if (ACTED.test(path)) return this.acted(path, value, by, said)
    value = ownByName(this.wire.opts.config, path, value)
    if (path.endsWith('.thinking') && value.trim() !== '') {
      await this.ensureModelLevels(path)
    }
    const had = this.wire.opts.config
    const shared = groupWrites(this.wire.opts.config, path, value)
    if (shared !== null) return this.regroup(path, value, shared, by, said)
    const groups = this.reachable()
    const rows = groups.flatMap((group) => group.settings)
    const setting = rows.find((one) => one.path === path)
    // A key is never in the journal, so what a credential was and is is said
    // as whether there is one. `settingReach` already keeps the orchestrator
    // out of every path one can live at; this is about the page, which can
    // write one, and about the line the page's write leaves behind.
    const held = (text: string) => (this.secret(path) ? heldSays(text) : text)
    // What choosing this harness clears — read before the write, because
    // after it there is nothing left to read. Only where it actually changes
    // hands: choosing the harness you are already on is not a new choice, and
    // may not quietly take your model away.
    // A harness has no row any more (nobody is shown it), so what it is now is
    // read out of the config rather than off a row that is not there.
    const was = setting?.value ?? harnessNow(this.wire.opts.config, path) ?? ''
    const clearable = was === value ? [] : clearedByHarness(path)
    const clearing = clearable
      .flatMap((also) => rows.filter((one) => one.path === also))
      .filter((one) => one.value !== '')
      .map((one) => one.title.toLowerCase())
    // A route's model of another provider than the one kept beside it takes
    // that provider away on the same press, because handed both pi starts new
    // agents on a model nobody has (`providerBeside`). Read before the write,
    // for the same reason. The orchestrator gets here only on their words
    // naming the provider too (`askedSetting`, `providerNamed`).
    const beside = providerBeside(this.wire.opts.config, path, value)
    // A public name is trusted on its own (`surfaceOf`), so it is written
    // alone, and changing or clearing it takes back every copy of one Tade
    // wrote into the trusted hostnames before — never a name somebody put
    // there, which is what the journal can tell apart (`copiedHosts`).
    const taking =
      path === PUBLIC && named(value) !== named(setting?.value ?? '')
        ? await takenBack(this.wire.opts.config.surfaces.web.trusted_hosts, () =>
            this.wire.opts.client.events({ types: ['config_changed'] }),
          )
        : null
    let before: string | null = null
    try {
      before = readFileSync(this.path, 'utf8')
      if (setting?.type.kind === 'key') {
        const check = checkKey(value, setting.type.printable === true)
        if (!check.ok) throw new Error(check.reason)
      }
      if (path === 'orchestrator.model' || (path.endsWith('.model') && COMPANYS_MODEL.test(path))) {
        // Chosen as provider/id; stored as the two keys the orchestrator reads.
        const chosen = modelChosen(value)
        writeSetting(this.path, path.replace(/model$/, 'provider'), chosen.provider)
        writeSetting(this.path, path, chosen.model)
      } else {
        const typed = setting ? parseSetting(setting, value) : value
        if (value !== '' && typed === undefined)
          throw new Error(setting ? refusedSays(setting, value) : `${path} needs a usable value.`)
        writeSetting(this.path, path, typed)
        // Choosing a harness resets what was chosen for the one before it: a
        // model belongs to the harness it was chosen in, and unset is the
        // harness deciding, which is where this sat before anybody chose.
        for (const also of clearable) writeSetting(this.path, also, undefined)
        if (beside !== null) writeSetting(this.path, beside.path, undefined)
        if (taking !== null && 'now' in taking) writeSetting(this.path, TRUSTED, taking.now)
      }
      const loaded = await loadConfig(this.path)
      if (!loaded.ok) {
        if (before !== null) writeFileSync(this.path, before)
        throw new Error(loaded.issues[0]?.message ?? 'the config would not load with that')
      }
      const left = leftOnOwn(had, loaded.config) ?? orchestratorsRefused(had, loaded.config)
      if (left) {
        if (before !== null) writeFileSync(this.path, before)
        throw new Error(left)
      }
      this.use(loaded.config)
      // An extension's own setting means nothing until the extension has it:
      // Settings can change one (which Sentry the Sentry extension reads), so
      // the host is handed the config here as it is from the Extensions panel.
      if (path.startsWith('extensions.')) {
        await this.wire.opts.extensions?.reconfigure(loaded.config.extensions)
        this.deps.setupChanged()
      }
      // `clearable` is already the answer to "did a harness change hands": what
      // choosing one clears is nothing for anything else, and nothing for the
      // harness it already was.
      const trouble = await this.followed(
        path,
        loaded.config,
        clearable.length > 0,
        by === 'orchestrator',
      )
      // A model is chosen per harness, so choosing a harness puts the model
      // back to whatever that harness decides — said, because a choice that
      // disappears without a word reads as a bug.
      const reset =
        clearing.length > 0
          ? ` The ${clearing.join(' and ')} ${clearing.length === 1 ? 'is' : 'are'} cleared: ${value || 'the harness'} decides.`
          : beside !== null
            ? ` Its provider, ${beside.provider}, is cleared: the model names its own.`
            : ''
      // Who it now runs as, read back rather than said as typed: what was
      // written may be `default`, and its own sign-in has a name where somebody
      // gave it one.
      const runsAs =
        orchestratorAccount(loaded.config) ??
        ownSignInName(loaded.config, loaded.config.orchestrator.harness) ??
        'its own sign-in'
      const told =
        setting?.live === false
          ? `Saved. ${setting.title} applies when Tade next starts.${reset}`
          : trouble
            ? `Saved. It applies when the orchestrator next starts: ${trouble}`
            : path === OWN_ACCOUNT
              ? `Saved. The orchestrator starts again as ${runsAs}${by === 'orchestrator' ? ' once this turn is over' : ' now'}, its conversation with it.`
              : path === OWN_MODEL
                ? `Saved. The orchestrator starts again on it once any turn it is on is over, its conversation with it.${reset}`
                : `Saved. It applies now.${reset}${this.aboutKey(path, value)}${takingSays(taking)}`
      // Written down once it is true, with what it was: the config is one file
      // rewritten in place and nothing else remembers, so this line is what
      // makes a change somebody was not at the keyboard for undoable rather
      // than simply different. A refused or failed write changed nothing and
      // has nothing to undo, so nothing is written for one.
      //
      // Not awaited, the way everything the window journals is not: the page
      // closes when the person presses Done, and a journal write between the
      // press and the page going is a page that hangs about for as long as
      // the disk takes.
      const changed = [
        { path, was: held(setting?.value ?? ''), now: held(value) },
        ...(beside === null ? [] : [{ path: beside.path, was: beside.provider, now: '' }]),
        ...(taking === null || !('now' in taking)
          ? []
          : [{ path: TRUSTED, was: taking.was.join(' '), now: taking.now.join(' ') }]),
      ]
      for (const one of changed) void this.recorded({ ...one, by, ...(said ? { said } : {}) })
      return told
    } catch (err) {
      // Put back as it was, and said as a throw: the page shows it on the
      // field, and a tool hands it to whoever asked for the change.
      throw err instanceof Error ? err : new Error(why(err))
    }
  }

  /**
   * A change to which projects share what (`groupWrites`): every key it writes in one go,
   * put back as they were where the config would not load, and a line in the journal each.
   * Says which values are others now, and never clears a project's own answers unasked.
   */
  private async regroup(
    path: string,
    value: string,
    writes: readonly GroupWrite[],
    by: string,
    said: string,
  ): Promise<string> {
    if (writes.length === 0) return 'Nothing to change: it is so already.'
    const changed = effectsSaid(this.wire.opts.config, path, value, this.wire.opts.client.boxes)
    const held = heldIn(this.path)
    const before = readFileOrNull(this.path)
    for (const one of writes) writeSetting(this.path, one.path, one.value)
    const loaded = await loadConfig(this.path)
    if (!loaded.ok) {
      if (before !== null) writeFileSync(this.path, before)
      throw new Error(loaded.issues[0]?.message ?? 'the config would not load with that')
    }
    const left = leftOnOwn(this.wire.opts.config, loaded.config)
    if (left) {
      if (before !== null) writeFileSync(this.path, before)
      throw new Error(left)
    }
    this.use(loaded.config)
    this.deps.loadAccounts()
    for (const one of writes) {
      const change = changeOf(held, one.path, one.value, by)
      if (change !== null) void this.recorded({ ...change, ...(said ? { said } : {}) })
    }
    const same = projectsMoved(writes).flatMap((project) => {
      const twice = sameAsGroup(loaded.config, project).length
      return twice === 0
        ? []
        : [
            ` ${project} says ${twice} of them itself exactly as the group does, and they stay: Projects › ${project} › Said twice clears them.`,
          ]
    })
    const what =
      changed.length === 0 ? ' No value changes.' : ` What changed: ${changed.join('; ')}.`
    return `Saved. It applies now.${what}${same.join('')}`
  }

  /**
   * A setting's value on the clipboard, said in the panel rather than in the
   * strip under it: the page is over the window, so a notice down there is a
   * notice nobody watching this field can see.
   *
   * A key copies like anything else now. It is in a file you can open, so a
   * rule against copying it out of the window protected nothing and made
   * moving one to a second machine a retype.
   */
  private async copied(panel: SettingsPanel, path: string): Promise<void> {
    const setting = this.rows()
      .flatMap((group) => group.settings)
      .find((one) => one.path === path)
    if (!setting) return
    const value = panel.editing?.path === path ? panel.editing.text : setting.value
    if (value === '') return
    const done = await this.deps.copy(value)
    this.wire.put({
      ...this.wire.state,
      panel: { ...panel, saved: done ? 'Copied.' : null, error: done ? null : 'Could not copy.' },
    })
    this.wire.draw()
  }

  /**
   * Whether this setting is a credential — one an extension declared and
   * Settings offers a field for, or the notification signing key, which is
   * generated rather than pasted and has its row on the Away page. Asked the
   * way the away view asks (`isCredential`), so a phone and the orchestrator
   * are never told two different things about one key: `tade_settings` read
   * that key out whole, and the journal kept it, until this asked the same.
   */
  private secret(path: string): boolean {
    return this.rows().some((group) =>
      group.settings.some((one) => one.path === path && isCredential(group, one)),
    )
  }

  /**
   * What to say about a credential that has just been written: which variable
   * beats it, if one does. A key that is saved and not used is the worst of
   * both, and it is the one thing about a key that cannot be seen on the page.
   */
  private aboutKey(path: string, value: string): string {
    if (!path.startsWith('extensions.') || value.trim() === '') return ''
    const [, extension, ...rest] = path.split('.')
    if (!extension || rest.length === 0) return ''
    const beaten = (() => {
      try {
        return this.wire.opts.extensions?.secretBeatenBy(extension, rest.join('.')) ?? null
      } catch {
        // Not a declared credential after all: nothing to say about it.
        return null
      }
    })()
    return beaten ? ` ${beaten} is set, though, and that is what is used.` : ''
  }
}

/** A file as it is, to put back; null where there is none yet. */
function readFileOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/** The public name's row, and the trusted hostnames Tade once copied a name written in it into. */
const PUBLIC = 'surfaces.web.public'
const TRUSTED = 'surfaces.web.trusted_hosts'

type Taking = { was: string[]; now: string[]; taken: string[] } | { cannot: string } | null

/**
 * The trusted hostnames as they were and as they are without Tade's own copies
 * of a public name in them, out of the whole journal — or null where there are
 * none, or why the journal could not be read, in which case nothing is taken.
 */
async function takenBack(
  trusted: readonly string[],
  read: () => Promise<readonly ChangedLine[]>,
): Promise<Taking> {
  let lines: readonly ChangedLine[]
  try {
    lines = await read()
  } catch (err) {
    return { cannot: why(err) }
  }
  const { trusted_hosts: now, taken } = withoutCopies(trusted, copiedHosts(lines))
  return taken.length === 0 ? null : { was: [...trusted], now, taken }
}

/** What a public name's write says about the trusted hostnames, after "Saved.". */
function takingSays(taking: Taking): string {
  if (taking === null) return ''
  return 'cannot' in taking ? copiesUnreadSays(taking.cannot) : tookBackSays(taking.taken)
}

/**
 * A line about what the extensions are or offer — an extension's switch or
 * setting, a server's switch or its block written again (`tade mcp add`) —
 * taken as the Extensions page's own switch takes one (`Settings.taken`).
 */
const SWITCH = /^(?:extensions|mcp)(?:\.|$)/

/** Which account a harness's new agents run as: the machine's, a project's, or a task size's. */
const ACCOUNT_ROW =
  /^(?:(?:workers|(?:projects|groups)\.[^.]+)\.accounts\.[^.]+|projects\.[^.]+\.group|workers\.sizes\.(?:small|medium|large)\.account)$/

/** Which account the orchestrator runs as: a row of its own, and a button on the Accounts page. */
const OWN_ACCOUNT = 'orchestrator.account'
const OWN_MODEL = 'orchestrator.model'
/** The model a company's own orchestrator thinks on: it is started again on another. */
const COMPANYS_MODEL = /^groups\.([^.]+)\.orchestrator\.(?:model|thinking)$/
/** How long a setting's detail waits for the journal before it says it could not read it. */
const HISTORY_MS = 2_000

/** A name as two writes of it compare: case, spaces and a final dot aside. */
function named(name: string): string {
  return name.trim().toLowerCase().replace(/\.$/, '')
}

/**
 * What a `config_changed` line says a key was set to.
 *
 * A credential is **never** the value: a key is not in the journal, not in
 * what telemetry sends and not in a launch line (`KEYS_AND_AGENTS`), and the
 * one key with no field on the page is the generated notification one. What
 * goes in instead is whether there is one (`heldSays`), which is how every
 * writer of the config says a key — never how long it is.
 */
function said(key: string, value: boolean | string | undefined): string {
  if (CREDENTIAL.test(key)) return heldSays(value)
  return value === undefined ? '' : String(value)
}

/** A harness path's value now, read out of the config: null for any other path. */
function harnessNow(config: Config, path: string): string | null {
  if (path === 'orchestrator.harness') return config.orchestrator.harness
  const route = /^workers\.routes\.([^.]+)\.harness$/.exec(path)
  return route?.[1] ? (config.workers.routes[route[1]]?.harness ?? null) : null
}
