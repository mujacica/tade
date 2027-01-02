import { existsSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  appsKept,
  connectionGiven,
  type DeclaredReach,
  type DeclaredReaches,
  extensionEnabled,
  findSecret,
  type Holds,
  type LinkedProjects,
  mayKnowOf,
  OutsideDoor,
  runProgram,
  type SignedInAs,
  secretPath,
  senderOfTask,
} from '@tade/core'
import { ADVISE_TIMEOUT_MS, type Advice, type AdviseRequest } from './advise.ts'
import type { DescribeRequest, Section } from './describe.ts'
import { askFindings, askReadings } from './findings.ts'
import { type FolderFile, firstComment, folderFiles, folderMark, yourFolders } from './folders.ts'
import type { Hold, HoldRequest } from './hold.ts'
import type { WatchOffer } from './offer.ts'
import type {
  Audience,
  BriefItem,
  Caller,
  CautionAnswer,
  CautionRequest,
  ExecResult,
  ExtensionAction,
  ExtensionContext,
  ExtensionIcon,
  ExtensionInstall,
  ExtensionSetting,
  ExtensionTool,
  ExtensionWorkbench,
  JsonSchema,
  JudgeFinding,
  Link,
  Linker,
  ListRow,
  MeantRequest,
  ProjectRef,
  RowSummary,
  RunsAs,
  StatusItem,
  TadeExtension,
  ToolAnswer,
  ToolContext,
  ViewAt,
  ViewTab,
  WroteChange,
} from './port.ts'
import { inputProblem } from './schema.ts'
import { agentProject, namesAnother, ownProject, settledIn, windowIn } from './scope.ts'
import {
  type DeclaredSetting,
  declaredSettings,
  unknownSettings,
  variablesFor,
  written,
} from './settings.ts'
import { everyMs, intakeProblem, shapeProblem } from './shape.ts'
import type { ExtensionWatch, Recheck, ReplyReceipt } from './watch.ts'
import {
  askLook,
  askRecheck,
  askReply,
  inTime,
  type Looked,
  type Watching,
  watchingWith,
} from './watching.ts'

// Holding the extensions a window runs with, and running them.
//
// Built-in ones ship with Tade. Yours are the folders in the extensions
// directory, each with an `extension.ts`, and they follow the rails every
// self-written thing does: sitting there is being listed, not being loaded —
// one nobody has turned on is never even imported — turning one on takes
// effect when Tade next starts and never mid-session, and `--safe` starts
// with none of them. A broken one is listed as broken with the reason; it
// never stops the others, or Tade, from starting.

export type ExtensionState = 'ready' | 'needs setup' | 'off' | 'broken'

export interface LoadedExtension {
  name: string
  title: string
  description: string
  /** What it does in a few plain words, where it says (`TadeExtension.summary`). */
  summary?: string
  icon?: ExtensionIcon
  /**
   * How it is used, as it says itself: empty for one that is off or broken,
   * which is never imported and so has nothing to say beyond its name.
   */
  workflow: readonly string[]
  /**
   * Where it came from: Tade's own, a folder of yours, or an MCP server
   * somebody turned on. `mcp` is not a third kind of extension — it is one
   * produced from a server declaration, and the difference that matters is
   * that it was only ever handed over because it is already on, so there is
   * no second switch under `extensions.<name>` to ask about.
   */
  source: 'built-in' | 'yours' | 'mcp'
  /** Its folder, where it has one. */
  path: string | null
  state: ExtensionState
  /** What is wrong, or what to do before it can work. */
  problem: string | null
  tools: { name: string; description: string; for: readonly Audience[] }[]
  actions: readonly ExtensionAction[]
  /**
   * The command that installs what it is missing, while it needs setting up
   * and says one (`TadeExtension.install`); null otherwise.
   */
  install?: ExtensionInstall | null
  /** Keys under `extensions.<name>` it does not read: a typo, most likely. */
  unknownSettings: string[]
}

/** One extension in full: what is read before it is turned on from a device. */
export interface ExtensionWhole {
  loaded: LoadedExtension
  /** Whether it has been imported, without which nobody knows what it brings. */
  imported: boolean
  /**
   * For one of yours, every file of its folder — null where not all of it can
   * be shown, or where it is not the code that was imported any more.
   */
  files: readonly FolderFile[] | null
  watches: readonly string[]
  /** Sections it keeps in the window. */
  lists: readonly string[]
  /** What it adds to each harness an agent runs in. */
  harness: readonly string[]
}

/** One field of an extension's setup, as a surface draws it. */
export interface SetupFieldView {
  key: string
  label: string
  help: string
  placeholder: string
  kind: 'text' | 'list' | 'map' | 'flag' | 'secret'
  offers: boolean
  /** For a map: what its names are, where the extension said (`SetupField.keys`). */
  keys?: 'projects'
  /** For a map: whether one name may have several values. */
  several?: boolean
  /** What is in it now. Always empty for a secret: a credential is never drawn back. */
  value: string
  /** For a secret: where the one it has now is (`$SENTRY_AUTH_TOKEN`), or empty. */
  have: string
}

/** A credential an extension asks for, and where it is now. */
export interface DeclaredSecret {
  /** The setting it is, in the config: `extensions.jev.key`. */
  path: string
  extension: string
  /** The extension's title, for saying whose key it is. */
  title: string
  key: string
  /** What to call the field: `API key`. */
  label: string
  means: string
  /** The environment variables it is read from first, in order. */
  variables: readonly string[]
  /** What is written in the config, as it is written. A key is drawn as itself. */
  value: string
  /** Where the one that is used comes from, or null when there is none. */
  from: string | null
  placeholder: string
}

/** A tool as a harness is told about it: enough to register it, nothing to run it. */
export interface ToolSpec {
  name: string
  label: string
  /** What a person calls it, where its extension says (`ExtensionTool.title`). */
  title?: string
  /** The MCP server it is brokered from, where it is one (`ExtensionTool.server`). */
  server?: string
  /** An extension of the person's own declares it: its words are theirs. */
  theirs?: boolean
  description: string
  parameters: Record<string, unknown>
}

/** A tool being run, as the window shows it. */
export interface ExtensionRun {
  /** The harness's own call id when there is one, so progress lands on the right line. */
  id: string
  tool: string
  extension: string
  caller: Caller
  /** What it was called with, for saying which thing it worked on. */
  input: Record<string, unknown>
  state: 'running' | 'progress' | 'ok' | 'failed'
  text: string
}

export interface HostOptions {
  builtin?: readonly TadeExtension[]
  /**
   * Extensions produced from MCP servers somebody turned on, one per server.
   * Loaded last, after Tade's own and after yours, so a server can never take
   * a name either of them wanted — it loses it and is listed as broken with
   * why. What is in them is `tools` and nothing else, which the broker's own
   * conformance suite asserts.
   */
  brokered?: readonly TadeExtension[]
  /** The extensions directory: yours are the folders in it. */
  root?: string | null
  /** Start with none of yours. */
  safe?: boolean
  config: {
    extensions: Readonly<Record<string, Readonly<Record<string, unknown>>>>
    projects: Readonly<
      Record<
        string,
        {
          root: string
          test_command?: string | undefined
          no_attribution?: 'on' | 'off' | undefined
        } & LinkedProjects['projects'][string]
      >
    >
    /** The machine's answer, for a project that has not said; off where nobody says. */
    agents?: { no_attribution: boolean }
  }
  home: string
  routing?: ReturnType<NonNullable<ExtensionContext['routing']>>
  env?: Readonly<Record<string, string | undefined>>
  fetch?: typeof fetch
  exec?: ExtensionContext['exec']
  /** Who a Claude account is signed in as, for a link that names somebody (`OutsideDoor`). */
  signedIn?: (env: Readonly<Record<string, string | undefined>>) => Promise<SignedInAs>
  now?: () => number
  /** How long a tool may run before it is given up on. */
  timeoutMs?: number
  /** How long an extension has to say whether it is ready. `READY_MS_LIMIT` unless given. */
  readyMs?: number
}

interface Entry {
  extension: TadeExtension
  loaded: LoadedExtension
  ctx: ExtensionContext
  /**
   * Whether its module was imported this time round. One of yours that is off
   * was not, so nothing about it can change until Tade starts again.
   */
  imported: boolean
  /** One of yours, as its folder was when it was imported (`folderMark`). */
  mark: string | null
}

/**
 * The input keys a watch requires, out of the schema it declares. A JSON
 * schema's `required` and nothing cleverer: anything else would be this file
 * deciding what a watch meant, and a watch says what it requires.
 */
function required(input: JsonSchema | undefined): readonly string[] {
  const named = input?.required
  return Array.isArray(named) ? named.map(String).filter(Boolean) : []
}

/** Why an extension cannot be used now, or null when it is ready. */
function notReady(entry: Entry): string | null {
  const { state, title, problem } = entry.loaded
  if (state === 'ready') return null
  // "Turned off", "not turned on", "left out by --safe": what it says is why,
  // and each of those is a different thing to do about it.
  if (state === 'off') return `${title} is ${problem ?? 'turned off'}`
  const because = problem ? `: ${problem}` : ''
  return state === 'needs setup'
    ? `${title} needs setting up${because}`
    : `${title} is broken${because}`
}

