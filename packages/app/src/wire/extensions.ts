import { extensionEnabled, extensionsRoot, loadConfig } from '@tade/core'
import {
  type SetupFieldView as HostSetupField,
  type ListRow,
  type ListSection,
  type LoadedExtension,
  mapFrom,
  mapRows,
  settingFrom,
} from '@tade/extensions-core'
import type { Frame } from '../frame.ts'
import type { Linker } from '../links.ts'
import { type AppState, ORCHESTRATOR_TAB, openSchedule, withTranscript } from '../model.ts'
import type { PanelContext } from '../panels/context.ts'
import {
  type ExtensionSetupPanel,
  type ExtensionViewPanel,
  extensionSetupPanel,
  extensionViewPanel,
} from '../panels/extensions/setup.ts'
import {
  type ExtensionsPanel,
  type ExtensionView,
  extensionRow,
  extensionsPanel,
  type McpServerOffer,
  type McpServerShown,
  serverOffer,
  serverView,
  type WrittenToolView,
} from '../panels/extensions/state.ts'
import { extensionsScrollable } from '../panels/extensions/view.ts'
import { type RemoveServerPanel, removeServerPanel } from '../panels/small/state.ts'
import type { Skin } from '../skin.ts'
import { sinceOf } from '../spend.ts'
import { fromThinker, problem, ran, said, tadeDid } from '../transcript.ts'
import { type WindowWrite, writeApplied, writeRecorded } from './config-written.ts'
import {
  type Actions,
  configPathOf,
  notify,
  type Subject,
  type Submits,
  tilde,
  type Wiring,
  why,
} from './context.ts'
import { Kept, unlessSame } from './kept.ts'
import { listsShown, Rows } from './rows.ts'
import type { Schedules } from './schedules.ts'
import type { ToolsShown } from './web-plain-tools.ts'
import { extensionWhole, serverWhole, type Whole, writtenWhole } from './web-plain-whole.ts'

// Extensions, the servers brokered as extensions, and the page that says what
// each is for.
//
// Being in the folder is not being on: one nobody turned on is listed and
// never imported, so a row for it says its name and nothing else — the page
// says that rather than inventing the rest. What an extension is for is the
// extension's own to say, and it is shown unedited.
//
// An MCP server is a source of tools like any other, so it is a row here
// rather than a page of its own, and what its row says is only what is true:
// an off server is not connected now, whatever it was, so it has no tools, no
// version and no "last asked".
//
// A server's words are material, never instruction. What comes back from one
// is handed over as a description, because a model must read it to choose,
// and it never becomes a prompt, a task, a note or the reason anybody is
// given.

/** How often extensions are asked what they keep in the status bar. */
const STATUS_MS = 5_000

/** What this subject needs from the rest of the window. */
export interface ExtensionsDeps {
  /** How big the terminal is: the page is laid out exactly as it is drawn. */
  size(): { columns: number; rows: number }
  /** What the window looks like, for laying the page out the way it is drawn. */
  skin: Skin
  /**
   * The config was written by this subject's own hand: read it back and taken
   * everywhere it is held, the extensions with it (`Heart.takeConfig`).
   */
  takeConfig(): Promise<void>
  /** A custom off server's exact removal preview, read when it is offered. */
  serverRemoval?(name: string): Promise<{ rev: string; what: string } | null>
  /** Remove a custom off server and its kept credentials, rechecking `was`. */
  removeServer?(name: string, was: string, by: string): Promise<string>
  /** A moment, said the way this window says moments. */
  dateOf(at: number): string
  /** Scrolled back, what you are reading stays where it is while new lines arrive. */
  anchored(next: AppState): AppState
  /** Where a row on the page leads. */
  openPlace(target: { path: string }): Promise<void>
  openLink(url: string): Promise<void>
  reveal(path: string, folder: boolean): Promise<void>
  /** Installing something an extension needs, in a terminal you can watch. */
  watchCommand(kind: 'install', line: string): Promise<void>
  /** The same, and how it ended, read off what the terminal printed (`Machine.runWatched`). */
  runWatched(
    name: string,
    line: string,
  ): Promise<{ ended: 'ok' | 'failed' | 'closed' | 'waited' | 'none'; lines: string[] }>
  /**
   * The watches, which are schedules: which way a press turns one, what it
   * takes and what is watching are theirs to say — this page
   * only says which button was pressed.
   */
  watches: Pick<Schedules, 'toggleWatch' | 'watching'>
  /** A line as a voice would say it, for an answer that had no said form of its own. */
  spoken(text: string): string
  /** Tell the orchestrator, with the next thing somebody says. */
  news?(said: string): void
}

/** An extension's page as the window is holding it: what it said, and what it declared. */
interface ExtensionPageShown {
  name: string
  title: string
  markdown: string
  tabs: readonly { id: string; title: string }[]
  windowed: boolean
  at: number
}

