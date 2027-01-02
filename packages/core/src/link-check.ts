import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Config, ConfigSchema } from './config.ts'
import { parseConfig } from './config-file.ts'
import { type Holds, linkedWho, linksInUse } from './links.ts'
import { accountDir, realFolder } from './own-sign-in.ts'

// What is read at the moment something is sent, for whoever asks `links.ts`
// there: the config as it is on the disk now, which account a folder is, and
// whether the person signed in to it is the one that was linked. Shared by the
// harness's gate (`harnesses/durable/src/account-gate.ts`) and the door for
// everything else that reaches a model (`outside-door.ts`), so the two cannot
// come to answer differently.
//
// **What cannot be told is refused**, once links are in use or may be.

/** How long who is signed in is taken at its last answer. */
const WHO_MS = 24 * 60 * 60_000

/** Who an account is signed in as, as a mark (`identityOf`), or null with what was wrong. */
export interface SignedInAs {
  mark: string | null
  problem?: string | null
}

const said = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** An API-key account's requests go out on the own sign-in: it is given no folder. */
const onOwn = (config: Config, name: string): boolean => config.accounts[name]?.kind === 'api-key'

export class LinkCheck {
  private readonly home: string
  private readonly now: () => number
  private read: { text: string; config: Config } | null = null
  private sawLinks = false
  private readonly who = new Map<string | null, { mark: string; at: number }>()

  constructor(opts: { home: string; now?: () => number }) {
    this.home = opts.home
    this.now = opts.now ?? Date.now
  }

  /** Whether links decide anything here now. What cannot be told is yes. */
  inUse(): boolean {
    const config = this.config()
    return typeof config === 'string' || linksInUse(config)
  }

  /** The config as it is on the disk now, or why nothing can be told from it. */
  config(): Config | string {
    const path = join(this.home, 'config.yaml')
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT' && !this.sawLinks)
        return ConfigSchema.parse({})
      return `Which accounts are linked could not be read: ${said(err)}. Put ${path} right first.`
    }
    if (this.read?.text === text) return this.read.config
    const parsed = parseConfig(text, path)
    if (!parsed.ok) {
      // A file that will not load and never says either word links nobody.
      if (!this.sawLinks && !/links|company/.test(text)) return ConfigSchema.parse({})
      return `Which accounts are linked could not be read: ${path} does not load. \`tade config --check\` says why.`
    }
    this.read = { text, config: parsed.config }
    this.sawLinks ||= linksInUse(parsed.config)
    return parsed.config
  }

  /** The config as it last loaded, or null where it never has. */
  lastRead(): Config | null {
    return this.read?.config ?? null
  }

  /**
   * The Claude account something is sent as, by the folder it is sent from
   * rather than by a name alone: an account may have been given another folder
   * since. Null for the own sign-in, undefined where it is none known. `named`
   * is undefined where nobody said, in a launch an older Tade wrote.
   */
  accountIn(
    config: Config,
    dir: string | undefined,
    named: string | null | undefined,
  ): string | null | undefined {
    if (dir) {
      const real = realFolder(dir) ?? dir
      for (const [name, account] of Object.entries(config.accounts)) {
        if (account.kind !== 'subscription') continue
        const at = accountDir(this.home, name, account)
        if (at === dir || (realFolder(at) ?? at) === real) return name
      }
      // The own sign-in, in the folder Tade itself was started with.
      return named === null || (named !== undefined && onOwn(config, named)) ? null : undefined
    }
    // No folder is the own sign-in's; an account that should have had one is none it can be.
    return named == null || onOwn(config, named) ? null : undefined
  }

  /** Why who is signed in now is not who was linked, asked once a day and again while it is not. */
  async somebodyElse(
    config: Config,
    holds: Holds,
    account: string | null,
    ask: () => Promise<SignedInAs>,
  ): Promise<string | null> {
    const linked = linkedWho(config, account).filter(
      ({ project }) => holds.every || holds.projects.includes(project),
    )
    if (linked.length === 0) return null
    const now = this.now()
    let mark = this.who.get(account)
    const other = () => linked.find(({ who }) => who !== mark?.mark)
    // An endpoint is where its config says it is, which costs nothing to ask each time.
    const free = account !== null && config.accounts[account]?.kind === 'endpoint'
    if (!mark || free || now - mark.at > WHO_MS || other()) {
      this.who.delete(account)
      const is = await ask()
      if (is.mark === null)
        return `Who ${account ?? 'your own sign-in'} is signed in as could not be told${is.problem ? ` (${is.problem})` : ''}, and it is linked to one person’s sign-in. Sign it in again.`
      mark = { mark: is.mark, at: now }
      this.who.set(account, mark)
    }
    const changed = other()
    return changed
      ? `${account ?? 'Your own sign-in'} is signed in as somebody else than when ${changed.when}. If that is right, confirm it with \`${changed.confirm}\`.`
      : null
  }
}