/** One asker's own stop, which also stops when whoever asked has stopped waiting. */
function stopAt(signal: AbortSignal | undefined): AbortController {
  const controller = new AbortController()
  if (signal?.aborted) controller.abort()
  else signal?.addEventListener('abort', () => controller.abort(), { once: true })
  return controller
}

/** A section an extension keeps in the sidebar, as the window draws it. */
export interface ListSection {
  /** `<extension>.<id>`: what the window names the section by. */
  id: string
  extension: string
  title: string
  filters: readonly { id: string; title: string }[]
  /** Which filter these rows are for. */
  filter: string
  rows: readonly ListRow[]
  /** Why the rows are stale or absent, when something is wrong. Never a throw. */
  problem: string | null
  /** When these rows last answered well; null before the first good answer. */
  goodAt: number | null
  /**
   * Whether its list can say what one of its rows is in full, so a click knows
   * before it asks. The list's own declaration — `summary` being there — and
   * never anything sniffed from a row.
   */
  summarises: boolean
  /** When it was last asked, which is what its polling interval is measured from. */
  at: number
}

/** A failed ask keeps the last good answer for the same list and filter, if there was one. */
function failedList(
  base: Omit<ListSection, 'rows' | 'problem' | 'goodAt'>,
  known: ListSection | undefined,
  problem: string,
): ListSection {
  if (known === undefined || known.goodAt === null) {
    return { ...base, rows: [], problem, goodAt: null }
  }
  return { ...base, rows: known.rows, problem, goodAt: known.goodAt }
}

/** A list is asked for on its own clock; a slow one is left with what it had. */
const LIST_TIMEOUT_MS = 10_000

/**
 * A row asked about in full: somebody has just clicked it and is watching a
 * panel, so it is shorter than a poll's deadline rather than longer — a window
 * that says "looking…" for ten seconds is a window nobody clicks twice.
 */
const SUMMARY_TIMEOUT_MS = 8_000

/** Ten minutes: a dependency update is slow, and a hung one must still end. */
const TOOL_TIMEOUT_MS = 10 * 60_000
/** A watch's look is meant to be cheap: a minute is already a slow one. */
const WATCH_TIMEOUT_MS = 60_000
const BRIEF_TIMEOUT_MS = 10_000
/**
 * An agent is held at a tool call while this is asked, so it is the shortest
 * deadline there is: past it, the call is answered the way it would have been
 * answered with nobody reading it at all.
 */
const CAUTION_TIMEOUT_MS = 4_000
/**
 * Somebody is waiting on the act a hold is asked about — a review about to
 * open, an agent about to start — and a judge answers in a second or two.
 * Past this, the act goes ahead and the hold that did not answer is said.
 */
const HOLD_TIMEOUT_MS = 20_000
/**
 * A section of a review's description may be drawn: a project set up at two
 * commits and shot at each. Nobody waits on it — the review is open — so this
 * only ends one that hangs.
 */
const DESCRIBE_TIMEOUT_MS = 60 * 60_000
/**
 * Somebody is looking at the box while this is asked, and what they typed is
 * still being matched the way it always was: past this, they have their
 * answer already and a later one would move the list under their hands.
 */
const MEANT_TIMEOUT_MS = 2_500
/**
 * `ready()` is declared never to dial, so this is generous — and it is here
 * because an extension is somebody else's code and this is awaited from the
 * Settings page, where a key has just been saved. A window that stops
 * answering is worse than an extension that is called not ready.
 */
const READY_MS_LIMIT = 5_000

export class ExtensionHost {
  private readonly entries: Entry[]
  private readonly opts: HostOptions
  private readonly listeners = new Set<(run: ExtensionRun) => void>()
  /** The last answer from each sidebar section and filter, so drawing costs nothing. */
  private readonly listed = new Map<string, ListSection>()
  /** Brokered ones whose server was turned off since the window opened, and what each is now. */
  private readonly serversOff = new Map<string, string>()
  private counter = 0
  /** Asked before anything leaves for a model, by every extension here. */
  private readonly door: OutsideDoor
  private freely: (task: string) => Promise<boolean> = async () => true