export class Extensions implements Subject {
  private readonly wire: Wiring
  private readonly deps: ExtensionsDeps
  /** Text the extensions know how to open, asked once: working it out reads files. */
  private linkers: readonly Linker[] = []
  /** What each field of the setup panel offers, once looked up. */
  private setupChoices: Record<string, readonly string[]> = {}
  /** What each extension can be given, asked once on the way in rather than per frame. */
  private readonly setupViews = new Map<
    string,
    { configurable: boolean; fields: HostSetupField[] }
  >()
  /** The MCP servers Tade has been told about, as last read out of the config. */
  private servers: readonly McpServerShown[] = []
  /** What the harness loads by itself, once asked. */
  private harnessPieces: { name: string; where: string }[] = []
  /** What the extensions keep in the status bar, as they last answered. */
  private statuses: NonNullable<Frame['statuses']> = []
  /** The sections extensions keep in the sidebar, as they last answered, and as the side has them. */
  private sections: ListSection[] = []
  private readonly listed = new Kept<NonNullable<Frame['lists']>>()
  /** The extension page being read: what it said, what it declared, and when. */
  private extensionShown: ExtensionPageShown | null = null
  /**
   * The tab each extension's page was last on, by extension.
   *
   * The window's own, like which pane is in front: coming back to a page comes
   * back to where you were on it, and closing Tade forgets it, because a tab
   * remembered across a restart is a tab an extension may have renamed.
   */
  private extensionTabs: Record<string, string> = {}
  /** They are being asked what they keep in the strip, and when they last were. */
  private asking = false
  private statusedAt = Number.NEGATIVE_INFINITY
  /** Extension actions you have run, for giving each its own line. */
  private ranCount = 0
  /** A row of one of their lists, clicked: the window it opens in. */
  private readonly rows: Rows

  constructor(wire: Wiring, deps: ExtensionsDeps) {
    this.wire = wire
    this.deps = deps
    this.rows = new Rows(wire, {
      sections: () => this.lists(),
      openLink: (url) => deps.openLink(url),
      ask: (row) => this.askAboutRow(row),
    })
  }

  /**
   * What extensions keep in the window: the status bar, the side, and the text
   * they open. The side's rows are made again only when the extensions answer
   * again, which is a new list every few seconds rather than every frame.
   */
  facts(): Partial<Frame> {
    return {
      linkers: this.knownLinks(),
      statuses: this.strip(),
      lists: this.listed.of([this.sections], () => listsShown(this.sections)),
      extensionsNeedYou: (this.wire.opts.extensions?.list() ?? []).filter(
        (one) => one.state === 'needs setup' || one.state === 'broken',
      ).length,
    }
  }

  /** The Extensions page, an extension's own setup, or the page one wrote about itself. */
  panel(): Frame['panel'] {
    const panel = this.wire.state.panel
    if (panel?.kind === 'extension-setup') return { setup: this.setupFacts(panel) }
    if (panel?.kind === 'extension-view') {
      const shown = this.shown()
      return {
        extensionView:
          shown?.name === panel.extension
            ? {
                title: shown.title,
                markdown: shown.markdown,
                tabs: shown.tabs,
                windowed: shown.windowed,
              }
            : null,
      }
    }
    if (panel?.kind === 'row-summary') return this.rows.panel()
    if (panel?.kind !== 'extensions') return {}
    return {
      written: this.writtenViews(),
      extensions: this.extensionViews(),
      harnessExtensions: this.harnessLoads(),
      servers: this.serverOffers(),
      extensionsRoot: tilde(
        extensionsRoot(this.wire.opts.home, this.wire.opts.config.orchestrator.extensions),
      ),
    }
  }

  inputs() {
    const panel = this.wire.state.panel
    const room = this.extensionRoom()
    return {
      extensions: this.extensionViews(),
      written: panel?.kind === 'extensions' ? this.writtenViews() : [],
      harnessExtensions: this.harnessLoads(),
      servers: this.serverOffers(),
      scrollable: room.body,
      listRoom: room.listRoom,
      setupFields: panel?.kind === 'extension-setup' ? (this.setupFacts(panel)?.fields ?? []) : [],
      ...(panel?.kind === 'extension-view'
        ? {
            // What the page declared about itself, so `tab` and ← → do nothing
            // at all on a page that offers neither rather than something
            // invisible.
            viewTabs: this.extensionShown?.tabs ?? [],
            viewWindowed: this.extensionShown?.windowed === true,
          }
        : {}),
    }
  }

  actions(): Actions {
    return {
      extensions: async () => {
        await this.reread()
        // It opens on the one that wants somebody — something to set up,
        // something broken — and on the first of them when nothing does.
        const views = this.extensionViews()
        const wants = views.find((one) => one.state === 'needs setup' || one.state === 'broken')
        this.wire.put({
          ...this.wire.state,
          panel: extensionsPanel(wants?.name ?? views[0]?.name ?? null),
        })
        this.wire.draw()
      },
      'extension-view:': async (name) => {
        // The tab it was last on for this extension, so coming back to a page
        // comes back to where you were on it — the same courtesy the projects
        // list gets. Kept only while the window is open: it is one of the
        // window's own, like which pane is in front.
        const panel = extensionViewPanel(name, this.extensionTabs[name] ?? '')
        this.wire.put({ ...this.wire.state, panel })
        this.wire.draw()
        await this.refreshExtensionView(name, panel)
      },
      'extension:': async (rest) => {
        const [name, id] = rest.split(':')
        await this.runExtension(name ?? '', id ?? '')
      },
      'list-row:': async (rest) => {
        const [section, id] = rest.split('\u0000')
        await this.rows.open(section ?? '', id ?? '')
      },
    }
  }