  private constructor(entries: Entry[], opts: HostOptions) {
    this.entries = entries
    this.opts = opts
    this.door = new OutsideDoor({
      home: opts.home,
      ...(opts.signedIn ? { signedIn: opts.signedIn } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    })
  }

  /** Nothing loaded: what a surface uses when there are no extensions to run. */
  static empty(home = ''): ExtensionHost {
    return new ExtensionHost([], { config: { extensions: {}, projects: {} }, home })
  }

  static async load(opts: HostOptions): Promise<ExtensionHost> {
    const found: {
      extension: TadeExtension | null
      source: 'built-in' | 'yours' | 'mcp'
      path: string | null
      /** It would not load, and this is why. */
      error: string | null
      /** It was not loaded at all, and this is why. Nothing is wrong with it. */
      off: string | null
      /** What it says it is, read from its file rather than run. */
      about: string
      name: string
      /** One of yours as its folder was, read before it was imported. */
      mark?: string | null
    }[] = (opts.builtin ?? []).map((extension) => ({
      extension,
      source: 'built-in' as const,
      path: extension.root ?? null,
      error: null,
      off: null,
      about: '',
      name: extension.name,
    }))
    for (const folder of yourFolders(opts.root)) {
      const name = folder.split('/').at(-1) ?? folder
      // Not imported until somebody has turned it on: importing a module runs
      // whatever is at the top of it, so "listed and off" has to mean the file
      // was read and not executed. Never asked and turned down are different
      // answers, and the one to do something about is the first.
      const said = opts.config.extensions[name]?.enabled
      const off = opts.safe
        ? 'left out by --safe'
        : extensionEnabled(opts.config.extensions[name], 'yours')
          ? null
          : said === false
            ? 'turned off'
            : 'not turned on'
      if (off) {
        found.push({
          extension: null,
          source: 'yours',
          path: folder,
          error: null,
          off,
          about: firstComment(join(folder, 'extension.ts')),
          name,
        })
        continue
      }
      const mark = folderMark(folderFiles(folder))
      try {
        const module = (await import(pathToFileURL(join(folder, 'extension.ts')).href)) as {
          default?: unknown
        }
        const made =
          typeof module.default === 'function'
            ? (module.default as () => unknown)()
            : module.default
        const extension = (await made) as TadeExtension
        found.push({
          extension: { ...extension, root: extension.root ?? folder },
          source: 'yours',
          path: folder,
          error: null,
          off: null,
          about: '',
          name,
          mark,
        })
      } catch (err) {
        found.push({
          extension: null,
          source: 'yours',
          path: folder,
          error: why(err),
          off: null,
          about: firstComment(join(folder, 'extension.ts')),
          name,
        })
      }
    }

    // Last, on purpose: Tade's own and yours-in-code have already taken the
    // names they wanted, so a server that asks for one of them loses it.
    for (const extension of opts.brokered ?? []) {
      found.push({
        extension,
        source: 'mcp' as const,
        path: null,
        error: null,
        off: null,
        about: '',
        name: extension.name,
      })
    }

    const host = new ExtensionHost([], opts)
    const taken = new Set<string>()
    for (const one of found) {
      const extension = one.extension
      const settings = opts.config.extensions[extension?.name ?? one.name] ?? {}
      const base: LoadedExtension = {
        name: extension?.name ?? one.name,
        title: extension?.title ?? one.name,
        description: extension?.description ?? one.about,
        ...(extension?.summary === undefined ? {} : { summary: extension.summary }),
        ...(extension?.icon === undefined ? {} : { icon: extension.icon }),
        workflow: extension?.workflow ?? [],
        source: one.source,
        path: one.path,
        state: 'ready',
        problem: null,
        tools: (extension?.tools ?? []).map((tool) => ({
          name: tool.name,
          description: tool.description,
          for: tool.for,
        })),
        actions: extension?.actions ?? [],
        install: null,
        unknownSettings: extension ? unknownSettings(extension, settings) : [],
      }
      if (!extension) {
        host.entries.push({
          extension: { name: one.name, title: one.name, description: one.about },
          loaded: {
            ...base,
            state: one.off ? 'off' : 'broken',
            problem: one.off ?? one.error,
          },
          ctx: host.context(one.name, settings),
          imported: false,
          mark: null,
        })
        continue
      }
      const shape = shapeProblem(extension)
      const clash = taken.has(extension.name)
        ? `another extension is already called ${extension.name}`
        : null
      // One name for one extension: the folder is what somebody turns on and
      // what its settings are under, so an extension that calls itself
      // something else would be set up in one place and switched in another.
      const named =
        one.source === 'yours' && extension.name !== one.name
          ? `its folder is called ${one.name} but it calls itself ${extension.name}: they have to match, because the folder is the name you turn on`
          : null
      taken.add(extension.name)
      const ctx = host.context(extension.name, settings, extension.settings ?? [])
      const entry: Entry = { extension, loaded: base, ctx, imported: true, mark: one.mark ?? null }
      if (shape || clash || named)
        entry.loaded = { ...base, state: 'broken', problem: shape ?? clash ?? named }
      else await host.evaluate(entry, settings)
      host.entries.push(entry)
    }
    return host
  }

  /** Whether an extension is on and ready, with the settings it has now. */
  private async evaluate(entry: Entry, settings: Readonly<Record<string, unknown>>): Promise<void> {
    const { extension } = entry
    entry.ctx = this.context(extension.name, settings, extension.settings ?? [])
    const base = {
      ...entry.loaded,
      unknownSettings: unknownSettings(extension, settings),
      state: 'ready' as ExtensionState,
      problem: null,
      install: null,
    }
    // A brokered one was only ever handed over because a person turned its server on: one switch,
    // and it is `mcp.servers.<name>.enabled`, which is `useServers`'s to read. Asking a second
    // question under `extensions.mcp-<server>` would be a place to put something that turns nothing
    // on.
    const off =
      entry.loaded.source === 'mcp'
        ? this.serversOff.get(extension.name)
        : extensionEnabled(settings, entry.loaded.source, extension.offByDefault === true)
          ? undefined
          : settings.enabled === false || extension.offByDefault !== true
            ? 'turned off'
            : 'not turned on'
    if (off) {
      entry.loaded = { ...base, state: 'off', problem: off }
      return
    }
    // With a deadline, like everything else Tade waits on. `ready()` is declared not to dial, but
    // an extension is somebody else's code and this is awaited from the Settings page: one that
    // never answers would leave a key that was saved looking like a key that was not.
    const needs = await inTime(
      Promise.resolve().then(() => extension.ready?.(entry.ctx) ?? null),
      this.opts.readyMs ?? READY_MS_LIMIT,
      `${extension.name} did not say whether it is ready, so it is treated as not`,
      stopAt(undefined),
    ).catch((err: unknown) => why(err))
    entry.loaded = needs
      ? {
          ...base,
          state: 'needs setup',
          problem: needs,
          install: safely(() => extension.install?.(entry.ctx) ?? null, null),
        }
      : base
  }

  /**
   * Ask whether it is ready again, with the settings it already has: what
   * `ready()` reads is files on this machine, and a program installed since —
   * by its install button or by hand — is a setup that is no longer missing.
   * Only what was ready or needed setting up moves: off, broken and not
   * imported are each a start away. Asked before a look, after an install and
   * when the page or the orchestrator reads it, never on a clock.
   */
  async askReady(name?: string): Promise<void> {
    for (const entry of this.entries) {
      if (name !== undefined && entry.extension.name !== name) continue
      if (!entry.imported) continue
      if (entry.loaded.state !== 'ready' && entry.loaded.state !== 'needs setup') continue
      await this.evaluate(entry, entry.ctx.settings)
    }
  }

  /**
   * Take new settings — turned on or off, set up — and say again which
   * extensions work. What is broken stays broken, what `--safe` left out stays
   * out, and one of yours that was off when the window opened was never
   * imported, so turning it on says when it will run rather than running it:
   * all three need Tade started again, which is the point of them.
   */
  async reconfigure(
    extensions: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  ): Promise<void> {
    // Kept for what every extension reads across them — the apps kept — so an
    // app connected while the window is open is read with on the next look.
    this.opts.config = { ...this.opts.config, extensions }
    for (const entry of this.entries) {
      if (entry.loaded.state === 'broken') continue
      const settings = extensions[entry.extension.name] ?? {}
      if (!entry.imported) {
        if (this.opts.safe) continue
        entry.loaded = {
          ...entry.loaded,
          state: 'off',
          problem: extensionEnabled(settings, 'yours')
            ? 'turned on — it loads next time Tade starts'
            : 'not turned on',
        }
        continue
      }
      await this.evaluate(entry, settings)
    }
  }

  /**
   * Take the projects as the config now has them, from whoever holds it.
   *
   * Nothing is evaluated again: which projects there are changes what an
   * extension may be asked *about*, never whether it works, so opening one
   * costs an assignment and no `ready()` call.
   */
  useProjects(
    projects: HostOptions['config']['projects'],
    agents: HostOptions['config']['agents'] = this.opts.config.agents,
  ): void {
    this.opts.config = { ...this.opts.config, projects, ...(agents ? { agents } : {}) }
  }

  /**
   * Take from whoever holds the tasks whether what is written to one may be
   * about any project (`freelyTold`). Until somebody says, it may.
   */
  useWork(freely: (task: string) => Promise<boolean>): void {
    this.freely = freely
  }

  /** `ExtensionContext.holds`. Throws where it cannot be told, so nothing is sent on a guess. */
  private async holds(task: string): Promise<Holds> {
    const { projects } = senderOfTask(task)
    // Nothing reads the answer while no project has links.
    if (!this.door.inUse()) return { projects }
    return { projects, every: await this.freely(task) }
  }

  useRouting(config: NonNullable<HostOptions['routing']>): void {
    const { workers, projects, groups, orchestrator, accounts } = config
    this.opts.routing = {
      workers,
      projects,
      groups,
      orchestrator,
      ...(accounts ? { accounts } : {}),
    }
  }

  /**
   * Take the MCP servers' switches as the config now has them, from whoever
   * holds it. Turning one off is at once: its tools stop being offered, and a
   * call is refused at the gate whatever a harness was handed at launch.
   * Turning it on again waits for the next start, as turning any server on
   * does — the broker made its extensions once, as the window opened.
   */
  useServers(
    servers: Readonly<Record<string, { enabled?: boolean | undefined } | undefined>>,
  ): void {
    for (const entry of this.entries) {
      const name = entry.extension.name
      if (entry.loaded.source !== 'mcp' || entry.loaded.state === 'broken') continue
      const on = servers[name.slice('mcp-'.length)]?.enabled === true
      if (on && !this.serversOff.has(name)) continue
      const problem = on ? 'turned on — it connects the next time Tade starts' : 'turned off'
      this.serversOff.set(name, problem)
      entry.loaded = { ...entry.loaded, state: 'off', problem }
    }
  }

  /** How to set an extension up in the window, when it says. */
  setupOf(name: string): {
    guide: readonly string[]
    fields: SetupFieldView[]
    links: readonly Link[]
  } | null {
    const entry = this.entries.find((one) => one.extension.name === name)
    if (!entry?.extension.setup) return null
    const setup = safely(() => entry.extension.setup?.(entry.ctx) ?? null, null)
    if (!setup) return null
    return {
      guide: setup.guide,
      links: setup.links ?? [],
      fields: (setup.fields ?? []).map((field) => ({
        key: field.key,
        label: field.label,
        help: field.help ?? '',
        placeholder: field.placeholder ?? '',
        kind: field.kind,
        offers: field.choices !== undefined,
        ...(field.keys ? { keys: field.keys } : {}),
        ...(field.several ? { several: true } : {}),
        // A credential is drawn like anything else: it is in the config, in
        // plain text, and a key you cannot read is a key you cannot check.
        value: written(entry.ctx.settings[field.key], field.kind),
        have: field.kind === 'secret' ? (this.secretHeld(name, field.key)?.from ?? '') : '',
      })),
    }
  }

  /**
   * Every credential the extensions declare, and where each one is now. What
   * Settings and the extensions page both draw a field from, so pasting a key
   * looks and behaves the same wherever it is done.
   */
  secrets(): DeclaredSecret[] {
    const out: DeclaredSecret[] = []
    for (const entry of this.entries) {
      const setup = entry.extension.setup
        ? safely(() => entry.extension.setup?.(entry.ctx) ?? null, null)
        : null
      for (const setting of entry.extension.settings ?? []) {
        if (setting.kind !== 'secret') continue
        const field = setup?.fields?.find((one) => one.key === setting.key)
        out.push({
          path: secretPath(entry.extension.name, setting.key),
          extension: entry.extension.name,
          title: entry.extension.title,
          key: setting.key,
          label: field?.label ?? setting.key.replace(/_/g, ' '),
          means: setting.means,
          variables: variablesFor(setting, entry.ctx.settings),
          value: written(entry.ctx.settings[setting.key], 'text'),
          from: this.secretHeld(entry.extension.name, setting.key)?.from ?? null,
          placeholder: field?.placeholder ?? '',
        })
      }
    }
    return out
  }

  /**
   * Every setting the extensions declare but their credentials, with what each
   * is now and how far it says the orchestrator reaches (`declaredSettings`).
   */
  declared(): DeclaredSetting[] {
    return this.entries.flatMap((entry) => declaredSettings(entry.extension, entry.ctx.settings))
  }

  /**
   * How far the orchestrator reaches into each extension's own settings, by
   * path, as each declared it — what `settingReach` is handed by the window.
   */
  reaches(): DeclaredReaches {
    const out: Record<string, DeclaredReach> = {}
    for (const one of this.declared()) if (one.reach) out[one.path] = one.reach
    return out
  }

  /**
   * The variable that will go on winning over a key somebody has just pasted,
   * or null. Whoever saves it writes the setting itself — a credential is a
   * setting like any other now — but only the host knows which variables that
   * extension reads, and a key that is kept and not used is the worst of both.
   */
  secretBeatenBy(name: string, key: string): string | null {
    const entry = this.entries.find((one) => one.extension.name === name)
    const setting = entry?.extension.settings?.find(
      (one) => one.key === key && one.kind === 'secret',
    )
    if (!entry || !setting) throw new Error(`${name} has no key called ${key}`)
    const env = this.opts.env ?? process.env
    const beaten = variablesFor(setting, entry.ctx.settings).find((one) => env[one]?.trim())
    return beaten ? `$${beaten}` : null
  }

  /** What a declared secret is now, without its value leaving this object. */
  private secretHeld(name: string, key: string): { from: string } | null {
    const entry = this.entries.find((one) => one.extension.name === name)
    const found = safely(() => entry?.ctx.secret(key) ?? null, null)
    return found ? { from: found.from } : null
  }

  /** What a setup field offers to choose from, asked now. Never throws: nothing to offer is empty. */
  async choices(name: string, key: string): Promise<string[]> {
    const entry = this.entries.find((one) => one.extension.name === name)
    const field = entry?.extension.setup?.(entry.ctx).fields?.find((one) => one.key === key)
    if (!entry || !field?.choices) return []
    return [...(await field.choices(entry.ctx).catch(() => []))]
  }

  /**
   * What the ready extensions keep in the status bar, each given a moment to
   * answer. One that is slow or fails is left out this time, never waited on.
   */
  async statuses(
    tade: ExtensionWorkbench,
    timeoutMs = 2_000,
  ): Promise<{ extension: string; title: string; item: StatusItem; viewable: boolean }[]> {
    const out: { extension: string; title: string; item: StatusItem; viewable: boolean }[] = []
    for (const entry of this.ready()) {
      if (!entry.extension.status) continue
      let timer: NodeJS.Timeout | undefined
      const item = await Promise.race([
        entry.extension
          .status({ ...entry.ctx, tade: asExtension(tade, entry.extension.name) })
          .catch(() => null),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), timeoutMs)
          timer.unref?.()
        }),
      ])
      if (timer) clearTimeout(timer)
      if (item) {
        out.push({
          extension: entry.extension.name,
          title: entry.extension.title,
          item,
          viewable: entry.extension.view !== undefined,
        })
      }
    }
    return out
  }

  /**
   * The sections the ready extensions keep in the sidebar, each asked again
   * only when its own `every` has passed. Every caller reads the same answer:
   * status, the rows, the tools and the brief share one poll, and drawing
   * never asks anybody anything.
   *
   * Never throws. A list that fails, hangs or is not ready keeps its last good
   * rows beside the problem, marked as of when those rows answered.
   */
  async lists(
    tade: ExtensionWorkbench,
    options: { filters?: Readonly<Record<string, string>>; timeoutMs?: number } = {},
  ): Promise<ListSection[]> {
    const now = (this.opts.now ?? Date.now)()
    const out: ListSection[] = []
    for (const entry of this.entries) {
      for (const list of entry.extension.lists ?? []) {
        const id = `${entry.extension.name}.${list.id}`
        const filters = list.filters ?? []
        const filter = options.filters?.[id] ?? filters[0]?.id ?? ''
        const key = `${id}\u0000${filter}`
        const known = this.listed.get(key)
        const every = everyMs(list.every)
        const fresh = known !== undefined && now - known.at < every
        if (fresh) {
          out.push({
            ...known,
            id,
            extension: entry.extension.name,
            title: list.title,
            filters,
            summarises: list.summary !== undefined,
          })
          continue
        }
        const problem = notReady(entry)
        const base = {
          id,
          extension: entry.extension.name,
          title: list.title,
          filters,
          filter,
          summarises: list.summary !== undefined,
          at: now,
        }
        const asked: ListSection = problem
          ? failedList(base, known, problem)
          : await this.askList(
              entry,
              list.title,
              id,
              filters,
              filter,
              known,
              tade,
              now,
              options.timeoutMs,
            )
        this.listed.set(key, asked)
        out.push(asked)
      }
    }
    return out
  }

  /**
   * One row of one section in full, for the window that opens when it is
   * clicked. `null` is a section that offers no summary, a row whose section
   * is gone, or an extension that is not ready — all of which mean "click it
   * the way clicking it always worked" rather than an error on screen.
   *
   * Throws what the extension threw, deadline included: it is a click, so
   * somebody is watching for an answer and the panel shows the reason.
   */
  async summary(
    section: string,
    row: string,
    tade: ExtensionWorkbench,
  ): Promise<RowSummary | null> {
    const entry = this.ready().find((one) =>
      (one.extension.lists ?? []).some((list) => `${one.extension.name}.${list.id}` === section),
    )
    const list = entry?.extension.lists?.find(
      (one) => `${entry.extension.name}.${one.id}` === section,
    )
    if (!entry || !list?.summary) return null
    const controller = new AbortController()
    const ask = list.summary.bind(list)
    return inTime(
      Promise.resolve().then(() =>
        ask({ ...entry.ctx, tade: asExtension(tade, entry.extension.name) }, row),
      ),
      SUMMARY_TIMEOUT_MS,
      `${section} did not say what ${row} is in time`,
      controller,
    )
  }

  private async askList(
    entry: Entry,
    title: string,
    id: string,
    filters: readonly { id: string; title: string }[],
    filter: string,
    known: ListSection | undefined,
    tade: ExtensionWorkbench,
    now: number,
    timeoutMs?: number,
  ): Promise<ListSection> {
    const list = entry.extension.lists?.find((one) => `${entry.extension.name}.${one.id}` === id)
    const base = {
      id,
      extension: entry.extension.name,
      title,
      filters,
      filter,
      summarises: list?.summary !== undefined,
      at: now,
    }
    if (!list) return { ...base, rows: [], problem: 'it is gone', goodAt: null }
    const controller = new AbortController()
    try {
      const rows = await inTime(
        Promise.resolve().then(() =>
          list.rows({ ...entry.ctx, tade: asExtension(tade, entry.extension.name) }, filter),
        ),
        timeoutMs ?? list.timeoutMs ?? LIST_TIMEOUT_MS,
        `${id} did not answer in time`,
        controller,
      )
      return {
        ...base,
        rows: [...rows],
        problem: null,
        goodAt: (this.opts.now ?? Date.now)(),
      }
    } catch (err) {
      return failedList(base, known, why(err))
    }
  }

  /**
   * An extension's view, as markdown, for the tab and window it is being read
   * in. Throws with the reason it could not be made.
   *
   * What tabs there are and whether it is windowed are the extension's own
   * declarations, handed back with the page so the window can draw them without
   * asking anybody: a page that offers none is drawn exactly as every page was
   * before tabs existed.
   */
  async view(
    name: string,
    tade: ExtensionWorkbench,
    at: ViewAt = { tab: '', since: 0, window: 'today' },
  ): Promise<{
    title: string
    markdown: string
    tabs: readonly ViewTab[]
    windowed: boolean
  }> {
    const entry = this.ready().find((one) => one.extension.name === name)
    if (!entry?.extension.view) throw new Error(`${name} has nothing to show`)
    const tabs = entry.extension.viewTabs ?? []
    return {
      title: entry.extension.title,
      tabs,
      windowed: entry.extension.viewWindowed === true,
      markdown: await entry.extension.view(
        { ...entry.ctx, tade: asExtension(tade, entry.extension.name) },
        // A tab nobody offered is the first one there is: the panel remembers
        // which tab you were on per extension, and an extension whose tabs were
        // renamed must not answer about one it no longer has.
        { ...at, tab: tabs.some((tab) => tab.id === at.tab) ? at.tab : (tabs[0]?.id ?? '') },
      ),
    }
  }

  /** Every extension found, working or not, in the order they load. */
  list(): LoadedExtension[] {
    return this.entries.map((entry) => entry.loaded)
  }

  /**
   * One extension in full, as it would run if it were turned on now, or null
   * where there is none. Nothing is imported or run to say it.
   */
  whole(name: string): ExtensionWhole | null {
    const entry = this.entries.find(
      (one) => one.loaded.name === name && one.loaded.source !== 'mcp',
    )
    if (entry === undefined) return null
    const { loaded, imported } = entry
    const yours = loaded.source === 'yours'
    const files = yours && imported && loaded.path !== null ? folderFiles(loaded.path) : null
    return {
      loaded,
      imported,
      files: entry.mark !== null && folderMark(files) === entry.mark ? files : null,
      watches: (entry.extension.watches ?? []).map((one) => one.title),
      lists: (entry.extension.lists ?? []).map((one) => one.title),
      harness: Object.entries(entry.extension.harness ?? {}).flatMap(([id, pieces]) =>
        [...(pieces.extensions ?? []), ...(pieces.skills ?? [])].map((one) => `${id}: ${one}`),
      ),
    }
  }

  /**
   * Every watch there is, as `<extension>.<id>`, with why it cannot look now
   * when its extension is not ready: one that needs setting up is still worth
   * offering, and saying what it needs.
   */
  watches(): WatchOffer[] {
    return this.entries.flatMap((entry) =>
      (entry.extension.watches ?? []).map((watch) => ({
        id: `${entry.extension.name}.${watch.id}`,
        extension: entry.extension.name,
        title: watch.title,
        means: watch.means,
        every: watch.every,
        input: watch.input ?? null,
        offers: watch.offers ?? 'agent',
        standing: watch.standing === true,
        needsRemote: watch.needsRemote === true,
        network: watch.network === true,
        most: watch.most ?? null,
        // Read off the schema it already declares rather than said twice.
        needs: required(watch.input),
        intake: watch.intake ?? null,
        rechecks: typeof watch.recheck === 'function',
        replies: typeof watch.reply === 'function',
        problem: notReady(entry),
        ...(watch.doorbell === undefined ? {} : { doorbell: watch.doorbell }),
        ...(watch.wokenBy === undefined ? {} : { wokenBy: watch.wokenBy }),
        ...(watch.gates === true ? { gates: true } : {}),
        ...(watch.quiet === true ? { quiet: true } : {}),
      })),
    )
  }

  /**
   * Why a watch cannot be turned on with this input, or null when it can: one
   * that does not exist, or input it does not take. An extension that is not
   * ready yet is no reason: a watch waits for it, and says so when it looks.
   */
  watchProblem(id: string, input: Readonly<Record<string, unknown>>): string | null {
    const found = this.watchCalled(id)
    if ('problem' in found) return found.problem
    // An intake source that cannot be asked whether a request still stands cannot be turned on at
    // all. Refused here rather than held for ever at the start door: a watch that would make work
    // nobody could ever start is a broken watch, and saying so when somebody turns it on is the
    // only moment anybody can do anything about it.
    const capability = intakeProblem(found.watch)
    if (capability) return capability
    return found.watch.input ? inputProblem(found.watch.input, { ...input }) : null
  }

  /**
   * Whether one finding still stands, asked at the moment work on it would
   * start. Throws when the watch cannot be reached or has no answer to give —
   * which is a hold, because an inaccessible source is never permission.
   */
  async recheck(
    id: string,
    request: {
      project: string
      input: Readonly<Record<string, unknown>>
      key: string
      timeoutMs?: number
      tade?: ExtensionWorkbench | null
    },
  ): Promise<Recheck> {
    return askRecheck(this.watchingWith(id, request), id, request.key)
  }

  /**
   * Say one status back to a finding's source. The sentence is the caller's and
   * Tade generated it; whether it may go out at all is the owner's grant, which
   * is read before anything gets here.
   */
  async reply(
    id: string,
    request: {
      project: string
      input: Readonly<Record<string, unknown>>
      key: string
      say: string
      mark: string
      timeoutMs?: number
      tade?: ExtensionWorkbench | null
    },
  ): Promise<ReplyReceipt> {
    const { key, say, mark } = request
    return askReply(this.watchingWith(id, request), id, { key, say, mark })
  }

  /** One watch, ready to be asked something that is not a look, or why it cannot be. */
  private watchingWith(
    id: string,
    request: {
      project: string
      input: Readonly<Record<string, unknown>>
      timeoutMs?: number
      tade?: ExtensionWorkbench | null
    },
  ): Watching {
    const called = this.watchCalled(id)
    if ('problem' in called) throw new Error(called.problem)
    const problem = notReady(called.entry)
    if (problem) throw new Error(problem)
    // Marked as its own, as every other surface hands it the window: what it starts and the gate it keeps.
    const tade = request.tade
      ? asExtension(request.tade, called.entry.extension.name)
      : request.tade
    return watchingWith(called.entry.ctx, called.watch, { ...request, tade }, WATCH_TIMEOUT_MS)
  }

  /**
   * Look with a watch, for a project: what it found, where the next look
   * starts, and what an agent on a finding would be told. Throws with why it
   * could not look — no such watch, an extension that is not ready, a look that
   * failed, took too long, or found something it could not name.
   */
  async look(
    id: string,
    request: {
      project: string
      input: Readonly<Record<string, unknown>>
      since: string | null
      turnedOn: string
      timeoutMs?: number
      /** The window, for a watch that looks at what Tade is running. */
      tade?: ExtensionWorkbench | null
      /** What deliveries named that no look has read yet (`WatchContext.rang`). */
      rang?: readonly string[]
    },
  ): Promise<Looked> {
    // Asked again first: a program installed since the last answer is a watch
    // that can look now, and one gone is a look that would fail for a reason.
    const called = this.watchCalled(id)
    if (!('problem' in called)) await this.askReady(called.entry.extension.name)
    const one = this.watchingWith(id, request)
    const { since, turnedOn } = request
    const rang = request.rang === undefined ? {} : { rang: request.rang }
    // A brokered server's tool, as a caller of its own: the host and the
    // broker refuse the rest (`call`, `pollProblem`).
    const caller = { kind: 'watch' as const, watch: id, project: request.project }
    const brokered = (tool: string, input: Readonly<Record<string, unknown>>) =>
      this.call(tool, { ...input }, { caller, signal: one.ctx.signal }).then((said) => said.text)
    const describing = this.describes()
      ? {
          describing: (about: Omit<DescribeRequest, 'signal' | 'tade'>) =>
            this.describe({ ...about, tade: request.tade ?? null }),
        }
      : {}
    return askLook(
      { ...one, ctx: { ...one.ctx, since, turnedOn, ...rang, brokered, ...describing } },
      id,
    )
  }

  /** A watch by its `<extension>.<id>`, or why there is none. */
  private watchCalled(id: string): { entry: Entry; watch: ExtensionWatch } | { problem: string } {
    const dot = id.indexOf('.')
    const name = dot < 0 ? id : id.slice(0, dot)
    const entry = this.entries.find((one) => one.extension.name === name)
    const watch = entry?.extension.watches?.find((one) => one.id === id.slice(dot + 1))
    if (entry && watch && dot > 0) return { entry, watch }
    const all = this.watches().map((one) => one.id)
    return {
      problem: `there is no watch called ${id}${all.length > 0 ? ` (there is ${all.join(', ')})` : ''}`,
    }
  }

  /** Whether a tool is offered to a project's agents: one of a connection's only where that is on for it. */
  private givenTo(project: string, entry: Entry, tool?: ExtensionTool): boolean {
    const connection = connectionOf(entry, tool)
    return connection === null || connectionGiven(this.opts.config, project, connection)
  }

  /** Whether a tool is offered to an orchestrator that hears of these projects alone: a connection's, where one of them has it. */
  private givenAny(projects: readonly string[], entry: Entry, tool?: ExtensionTool): boolean {
    return (
      connectionOf(entry, tool) === null || projects.some((one) => this.givenTo(one, entry, tool))
    )
  }

  /** What a call knows of links (`ToolContext.linked`): nothing where no project has one. */
  private linkedFor(own: string | null): Pick<ToolContext, 'linked'> {
    const { config } = this.opts
    if (own === null || !Object.values(config.projects).some((one) => one.links !== undefined))
      return {}
    return {
      linked: {
        own: config.projects[own]?.links !== undefined,
        knows: (project) => mayKnowOf(config, own, project),
        connection: (name) => connectionGiven(config, own, name),
      },
    }
  }

  /** The connections there are here, by the name a project allows one by. */
  connections(): string[] {
    const names = this.ready().flatMap((entry) => [
      connectionOf(entry),
      ...(entry.extension.tools ?? []).map((tool) => connectionOf(entry, tool)),
      ...safely(() => entry.extension.connections?.(entry.ctx) ?? [], []),
    ])
    return [...new Set(names.filter((one) => one !== null))].sort()
  }

  /** Those of them a linked project's agents already read, and are allowed only to change things through. */
  connectionsRead(): string[] {
    const named = new Set(
      this.ready().flatMap((entry) => [
        connectionOf(entry),
        ...(entry.extension.tools ?? []).map((tool) => connectionOf(entry, tool)),
      ]),
    )
    return this.ready()
      .filter((entry) => safely(() => entry.extension.readsUnallowed?.(entry.ctx) ?? false, false))
      .flatMap((entry) => safely(() => [...(entry.extension.connections?.(entry.ctx) ?? [])], []))
      .filter((name) => !named.has(name))
  }

  /** `list`, without the connections a project's agents are not given. */
  listFor(project: string): LoadedExtension[] {
    return this.entries.filter((entry) => this.givenTo(project, entry)).map((entry) => entry.loaded)
  }

  /**
   * The tools a caller of this kind is offered: only from extensions that are
   * ready, and for an agent of `project` only the connections it is given.
   */
  specs(audience: Audience, project?: string, projects?: readonly string[]): ToolSpec[] {
    return this.ready().flatMap((entry) =>
      (entry.extension.tools ?? [])
        .filter((tool) => tool.for.includes(audience))
        .filter((tool) => project === undefined || this.givenTo(project, entry, tool))
        .filter((tool) => projects === undefined || this.givenAny(projects, entry, tool))
        .map((tool) => ({
          name: tool.name,
          label: `${entry.extension.title}: ${tool.title ?? tool.name.slice(entry.extension.name.length + 1).replace(/_/g, ' ')}`,
          ...(tool.title ? { title: tool.title } : {}),
          ...(tool.server ? { server: tool.server } : {}),
          ...(entry.loaded.source === 'yours' ? { theirs: true } : {}),
          description: tool.description,
          parameters: tool.parameters,
        })),
    )
  }

  /** Every action you can run from the window, with the extension it belongs to. */
  actions(): { extension: LoadedExtension; action: ExtensionAction }[] {
    return this.ready().flatMap((entry) =>
      (entry.extension.actions ?? []).map((action) => ({ extension: entry.loaded, action })),
    )
  }

  /** The action someone asked for out loud, if what they said is one an extension listens for. */
  heard(said: string): { extension: LoadedExtension; action: ExtensionAction } | null {
    const words = said.trim().replace(/[?.!]+$/, '')
    return this.actions().find((one) => one.action.heard?.some((way) => way.test(words))) ?? null
  }

  /** Watch tools run: started, how they are going, and how they ended. */
  onRun(listener: (run: ExtensionRun) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Run a tool. Throws, in words the caller can act on, when it cannot be run
   * or fails; the answer's links are written out after its text, so a model
   * that repeats the answer repeats where to look.
   */
  async call(
    name: string,
    input: Record<string, unknown>,
    options: {
      caller: Caller
      tade?: ExtensionWorkbench | null
      id?: string
      signal?: AbortSignal
    },
  ): Promise<ToolAnswer> {
    const entry = this.entries.find((one) =>
      one.extension.tools?.some((tool) => tool.name === name),
    )
    const tool = entry?.extension.tools?.find((one) => one.name === name)
    if (!entry || !tool) throw new Error(`no extension has a tool called ${name}`)
    // A watch looks on a clock with nobody watching: a brokered server's
    // tool is all it may reach, and the broker narrows that to what reads.
    if (options.caller.kind === 'watch' && entry.loaded.source !== 'mcp') {
      throw new Error(`${name} is not an MCP server's tool, and a watch may call no other`)
    }
    if (entry.loaded.state !== 'ready') {
      throw new Error(
        `${entry.loaded.title} is ${entry.loaded.state}: ${entry.loaded.problem ?? ''}`,
      )
    }
    const audience: Audience | null =
      options.caller.kind === 'agent'
        ? 'agent'
        : options.caller.kind === 'orchestrator'
          ? 'orchestrator'
          : null
    if (audience && !tool.for.includes(audience)) {
      throw new Error(
        `${name} is not offered to ${audience === 'agent' ? 'agents' : 'the orchestrator'}`,
      )
    }
    // An agent's call is about its own project (`scope.ts`). A server's tool is
    // left its input: a `project` there is that server's, never one of these. One
    // of yours may mean something else by it too, so only a project here is refused.
    const { caller: by } = options
    const some = by.kind === 'orchestrator' ? by.projects : undefined
    if (some && !this.givenAny(some, entry, tool))
      throw new Error(`${name} is not turned on for your projects, and only the person can do that`)
    // A server's tool has inputs of its own, so none of them says which project here it is about.
    const settled =
      some && connectionOf(entry, tool) === null
        ? settledIn(some, input, (tool.parameters.properties ?? {}) as Record<string, unknown>)
        : null
    const caller: Caller =
      by.kind === 'orchestrator' && settled !== null ? { ...by, project: settled } : by
    const own = agentProject({ caller })
    // Asked at the call too: a harness keeps the tools it was handed at launch.
    if (own !== null && !this.givenTo(own, entry, tool)) {
      throw new Error(
        `${name} is not turned on for this project’s agents, and only the person can turn it on`,
      )
    }
    const another =
      own === null || tool.server !== undefined || entry.loaded.source === 'mcp'
        ? null
        : namesAnother(
            tool.placesProject ? { ...input, project: undefined } : input,
            own,
            entry.loaded.source === 'yours'
              ? { names: Object.keys(this.opts.config.projects) }
              : null,
          )
    if (another) throw new Error(another)
    const problem = inputProblem(tool.parameters, input)
    if (problem) throw new Error(`${name}: ${problem}`)

    const id = options.id || `x${++this.counter}`
    const emit = (state: ExtensionRun['state'], text: string) => {
      for (const listener of this.listeners) {
        try {
          listener({
            id,
            tool: name,
            extension: entry.extension.name,
            caller: options.caller,
            input,
            state,
            text,
          })
        } catch {
          // A broken listener must not break the tool.
        }
      }
    }
    const controller = new AbortController()
    options.signal?.addEventListener('abort', () => controller.abort(), { once: true })
    const deadline = tool.deadlineMs ?? this.opts.timeoutMs ?? TOOL_TIMEOUT_MS
    emit('running', '')
    let timer: NodeJS.Timeout | undefined
    try {
      const answer = await Promise.race([
        tool.run(input, {
          ...(own !== null
            ? confined(entry.ctx, own)
            : some
              ? {
                  ...entry.ctx,
                  projects: entry.ctx.projects.filter((one) => some.includes(one.name)),
                  routing: () => undefined,
                }
              : entry.ctx),
          caller,
          progress: (text) => emit('progress', text),
          signal: controller.signal,
          // One that is about none of its projects is handed no window: that has them all.
          tade:
            some && own === null
              ? null
              : windowFor(options.tade ?? null, entry.extension.name, own),
          ...this.linkedFor(own),
          holding: async (about) => {
            const held = await this.hold({ ...about, signal: controller.signal })
            return { wait: held.hold?.wait ?? null, problems: held.problems }
          },
          describes: this.describes(),
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort()
            reject(
              new Error(
                `${name} took longer than ${Math.round(deadline / 1000)}s and was given up on`,
              ),
            )
          }, deadline)
          timer.unref?.()
        }),
      ])
      const text = withLinks(answer.text, answer.links ?? [])
      emit('ok', text)
      return { ...answer, text }
    } catch (err) {
      emit('failed', why(err))
      throw err instanceof Error ? err : new Error(why(err))
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /** Every finding a ready extension's judge has raised (`askFindings`). */
  findings(
    timeoutMs?: number,
  ): Promise<{ findings: JudgeFinding[]; problems: string[]; asked: number }> {
    return askFindings(this.ready(), timeoutMs)
  }

  /** Every reading a ready extension's judge has made (`askReadings`). */
  readings(): ReturnType<typeof askReadings> {
    return askReadings(this.ready())
  }

  /**
   * What the extensions have for the brief. One that cannot answer in time,
   * or fails, is left out and said in `problems`: a brief that recites an
   * error is one nobody listens to twice.
   */
  async brief(timeoutMs = BRIEF_TIMEOUT_MS): Promise<{ items: BriefItem[]; problems: string[] }> {
    const items: BriefItem[] = []
    const problems: string[] = []
    await Promise.all(
      this.ready().map(async (entry) => {
        if (!entry.extension.brief) return
        let timer: NodeJS.Timeout | undefined
        try {
          const found = await Promise.race([
            entry.extension.brief(entry.ctx),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error('it did not answer in time')), timeoutMs)
              timer.unref?.()
            }),
          ])
          items.push(...found)
        } catch (err) {
          problems.push(`${entry.extension.title}: ${why(err)}`)
        } finally {
          if (timer) clearTimeout(timer)
        }
      }),
    )
    return { items, problems }
  }

  /**
   * Whether an act should wait (`hold.ts`): the first extension that holds
   * it, with its sentence, or nothing. It can only ever hold — there is no
   * answer here that lets anything through that would not have gone — and one
   * that fails or runs late holds nothing and is said in `problems`.
   */
  async hold(
    request: HoldRequest,
    timeoutMs = HOLD_TIMEOUT_MS,
  ): Promise<{ hold: (Hold & { by: string }) | null; problems: string[] }> {
    const holds: (Hold & { by: string })[] = []
    const problems: string[] = []
    await Promise.all(
      this.ready().map(async (entry) => {
        const read = entry.extension.hold
        if (!read) return
        const controller = stopAt(request.signal)
        try {
          const said = await inTime(
            Promise.resolve().then(() =>
              read(entry.ctx, { ...request, signal: controller.signal }),
            ),
            timeoutMs,
            `it did not answer within ${timeoutMs}ms`,
            controller,
          )
          if (said && said.wait.trim() !== '') holds.push({ ...said, by: entry.extension.name })
        } catch (err) {
          problems.push(`${entry.extension.title}: ${why(err)}`)
        }
      }),
    )
    return { hold: holds[0] ?? null, problems }
  }

  /** Whether any extension ready here adds to a review's description. */
  describes(): boolean {
    return this.ready().some((entry) => entry.extension.describe !== undefined)
  }

  /**
   * Every extension's section of one review's description (`describe.ts`), in
   * the order they were loaded, and what could not be asked. One after the
   * other: each may draw, and the machine has other work.
   */
  async describe(
    request: Omit<DescribeRequest, 'signal'>,
    timeoutMs = DESCRIBE_TIMEOUT_MS,
  ): Promise<{ sections: Section[]; problems: string[] }> {
    const sections: Section[] = []
    const problems: string[] = []
    for (const entry of this.ready()) {
      const ask = entry.extension.describe
      if (!ask) continue
      const controller = new AbortController()
      const tade = request.tade ? asExtension(request.tade, entry.extension.name) : null
      try {
        const said = await inTime(
          Promise.resolve().then(() =>
            ask(entry.ctx, { ...request, tade, signal: controller.signal }),
          ),
          timeoutMs,
          `it did not answer within ${Math.round(timeoutMs / 60_000)} minutes`,
          controller,
        )
        if (!said) continue
        if (!/^[a-z][a-z0-9-]*$/.test(said.id)) {
          problems.push(`${entry.extension.title}: its section has no usable name`)
          continue
        }
        sections.push(said)
        if (said.problem) problems.push(`${entry.extension.title}: ${said.problem}`)
      } catch (err) {
        problems.push(`${entry.extension.title}: ${why(err)}`)
      }
    }
    return { sections, problems }
  }

  /**
   * What the extensions say about an act that has already happened
   * (`advise.ts`): every one's lines, in the order they were loaded, and what
   * could not be asked. It can never refuse or hold anything — the act is
   * done — and one that fails or runs late is said in `problems`, never
   * passed over as "nothing stood out".
   */
  async advise(
    request: AdviseRequest,
    timeoutMs = ADVISE_TIMEOUT_MS,
  ): Promise<{ advice: (Advice & { by: string })[]; problems: string[] }> {
    const ready = this.ready().filter((entry) => entry.extension.advise)
    const said: ((Advice & { by: string }) | null)[] = ready.map(() => null)
    const problems: string[] = []
    await Promise.all(
      ready.map(async (entry, index) => {
        const read = entry.extension.advise
        if (!read) return
        const controller = stopAt(request.signal)
        try {
          const advice = await inTime(
            Promise.resolve().then(() =>
              read(entry.ctx, { ...request, signal: controller.signal }),
            ),
            timeoutMs,
            `it did not answer within ${timeoutMs}ms`,
            controller,
          )
          if (advice) said[index] = { ...advice, by: entry.extension.name }
        } catch (err) {
          problems.push(`${entry.extension.title}: ${why(err)}`)
        }
      }),
    )
    return { advice: said.filter((one) => one !== null), problems }
  }

  /**
   * What the extensions make of a tool call the rules let through, with the
   * agent waiting: the strictest thing any of them says, or nothing.
   *
   * It can only ever come back stricter — `withCaution` is what applies it,
   * and there is no answer here that allows anything. One that fails or runs
   * late is left out and said in `problems`, because a gate that quietly
   * stopped reading is the silence this whole path exists to avoid.
   */
  async caution(
    request: CautionRequest,
    timeoutMs = CAUTION_TIMEOUT_MS,
  ): Promise<{ caution: (CautionAnswer & { by: string }) | null; problems: string[] }> {
    const answers: (CautionAnswer & { by: string })[] = []
    const problems: string[] = []
    await Promise.all(
      this.ready().map(async (entry) => {
        const read = entry.extension.caution
        if (!read) return
        // Its own, so the deadline actually stops the work rather than only
        // stopping the waiting: what is late is money nobody is going to use.
        const controller = stopAt(request.signal)
        try {
          const said = await inTime(
            Promise.resolve().then(() =>
              read(entry.ctx, { ...request, signal: controller.signal }),
            ),
            timeoutMs,
            `it did not answer within ${timeoutMs}ms`,
            controller,
          )
          if (said) answers.push({ ...said, by: entry.extension.name })
        } catch (err) {
          problems.push(`${entry.extension.title}: ${why(err)}`)
        }
      }),
    )
    const hard = answers.find((answer) => answer.tier === 'hard')
    return { caution: hard ?? answers[0] ?? null, problems }
  }

  /**
   * Which of the things in front of somebody they meant, asked of whoever
   * offers to read a sentence. Only ids that were offered come back, in the
   * order they were answered, and one extension failing never hides another's
   * answer: what is in the box is already matched the ordinary way, and this
   * can only add to it.
   */
  async meant(
    request: MeantRequest,
    timeoutMs = MEANT_TIMEOUT_MS,
  ): Promise<{ ids: string[]; problems: string[] }> {
    const offered = new Set(request.choices.map((choice) => choice.id))
    const ids: string[] = []
    const problems: string[] = []
    await Promise.all(
      this.ready().map(async (entry) => {
        const read = entry.extension.meant
        if (!read) return
        const controller = stopAt(request.signal)
        try {
          const said = await inTime(
            Promise.resolve().then(() =>
              read(entry.ctx, { ...request, signal: controller.signal }),
            ),
            timeoutMs,
            `it did not answer within ${timeoutMs}ms`,
            controller,
          )
          // Only what was offered: an id nobody put in front of it is not an
          // answer to this question, and the window would not know what to do
          // with one anyway.
          for (const id of said) if (offered.has(id) && !ids.includes(id)) ids.push(id)
        } catch (err) {
          problems.push(`${entry.extension.title}: ${why(err)}`)
        }
      }),
    )
    return { ids, problems }
  }

  /** What the orchestrator is told: each extension it can use, and those it cannot yet. */
  orchestratorPrompt(
    /** The projects it hears of, where that is not all, and whether a line may be told to it. */
    only?: { projects: readonly string[]; tells: (line: string) => boolean },
    as?: RunsAs,
  ): string {
    const lines: string[] = []
    for (const entry of this.entries) {
      const { loaded, extension } = entry
      if (loaded.state === 'ready') {
        const tools = (extension.tools ?? [])
          .filter((tool) => tool.for.includes('orchestrator'))
          .filter((tool) => !only || this.givenAny(only.projects, entry, tool))
          .map((tool) => tool.name)
        const said = safely(
          () =>
            extension.orchestrator?.(
              only
                ? {
                    ...entry.ctx,
                    projects: entry.ctx.projects.filter((one) => only.projects.includes(one.name)),
                  }
                : entry.ctx,
              as,
            ) ?? '',
        )
        lines.push(
          `- ${loaded.title}${tools.length > 0 ? ` (${tools.join(', ')})` : ''}: ${said || loaded.description}`,
        )
        for (const watch of extension.watches ?? []) {
          lines.push(
            `  Watch ${extension.name}.${watch.id} (every ${watch.every} unless told otherwise): ${watch.means}`,
          )
        }
      } else if (loaded.state === 'needs setup') {
        lines.push(
          `- ${loaded.title} is installed but not set up: ${loaded.problem}. Say so when it is asked for.`,
        )
      }
    }
    const told = only ? lines.filter(only.tells) : lines
    return told.length > 0 ? ['Extensions:', ...told].join('\n') : ''
  }

  /** What an agent working in a project is told about the extensions it can use there. */
  agentPrompt(
    asked: ProjectRef,
    agent: { boxed: boolean; as?: RunsAs } = { boxed: false },
  ): string {
    const project = plainIn(this.opts, asked.name) ? { ...asked, noAttribution: true } : asked
    const lines = this.ready()
      .filter((entry) => this.givenTo(project.name, entry))
      .map((entry) =>
        safely(
          () => entry.extension.agents?.(confined(entry.ctx, project.name), project, agent) ?? '',
        ),
      )
      .filter((text) => text.trim() !== '')
    return lines.join('\n\n')
  }

  /**
   * What an agent is told of files it just wrote (`TadeExtension.wrote`): a line
   * from each extension that has one, and none from one that had already spoken
   * of a file the agent wrote before.
   */
  wroteSays(
    about: Omit<WroteChange, 'path'> & { paths: readonly string[]; before: readonly string[] },
  ): string | null {
    const { paths, before, ...change } = about
    const lines = this.ready()
      .filter((entry) => entry.extension.wrote && this.givenTo(change.project, entry))
      .flatMap((entry) => {
        const ctx = confined(entry.ctx, change.project)
        const of = (path: string) =>
          safely(() => entry.extension.wrote?.(ctx, { ...change, path }) ?? '')
        const line = paths.map(of).find((one) => one !== '')
        return line && !before.some((path) => of(path) !== '') ? [line] : []
      })
    return lines.length > 0 ? lines.join('\n') : null
  }

  /** The harness-native pieces the ready extensions ship for one harness, as absolute paths. */
  harness(id: string, project?: string): { extensions: string[]; skills: string[] } {
    const out = { extensions: [] as string[], skills: [] as string[] }
    for (const entry of this.ready()) {
      const pieces = entry.extension.harness?.[id]
      if (!pieces) continue
      const root = entry.extension.root ?? process.cwd()
      const at = (path: string) => (isAbsolute(path) ? path : resolve(root, path))
      out.extensions.push(...(pieces.extensions ?? []).map(at).filter((path) => existsSync(path)))
      const skills = project && plainIn(this.opts, project) ? pieces.plainSkills : undefined
      out.skills.push(...(skills ?? pieces.skills ?? []).map(at).filter((path) => existsSync(path)))
    }
    return out
  }

  /** Text on screen the ready extensions know how to open. */
  linkers(): Linker[] {
    return this.ready().flatMap((entry) =>
      safely(() => entry.extension.linkers?.(entry.ctx) ?? [], []),
    )
  }

  private ready(): Entry[] {
    return this.entries.filter((entry) => entry.loaded.state === 'ready')
  }

  private context(
    name: string,
    settings: Readonly<Record<string, unknown>>,
    declared: readonly ExtensionSetting[] = [],
  ): ExtensionContext {
    const opts = this.opts
    return {
      extension: name,
      settings,
      routing: () => opts.routing,
      // Asked of the config at every read, never held: see `projectsOf`.
      get projects() {
        return projectsOf(opts)
      },
      project(wanted) {
        const projects = projectsOf(opts)
        if (wanted) {
          const found = projects.find((project) => project.name === wanted)
          if (found) return found
          throw new Error(
            `there is no project called ${wanted} (there is ${projects.map((project) => project.name).join(', ') || 'none'})`,
          )
        }
        const [only] = projects
        if (projects.length === 1 && only) return only
        throw new Error(
          projects.length === 0
            ? 'no projects are set up yet'
            : `which project? ${projects.map((project) => project.name).join(', ')}`,
        )
      },
      roots: () => projectsOf(opts).map((project) => project.root),
      env: opts.env ?? process.env,
      secret: (key) => {
        const found = declared.find((setting) => setting.key === key)
        if (found?.kind !== 'secret') {
          throw new Error(
            `${name} asked for the secret ${key}, which it does not declare as a secret setting`,
          )
        }
        // The environment first, then the setting itself: one rule, in one
        // place, so nothing here can disagree with what Settings draws. The
        // setting as the config has it *now* (`reconfigure` keeps it), never
        // as it was when the extension loaded: a key kept on the desk or the
        // Settings page is used on the next call, with nothing started again.
        // This is no hot reload — no code loads, the same function reads a
        // newer value — as `apps()` beside it already does.
        return findSecret({
          settings: opts.config.extensions[name] ?? settings,
          key,
          env: opts.env ?? process.env,
          variables: variablesFor(found, opts.config.extensions[name] ?? settings),
        })
      },
      // Asked of the config at every read, like the projects: an app connected
      // while the window is open is read with on the next look.
      apps: () => appsKept(opts.config.extensions, opts.env ?? process.env),
      beside: (other) => {
        const own = (opts.builtin ?? []).find((one) => one.name === other)
        if (!own) return null
        const said = opts.config.extensions[other] ?? {}
        const secret = new Set(
          (own.settings ?? []).filter((one) => one.kind === 'secret').map((one) => one.key),
        )
        return {
          on: extensionEnabled(said, 'built-in', own.offByDefault),
          settings: Object.fromEntries(Object.entries(said).filter(([key]) => !secret.has(key))),
        }
      },
      fetch: opts.fetch ?? globalThis.fetch.bind(globalThis),
      outside: this.door,
      holds: (task) => this.holds(task),
      exec: opts.exec ?? run,
      home: opts.home,
      now: opts.now ?? Date.now,
    }
  }
}

/**
 * The projects as the config has them *now*, each root already absolute: the
 * config's `~` is expanded where it is read (`ProjectConfigSchema.root`).
 *
 * Read at every call and never held. A list read once, when the extensions
 * loaded, is how `there is no project called zahlenzauber (there is tade,
 * tade-web)` came to be said about a project that had been open for an hour —
 * by three watches, once every ten minutes, until Tade was started again.
 */
function projectsOf(opts: HostOptions): ProjectRef[] {
  return Object.entries(opts.config.projects).map(([project, value]) => ({
    name: project,
    root: value.root,
    ...(value.test_command ? { test: value.test_command } : {}),
    ...(plainIn(opts, project) ? { noAttribution: true } : {}),
  }))
}

/**
 * The connection a tool or a whole extension is, by the name a project allows
 * it by, or null: an MCP server's, a linked Tade Server's lent one, or an
 * extension that says it reads with one sign-in (`TadeExtension.connection`).
 */
function connectionOf(entry: Entry, tool?: ExtensionTool): string | null {
  if (tool?.server !== undefined) return tool.server
  if (entry.loaded.source === 'mcp') return entry.extension.name.replace(/^mcp-/, '')
  return entry.extension.connection ? entry.extension.name : null
}

/**
 * Whether Tade's name stays out of a project's repository and forge, as the config says now.
 * What a project is told with is its answer already, its group's under it (`projectsTold`).
 */