  submits(): Submits {
    return {
      extensions: (panel, choice) => this.fromExtensions(panel, choice ?? ''),
      'extension-setup': (panel) => this.saveSetup(panel),
      'remove-server': (panel) => this.removeServerSubmitted(panel),
      'row-summary': (panel, choice) => this.rows.from(panel, choice ?? ''),
    }
  }

  /** The text extensions know how to open, for the frame that draws it. */
  knownLinks(): readonly Linker[] {
    return this.linkers
  }

  /** What they keep in the status bar, and what they keep in the sidebar. */
  strip(): NonNullable<Frame['statuses']> {
    return this.statuses
  }

  lists(): readonly ListSection[] {
    return this.sections
  }

  /** What each harness loads by itself, which Tade lists but does not run. */
  harnessLoads(): { name: string; where: string }[] {
    return this.harnessPieces
  }

  /** The extension page being read, or nothing when none is. */
  shown(): ExtensionPageShown | null {
    return this.extensionShown
  }

  /** The id the next extension call runs under: each action gets its own line. */
  callId(): string {
    return `you-${++this.ranCount}`
  }

  /** Read the linkers once, as the window opens. */
  readLinkers(): void {
    this.linkers = this.wire.opts.extensions?.linkers() ?? []
  }

  /** The Extensions page is opening: read what is on it again, from the top. */
  async reread(): Promise<void> {
    // Whether each is ready, asked again: a program installed since the window
    // opened — by hand, or by its install button — is a setup no longer missing.
    await this.wire.opts.extensions?.askReady()
    this.harnessPieces = (await this.wire.opts.harnessExtensions?.().catch(() => [])) ?? []
    this.readServers()
    // What each one can be given is asked once, on the way in, rather than on
    // every frame it is drawn.
    this.setupViews.clear()
  }

  /** What each extension can be given, forgotten so it is asked again. */
  forgetSetup(): void {
    this.setupViews.clear()
  }

  /**
   * The tools Tade wrote for itself, as the panel shows them: the files it
   * found, and whether each is turned on, which is a setting like any other.
   */
  writtenViews(): WrittenToolView[] {
    return (this.wire.opts.written?.() ?? []).map((tool) => ({
      ...tool,
      on: extensionEnabled(this.wire.opts.config.extensions[tool.name], 'yours'),
    }))
  }

  private setupView(name: string): { configurable: boolean; fields: HostSetupField[] } {
    const had = this.setupViews.get(name)
    if (had) return had
    const setup = this.wire.opts.extensions?.setupOf(name) ?? null
    const view = { configurable: setup !== null, fields: setup?.fields ?? [] }
    this.setupViews.set(name, view)
    return view
  }

  /**
   * Every off server, decided or not, together in the MCP servers group. A
   * frame cannot await a preview, so the window offers Remove from the door
   * and provenance and reads the exact deletion on the press. Away attaches
   * that preview in `shownAway()`, where `serverOffer()` reads it instead.
   */
  serverOffers(): McpServerOffer[] {
    return this.servers
      .filter((server) => !server.on)
      .map((server) => ({
        ...serverOffer(server),
        removable: this.deps.serverRemoval !== undefined && server.from !== 'catalogue',
      }))
  }

  /** The enabled ones nothing connected, including broken ones, as rows of their own. */
  private serverViews(loaded: readonly string[]): ExtensionView[] {
    return this.servers
      .filter((server) => server.on && !loaded.includes(`mcp-${server.name}`))
      .map(serverView)
  }

  /** The server of this name: `sentry`, never the `mcp-sentry` a row is called. */
  serverNamed(name: string): McpServerShown | null {
    return this.servers.find((server) => server.name === name) ?? null
  }

  /**
   * The server a row on this page *is*, or null when the row is not one.
   *
   * A loaded row says what it is in the word the host reads: `source: 'mcp'` is
   * the extension the broker made of a server. One not loaded is the stand-in
   * drawn for a server that could not be made into one, found by the name a
   * server's row is given — never by a shape read off a name. Tade's Sentry
   * extension and the catalogue's Sentry server share a name and nothing else.
   */
  private serverRow(name: string, loaded: LoadedExtension | undefined): McpServerShown | null {
    if (loaded && loaded.source !== 'mcp') return null
    return this.servers.find((server) => `mcp-${server.name}` === name) ?? null
  }

  readServers(): void {
    this.servers = this.wire.opts.mcpServers?.(this.wire.opts.config) ?? []
  }

  /**
   * Turn a server on or off — which is a setting, and the person's: here, or
   * the orchestrator on their own words naming it (`settingReach`).
   *
   * Taking a capability away may be immediate and giving one may not: turning
   * one off drops it from what is offered at once, and turning one on
   * connects the next time Tade starts, because a client dialling into a
   * half-configured server inside a running window is the evening lost.
   */
  private async turnServer(name: string, on: boolean, by = 'window'): Promise<string> {
    writeRecorded(this.wire, `mcp.servers.${name}.enabled`, on, by)
    await this.reloadExtensions()
    const server = this.serverNamed(name)
    const needs = on && server?.problem ? `, and needs setting up: ${server.problem}` : ''
    return on
      ? `${name} is on — it connects the next time Tade starts, and its tools are offered to every agent and the orchestrator${needs}`
      : `${name} is off — its session ends and its tools stop being offered`
  }

  /** What a page away from here draws of them (`web-plain-tools.ts`). */
  async shownAway(): Promise<ToolsShown> {
    await this.reread()
    return {
      extensions: this.wire.opts.extensions?.list() ?? [],
      servers: await Promise.all(
        this.servers.map(async (server) => {
          if (server.on || server.from === 'catalogue' || this.deps.serverRemoval === undefined)
            return server
          const removal = await this.deps.serverRemoval(server.name)
          return removal === null ? server : { ...server, removal }
        }),
      ),
      written: this.writtenViews(),
    }
  }

  /** One custom server removed from a page, its exact preview rechecked at the act. */
  async removeAway(name: string, was: string, by: string): Promise<string> {
    if (this.deps.removeServer === undefined) {
      throw new Error('this Tade has no door for removing a tool server')
    }
    const said = await this.deps.removeServer(name, was, by)
    await this.reread()
    return said
  }

  /** One turned off from a page. Turning one on grants it, which is done here. */
  async turnOffAway(kind: 'extension' | 'server', name: string, by: string): Promise<string> {
    if (kind === 'server') return this.turnServer(name, false, by)
    writeRecorded(this.wire, `extensions.${name}.enabled`, false, by)
    await this.reloadExtensions()
    return `${name} is off.`
  }

  /** All of one, as it would run if it were turned on: read off the disk now. */
  async wholeAway(kind: 'extension' | 'server', name: string): Promise<Whole | null> {
    if (kind === 'extension') {
      const found = this.wire.opts.extensions?.whole(name) ?? null
      if (found !== null) return extensionWhole(found)
      const written = this.writtenViews().find((one) => one.name === name)
      return written === undefined ? null : writtenWhole(written)
    }
    const read = await loadConfig(configPathOf(this.wire.opts))
    if (!read.ok) return null
    const found = this.wire.opts.mcpWhole?.(read.config).find((one) => one.name === name)
    return found === undefined ? null : serverWhole(found)
  }

  /** One turned on from a page that showed all of it. Nothing is awaited before the write. */
  async turnOnAway(kind: 'extension' | 'server', name: string, by: string): Promise<string> {
    if (kind === 'server') return this.turnServer(name, true, by)
    writeRecorded(this.wire, `extensions.${name}.enabled`, true, by)
    await this.reloadExtensions()
    return `${name} is on.`
  }

  /**
   * A server's browser sign-in begun from a page, as Connect on its row here
   * begins it. The sign-in waits for its callback for minutes, so a page is
   * answered as soon as it is begun, never held for it: what came of it is
   * said in the window, and the row reads connected once it is kept.
   */
  connectAway(name: string): string {
    const connect = this.wire.opts.connectServer
    if (!connect)
      throw new Error(`${name} signs in through a browser, and this window has no door for it`)
    void connect(name)
      .then(() => this.reloadExtensions())
      .catch((err: unknown) =>
        this.wire.note(
          new Error(`${name} did not sign in: ${err instanceof Error ? err.message : String(err)}`),
        ),
      )
    return `${name}’s sign-in opened in a browser on this machine: finish it there`
  }

  /** The extensions, as the panel shows them. */
  extensionViews(): ExtensionView[] {
    const offers = this.wire.opts.extensions?.watches() ?? []
    const project = this.wire.state.project
    const watches = this.deps.watches
    const servers = this.servers
    const loaded = this.wire.opts.extensions?.list() ?? []
    return [
      ...loaded.map((one) => {
        const setup = this.setupView(one.name)
        return extensionRow(one, {
          configurable: setup.configurable,
          options: setup.fields.map((field) => ({
            key: field.key,
            label: field.label,
            value: field.value,
            have: field.have,
            secret: field.kind === 'secret',
          })),
          watches: offers
            .filter((offer) => offer.extension === one.name)
            .map((offer) => {
              const watching = project ? watches.watching(offer.id, project) : null
              return {
                id: offer.id.slice(one.name.length + 1),
                title: offer.title,
                means: offer.means,
                every: offer.every,
                project,
                on: watching?.id ?? null,
                paused: watching?.paused === true,
              }
            }),
          server: servers.find((each) => `mcp-${each.name}` === one.name),
        })
      }),
      ...this.serverViews(loaded.map((one) => one.name)),
    ]
  }