function plainIn(opts: HostOptions, project: string): boolean {
  const { agents, projects } = opts.config
  return projects[project]?.no_attribution
    ? projects[project].no_attribution === 'on'
    : agents?.no_attribution === true
}

/** The window a tool is handed, or none: an agent's, only its own project's. */
function windowFor(tade: ExtensionWorkbench | null, name: string, own: string | null) {
  if (tade === null) return null
  const window = asExtension(tade, name)
  return own === null ? window : windowIn(own, window)
}

/** An extension's context as an agent's call has it: its own project, and no other's routing. */
function confined(ctx: ExtensionContext, own: string): ExtensionContext {
  const every = ctx.projects
  return {
    ...ctx,
    projects: every.filter((project) => project.name === own),
    project: (wanted) => ownProject(every, own, wanted),
    routing: () => undefined,
  }
}

/**
 * The window as one extension sees it: whatever it starts is marked as its
 * own, so an agent's tab and the journal say where the work came from.
 */
function asExtension(tade: ExtensionWorkbench, name: string): ExtensionWorkbench {
  return {
    pid: tade.pid,
    lanes: () => tade.lanes(),
    agents: () => tade.agents(),
    startAgent: (request) => tade.startAgent({ ...request, by: `extension:${name}` }),
    ...(tade.bringBack ? { bringBack: tade.bringBack.bind(tade) } : {}),
    ...(tade.settling ? { settling: tade.settling.bind(tade) } : {}),
    ...(tade.reviewing ? { reviewing: tade.reviewing.bind(tade) } : {}),
    ...(tade.opened ? { opened: tade.opened.bind(tade) } : {}),
    ...(tade.settled ? { settled: tade.settled.bind(tade) } : {}),
    ...(tade.ciWaiting ? { ciWaiting: tade.ciWaiting.bind(tade) } : {}),
    ...(tade.ciSettled ? { ciSettled: tade.ciSettled.bind(tade) } : {}),
    ...(tade.inBox ? { inBox: tade.inBox.bind(tade) } : {}),
    ...(tade.boxes ? { boxes: tade.boxes.bind(tade) } : {}),
    ...(tade.tell ? { tell: tade.tell.bind(tade) } : {}),
    ...(tade.startJob ? { startJob: tade.startJob.bind(tade) } : {}),
    ...(tade.stopJob ? { stopJob: tade.stopJob.bind(tade) } : {}),
    ...(tade.signIn ? { signIn: tade.signIn.bind(tade) } : {}),
    ...(tade.wrote ? { wrote: tade.wrote.bind(tade) } : {}),
    ...(tade.letThrough ? { letThrough: tade.letThrough.bind(tade) } : {}),
    ...(tade.ask ? { ask: tade.ask.bind(tade) } : {}),
    // Whose gate it is is Tade's to say, never the extension's.
    ...(tade.gate
      ? { gate: (task, said) => tade.gate?.(task, { ...said, gate: name }) ?? Promise.resolve() }
      : {}),
    ...(tade.sendBack ? { sendBack: tade.sendBack.bind(tade) } : {}),
    ...(tade.frozen ? { frozen: tade.frozen.bind(tade) } : {}),
  }
}

function withLinks(text: string, links: readonly Link[]): string {
  const missing = links.filter((link) => !text.includes(link.url))
  if (missing.length === 0) return text
  return `${text.trimEnd()}\n\n${missing.map((link) => `- ${link.title}: ${link.url}`).join('\n')}`
}

async function run(
  command: string,
  args: readonly string[],
  options: {
    cwd?: string
    timeoutMs?: number
    maxBuffer?: number
    env?: Readonly<Record<string, string | undefined>>
    onOutput?: (text: string) => void
  } = {},
): Promise<ExecResult> {
  const ran = await runProgram(command, args, {
    cwd: options.cwd,
    timeoutMs: options.timeoutMs ?? 120_000,
    ...(options.maxBuffer ? { maxBuffer: options.maxBuffer } : {}),
    ...(options.env ? { env: { ...process.env, ...options.env } } : {}),
    ...(options.onOutput ? { onOutput: options.onOutput } : {}),
  })
  return { code: ran.code, stdout: ran.stdout, stderr: ran.stderr }
}

function safely<T>(make: () => T, otherwise?: T): T {
  try {
    return make()
  } catch {
    return otherwise ?? ('' as T)
  }
}

function why(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