  /** Something pressed in the Extensions panel. */
  async fromExtensions(panel: ExtensionsPanel, choice: string): Promise<void> {
    const [verb, ...rest] = choice.split(':')
    const name = rest[0] ?? ''
    const host = this.wire.opts.extensions
    const stay = (said: string | null) => {
      this.wire.put({ ...this.wire.state, panel: { ...panel, busy: false, said } })
      this.wire.draw()
    }
    try {
      switch (verb) {
        case 'action':
          this.wire.put({ ...this.wire.state, panel: null })
          await this.runExtension(name, rest[1] ?? '')
          return
        case 'setup':
          this.openSetup(name)
          return
        case 'folder': {
          const folder = host?.list().find((one) => one.name === name)?.path
          if (folder) await this.deps.reveal(folder, true)
          return stay(null)
        }
        // One button, both ways: what it says is what pressing it does. Off
        // pauses rather than removes, so a watch turned back on keeps what it
        // has already found — the schedules' rule, decided there.
        case 'watch': {
          const project = this.wire.state.project
          if (!project) return stay('Open a project to watch it')
          return stay(await this.deps.watches.toggleWatch(`${name}.${rest[1] ?? ''}`, project))
        }
        case 'watching':
          this.wire.put(openSchedule({ ...this.wire.state, panel: null }, name))
          this.wire.draw()
          return
        case 'remove-server': {
          const server = this.serverNamed(name)
          if (!server || server.on || server.from === 'catalogue') {
            return stay('Only a custom server that is off can be removed')
          }
          if (this.deps.serverRemoval === undefined) {
            return stay('this Tade has no door for removing a tool server')
          }
          const removal = await this.deps.serverRemoval(name)
          if (removal === null) return stay('Only a custom server that is off can be removed')
          this.wire.put({
            ...this.wire.state,
            panel: removeServerPanel(name, server.title, removal.rev, removal.what, panel),
          })
          this.wire.draw()
          return
        }
        // Every off server, decided or not, turned on from the MCP servers group.
        case 'server':
          return stay(await this.turnServer(name, true))
        // The line that installs a server's program, run where you can watch
        // it: Tade never installs anything itself.
        case 'install': {
          const line = this.serverNamed(name)?.install
          if (!line) return stay(null)
          this.wire.put({ ...this.wire.state, panel: null })
          await this.deps.watchCommand('install', line)
          return
        }
        // What an extension is missing, installed by the one command it
        // declares, typed in a terminal in front of you; then how it ended,
        // and whether it is ready now, asked of it again.
        case 'fix':
          this.wire.put({ ...this.wire.state, panel: null })
          await this.installFor(name)
          return
        // The door of a server whose only sign-in is a browser flow: the
        // browser is opened at the authorization address, and the callback
        // finishes the sign-in while this waits. The config it wrote is taken
        // again before the page is drawn, so the row says what is now true.
        case 'connect': {
          const connect = this.wire.opts.connectServer
          if (!connect) {
            return stay(`${name} signs in through a browser, and this window has no door for it`)
          }
          this.wire.put({ ...this.wire.state, panel: { ...panel, busy: true, said: null } })
          this.wire.draw()
          await connect(name)
          await this.reloadExtensions()
          return stay(`${name} is connected`)
        }
        case 'toggle': {
          // Which switch this is, is the row's own to say and never its
          // name's. For a server it is the server's own: `extensions.mcp-<it>`
          // is not a second question, because a server's extension is only
          // ever handed over when the server is already on.
          const was = host?.list().find((one) => one.name === name)
          const server = this.serverRow(name, was)
          if (server) return stay(await this.turnServer(server.name, !server.on))
          const tool = was ? null : this.writtenViews().find((one) => one.name === name)
          if (!was && !tool) return stay(null)
          const on = was ? was.state === 'off' : tool?.on !== true
          // Written down either way: one of Tade's own is on unless it says
          // otherwise, and one of yours is off until it says so.
          writeRecorded(this.wire, `extensions.${name}.enabled`, on)
          await this.reloadExtensions()
          if (tool) {
            // Nothing is loaded mid-session, so say when it takes effect.
            return stay(
              on
                ? `${name} is on — it loads the next time Tade starts`
                : `${name} is off — it stops loading the next time Tade starts`,
            )
          }
          const now = host?.list().find((one) => one.name === name)
          const later =
            now?.state === 'off' && now.problem?.startsWith('turned on') ? ` — ${now.problem}` : ''
          return stay(
            on
              ? `${was?.title ?? name} is on${later}${now?.state === 'needs setup' ? `, and needs setting up: ${now.problem}` : ''}`
              : `${was?.title ?? name} is off`,
          )
        }
        case 'read': {
          const tool = this.writtenViews().find((one) => one.name === name)
          if (!tool) return stay(null)
          this.wire.put({ ...this.wire.state, panel: null })
          await this.deps.openPlace({ path: tool.path })
          return
        }
        default:
          return stay(null)
      }
    } catch (err) {
      stay(why(err))
    }
  }

  /** Carry out the removal exactly as the confirmation showed it, or say what moved. */
  private async removeServerSubmitted(panel: RemoveServerPanel): Promise<void> {
    try {
      if (this.deps.removeServer === undefined) {
        throw new Error('this Tade has no door for removing a tool server')
      }
      const said = await this.deps.removeServer(panel.server, panel.rev, 'window')
      this.readServers()
      this.wire.put({ ...this.wire.state, panel: panel.back ?? null })
      notify(this.wire, said)
    } catch (error) {
      this.wire.put({
        ...this.wire.state,
        panel: { ...panel, busy: false, error: why(error) },
      })
    }
    this.wire.draw()
  }

  /**
   * Run an extension's install command where somebody can watch it, and say
   * what came of it: how the command ended, and what the extension says about
   * itself once asked again, in the conversation and the strip and told to
   * the orchestrator — never by putting the page back over the terminal it ran
   * in, minutes later. Its page reads the state it is in now when next opened.
   */
  async installFor(name: string): Promise<string | null> {
    const host = this.wire.opts.extensions
    const install = host?.list().find((one) => one.name === name)?.install
    if (!host || !install) return null
    const title = host.list().find((one) => one.name === name)?.title ?? name
    const went = await this.deps.runWatched(`install ${name}`, install.command)
    await host.askReady(name)
    this.askAgain()
    const now = host.list().find((one) => one.name === name)
    const after =
      now?.state === 'ready'
        ? `${title} is ready.`
        : now?.problem
          ? `${title} still needs setting up: ${now.problem}`
          : ''
    const how =
      went.ended === 'ok'
        ? `${install.title} finished.`
        : went.ended === 'failed'
          ? `${install.title} failed${went.lines.length > 0 ? `: ${went.lines.join(' · ')}` : ''}. The whole of what it printed is in the install ${name} terminal.`
          : went.ended === 'closed'
            ? `${install.title} stopped: its terminal was closed before it finished.`
            : went.ended === 'waited'
              ? `${install.title} is still running in the install ${name} terminal.`
              : null
    if (how === null) return null
    const said = `${how} ${after}`.trim()
    const good = went.ended === 'ok' && now?.state === 'ready'
    const transcript = this.wire.state.transcript
    this.wire.put(
      withTranscript(
        this.wire.state,
        good
          ? tadeDid(transcript, said, this.wire.now())
          : problem(transcript, said, this.wire.now()),
      ),
    )
    notify(this.wire, said)
    this.deps.news?.(said)
    this.wire.draw()
    return said
  }

  /**
   * Read the config again and let the extensions take it. The orchestrator is
   * started again when what it can call changed, so a turned-on extension is
   * one it can use now, not after a restart. Taking it is the heart's, so a
   * terminal's switch is taken with no screen too; what this page shows of it
   * is this page's (`askAgain`).
   */
  async reloadExtensions(): Promise<void> {
    if (!this.wire.opts.extensions) return
    await this.deps.takeConfig()
    this.askAgain()
  }

  /**
   * What each one can be given, and where its key is, asked again: the config
   * was taken again, which is the one thing that changes it. The servers with
   * them, since turning one on is a setting in the same file.
   */
  askAgain(): void {
    const host = this.wire.opts.extensions
    if (!host) return
    this.setupViews.clear()
    this.readServers()
    this.linkers = host.linkers()
  }

  /**
   * What extensions keep in the status bar and the side, asked every few seconds and never
   * waited on — the tick goes on drawing while they answer — and drawn only where the answer
   * moved. An open view is asked again with them so it stays current.
   */
  askExtensions(): void {
    const host = this.wire.opts.extensions
    const tade = this.wire.opts.extensionWorkbench
    if (!host || !tade || this.asking || this.wire.now() - this.statusedAt < STATUS_MS) return
    this.asking = true
    this.statusedAt = this.wire.now()
    const panel = this.wire.state.panel
    void host
      .statuses(tade)
      .then(async (found) => {
        const was = JSON.stringify([this.statuses, this.sections])
        this.statuses = found.map((one) => ({
          extension: one.extension,
          text: one.item.text,
          tone: one.item.tone ?? 'quiet',
          viewable: one.viewable,
        }))
        if (panel?.kind === 'extension-view')
          await this.refreshExtensionView(panel.extension, panel)
        // The side's sections, on the same beat: the host answers each from its own cache and asks
        // nobody oftener than that section says, so this costs a function call most times.
        this.sections = unlessSame(this.sections, await host.lists(tade).catch(() => this.sections))
        if (JSON.stringify([this.statuses, this.sections]) !== was) this.wire.draw()
      })
      .catch(() => {})
      .finally(() => {
        this.asking = false
      })
  }

  /**
   * Ask an extension for its view again, for the tab and window its panel is on,
   * and show it if that panel is still open.
   *
   * `sinceOf` decides what a day is, here as on the Spend panel: there is one
   * idea of a day in the window and an extension is handed the moment rather
   * than the word, so nothing downstream can invent a second one.
   */
  async refreshExtensionView(name: string, at?: ExtensionViewPanel): Promise<void> {
    const host = this.wire.opts.extensions
    const tade = this.wire.opts.extensionWorkbench
    if (!host || !tade) return
    const window = at?.window ?? 'today'
    const asked = {
      tab: at?.tab ?? '',
      window,
      since: sinceOf(window, this.wire.now(), this.wire.openedAt),
    }
    try {
      const view = await host.view(name, tade, asked)
      this.extensionShown = { name, ...view, at: this.wire.now() }
      // Which tab it settled on, so coming back to this page comes back here.
      // The host's answer and not the panel's ask: a tab an extension no longer
      // offers is answered as its first, and remembering the ask would put the
      // page back on a tab that does not exist every time.
      if (asked.tab) this.extensionTabs = { ...this.extensionTabs, [name]: asked.tab }
    } catch (err) {
      this.extensionShown = {
        name,
        title: name,
        markdown: why(err),
        tabs: [],
        windowed: false,
        at: this.wire.now(),
      }
    }
    if (this.wire.state.panel?.kind === 'extension-view') this.wire.draw()
  }

  /** Set an extension up, or change its settings, in a panel; false where it has none. */
  openSetup(name: string): boolean {
    const setup = this.wire.opts.extensions?.setupOf(name)
    if (!setup) return false
    this.setupChoices = {}
    // A map is filled in a row per name, read out of what the config holds.
    const maps = Object.fromEntries(
      setup.fields
        .filter((field) => field.kind === 'map')
        .map((field) => [field.key, mapRows(field.value)]),
    )
    this.wire.put({ ...this.wire.state, panel: extensionSetupPanel(name, setup.fields, maps) })
    this.wire.draw()
    // What a field offers — the organizations a token can see — is looked up
    // once the panel is open, rather than making it wait.
    for (const field of setup.fields.filter((one) => one.offers)) {
      void this.wire.opts.extensions?.choices(name, field.key).then((choices) => {
        this.setupChoices = { ...this.setupChoices, [field.key]: choices }
        this.wire.draw()
      })
    }
    return true
  }

  /** The setup panel's facts: the extension as it stands, and what its fields offer. */
  setupFacts(panel: ExtensionSetupPanel): NonNullable<PanelContext['setup']> | null {
    const host = this.wire.opts.extensions
    const setup = host?.setupOf(panel.extension)
    const loaded = host?.list().find((one) => one.name === panel.extension)
    if (!setup || !loaded) return null
    return {
      title: loaded.title,
      state: loaded.state,
      problem: loaded.problem,
      guide: setup.guide,
      links: setup.links,
      fields: setup.fields.map((field) => ({
        key: field.key,
        label: field.label,
        help: field.help,
        placeholder: field.placeholder,
        kind: field.kind,
        // A map of projects offers the open ones, a row each to add: which
        // projects are open is the window's to say, never the extension's.
        choices:
          field.kind === 'map' && field.keys === 'projects'
            ? Object.keys(this.wire.opts.config.projects)
            : (this.setupChoices[field.key] ?? []),
        ...(field.several ? { several: true } : {}),
        ...(field.have ? { have: field.have } : {}),
      })),
    }
  }

  /** Save what was typed into the setup panel, and say whether it works now. */
  async saveSetup(panel: ExtensionSetupPanel): Promise<void> {
    const host = this.wire.opts.extensions
    const setup = host?.setupOf(panel.extension)
    if (!host || !setup) return
    try {
      const kept: string[] = []
      const writes = setup.fields.map((field): WindowWrite => {
        const typed = panel.values[field.key] ?? ''
        // A key is written like every other field. The one thing that cannot
        // be read off the page is that a variable in the shell still beats it,
        // so that is what is said: a key kept and not used is the worst of both.
        if (field.kind === 'secret' && typed.trim() !== '') {
          const beaten = host.secretBeatenBy(panel.extension, field.key)
          if (beaten) kept.push(`${field.label} is saved, but ${beaten} is set and wins`)
        }
        // A map is its rows, and a row that cannot be read refuses the whole
        // save with the reason on the page (`mapFrom`): nothing is written.
        const value = (
          field.kind === 'map'
            ? mapFrom(panel.maps[field.key] ?? [], field)
            : settingFrom(typed, field.kind)
        ) as WindowWrite['value']
        const secret = field.kind === 'secret'
        return { key: `extensions.${panel.extension}.${field.key}`, value, secret }
      })
      // Put back where the extensions would not take it; written down once they do.
      await writeApplied(this.wire, writes, () => this.reloadExtensions())
      const now = host.list().find((one) => one.name === panel.extension)
      const said = [
        now?.state === 'ready' ? `Saved. ${now.title} is ready.` : kept.length > 0 ? 'Saved.' : '',
        ...kept,
      ]
        .filter((line) => line !== '')
        .join(' ')
      this.wire.put({
        ...this.wire.state,
        panel: {
          ...panel,
          busy: false,
          error: now?.state === 'ready' ? null : (now?.problem ?? null),
          said: said === '' ? null : said,
        },
      })
    } catch (err) {
      this.wire.put({ ...this.wire.state, panel: { ...panel, busy: false, error: why(err) } })
    }
    this.wire.draw()
  }

  /**
   * Show extension tools running in the conversation: yours from start to
   * answer, and how the orchestrator's are getting on while they run. An
   * agent's are shown in its own pane, by its harness.
   */
  watchExtensions(): void {
    this.wire.opts.extensions?.onRun((run) => {
      const at = this.wire.now()
      let transcript = this.wire.state.transcript
      // An agent running its project's checks is a run somebody may be
      // watching on its ACTIONS tab: look often while it goes, the same as
      // for the button here.
      if (run.tool === 'checks_run' && run.caller.kind === 'agent' && run.state !== 'ok') {
        this.wire.live?.hurryUp(run.caller.task)
      }
      if (run.caller.kind === 'agent') return
      if (run.caller.kind === 'you') {
        if (run.state === 'running') transcript = ran(transcript, run, at)
        if (run.state === 'ok' || run.state === 'failed') {
          transcript = fromThinker(
            transcript,
            {
              type: 'tool_done',
              id: run.id,
              ok: run.state === 'ok',
              text: run.state === 'ok' ? '' : run.text,
            },
            at,
          )
          if (run.state === 'ok') transcript = said(transcript, run.text, at)
        }
      }
      if (run.state === 'progress') {
        transcript = fromThinker(transcript, { type: 'progress', id: run.id, text: run.text }, at)
      }
      this.wire.put(this.deps.anchored(withTranscript(this.wire.state, transcript)))
      this.wire.draw()
    })
  }

  /** Run one of an extension's actions for the project you are in, in front of you. */
  async runExtension(name: string, id: string): Promise<void> {
    const host = this.wire.opts.extensions
    const found = host?.actions().find((one) => one.extension.name === name && one.action.id === id)
    if (!host || !found) {
      this.wire.note(`no extension action ${name}:${id}`)
      this.wire.draw()
      return
    }
    const { action } = found
    const project = this.wire.state.project
    if (action.project && !project) {
      this.wire.note('open a project first: this works on one')
      this.wire.draw()
      return
    }
    this.wire.put({
      ...this.wire.state,
      bottom: ORCHESTRATOR_TAB,
      bottomMode: this.wire.state.bottomMode === 'min' ? 'open' : this.wire.state.bottomMode,
    })
    this.wire.draw()
    await host
      .call(
        action.tool,
        { ...(action.input ?? {}), ...(action.project && project ? { project } : {}) },
        {
          caller: { kind: 'you' },
          id: `you-${++this.ranCount}`,
          tade: this.wire.opts.extensionWorkbench ?? null,
        },
      )
      // Shown by the run itself: a failure's reason is already on its line.
      .catch(() => {})
  }

  /**
   * What a row an extension keeps opens, put to the conversation: the tool the
   * row names is run as any of its buttons is, and the answer lands where
   * everything else an extension says does.
   *
   * The extensions subject's rather than the rows subject's because the host
   * call and the line each run is given are this one's: `ranCount` is what
   * keeps two runs off one line.
   */
  async askAboutRow(row: ListRow): Promise<void> {
    const host = this.wire.opts.extensions
    if (!host || !row.opens) return
    this.wire.put({
      ...this.wire.state,
      panel: null,
      bottom: ORCHESTRATOR_TAB,
      bottomMode: this.wire.state.bottomMode === 'min' ? 'open' : this.wire.state.bottomMode,
    })
    this.wire.draw()
    await host
      .call(row.opens.tool, row.opens.input ?? {}, {
        caller: { kind: 'you' },
        id: `you-${++this.ranCount}`,
        tade: this.wire.opts.extensionWorkbench ?? null,
      })
      .catch(() => {})
  }

  /**
   * Something said that an extension listens for, run as its button would be;
   * the answer lands in the transcript, and its first sentence is the reply.
   */
  async heardByExtension(said: string): Promise<string | null> {
    const host = this.wire.opts.extensions
    const found = host?.heard(said)
    if (!host || !found) return null
    const project = this.wire.state.project
    if (found.action.project && !project) return 'Open a project first: that works on one.'
    try {
      const answer = await host.call(
        found.action.tool,
        { ...(found.action.input ?? {}), ...(found.action.project && project ? { project } : {}) },
        {
          caller: { kind: 'you' },
          id: `you-${++this.ranCount}`,
          tade: this.wire.opts.extensionWorkbench ?? null,
        },
      )
      return answer.said ?? this.deps.spoken(answer.text)
    } catch (err) {
      return why(err)
    }
  }
  /**
   * How much further each side of the Extensions panel could be scrolled, and
   * how many rows its list shows, laid out exactly as it is drawn. The panel
   * is what holds the scroll, so what its keys, its bars and the wheel may do
   * to it has to be measured against the same layout.
   */
  extensionRoom(): { body: number; list: number; listRoom: number } {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'extensions') return { body: 0, list: 0, listRoom: 1 }
    return extensionsScrollable(
      panel,
      {
        skin: this.deps.skin,
        extensions: this.extensionViews(),
        written: this.writtenViews(),
        harnessExtensions: this.harnessPieces,
        servers: this.serverOffers(),
        project: this.wire.state.project,
        date: (at: number) => this.deps.dateOf(at),
      },
      this.deps.size().columns,
      this.deps.size().rows,
    )
  }
}
